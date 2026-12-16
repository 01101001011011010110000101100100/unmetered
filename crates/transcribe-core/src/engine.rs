//! Runs the speech engine as a separate process and reads its answers.

use std::{
    io,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Mutex, MutexGuard, PoisonError},
};
use unmetered_transcribe_protocol::{Event, Failure, MAX_LINE_BYTES, Request};

/// The two builds of the engine. The graphics build cannot even start on a PC
/// without a Vulkan driver, so both are needed.
#[derive(Clone, Debug)]
pub struct Engines {
    pub cpu: PathBuf,
    pub gpu: PathBuf,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RunError {
    Cancelled,
    /// The engine is missing or Windows refused to run it.
    NotStarted,
    /// It ended or answered nonsense without giving a reason.
    Crashed,
    Failed(Failure),
}

/// Lets another thread stop the engine, also before it has started.
#[derive(Default)]
pub struct Canceller(Mutex<Running>);

#[derive(Default)]
struct Running {
    cancelled: bool,
    child: Option<Child>,
}

impl Canceller {
    pub fn cancel(&self) {
        let mut running = self.lock();
        running.cancelled = true;
        if let Some(child) = &mut running.child {
            let _ = child.kill(); // fails only if it has already ended
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.lock().cancelled
    }

    fn lock(&self) -> MutexGuard<'_, Running> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Like `run`, but tries the graphics card first if `gpu` is set, and the
/// processor when the card fails. `on_attempt` runs before each try and is told
/// whether the card has already failed.
pub fn run_with_fallback(
    engines: &Engines,
    gpu: bool,
    request: &Request,
    canceller: &Canceller,
    mut on_attempt: impl FnMut(bool),
    mut on_event: impl FnMut(Event),
) -> Result<(), RunError> {
    if gpu {
        on_attempt(false);
        let result = run(&engines.gpu, request, canceller, &mut on_event);
        let gpu_problem = match result {
            Err(RunError::NotStarted | RunError::Crashed) => true,
            Err(RunError::Failed(reason)) => reason.depends_on_gpu(),
            _ => false,
        };
        if !gpu_problem {
            return result;
        }
        log::warn!("the graphics card failed ({result:?}); using the processor");
    }
    on_attempt(gpu);
    run(&engines.cpu, request, canceller, on_event)
}

/// Blocks until the engine has ended. `on_event` gets everything except the
/// final result.
pub fn run(
    program: &Path,
    request: &Request,
    canceller: &Canceller,
    mut on_event: impl FnMut(Event),
) -> Result<(), RunError> {
    let (stdin, stdout) = {
        // Held while starting, so a cancel cannot slip in between.
        let mut running = canceller.lock();
        if running.cancelled {
            return Err(RunError::Cancelled);
        }
        let mut child = command(program).spawn().map_err(|e| {
            log::error!("starting the speech engine failed: {:?}", e.kind());
            RunError::NotStarted
        })?;
        let pipes = (child.stdin.take(), child.stdout.take());
        running.child = Some(child);
        pipes
    };
    let result = match (stdin, stdout) {
        // `stdin` stays open until the end: closing it stops the engine.
        (Some(mut stdin), Some(stdout)) => {
            send(&mut stdin, request).and_then(|()| read(stdout, &mut on_event))
        }
        _ => Err(RunError::Crashed),
    };

    let mut running = canceller.lock();
    if let Some(mut child) = running.child.take() {
        // Whatever it is still doing, its result is already known.
        let _ = child.kill();
        let _ = child.wait();
    }
    if running.cancelled && result.is_err() {
        return Err(RunError::Cancelled);
    }
    result
}

fn command(program: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // Keeps the PC responsive while the engine uses most of it.
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    command
}

fn send(stdin: &mut impl Write, request: &Request) -> Result<(), RunError> {
    let mut write = || -> io::Result<()> {
        let mut line = serde_json::to_vec(request)?;
        line.push(b'\n');
        stdin.write_all(&line)?;
        stdin.flush()
    };
    write().map_err(|_| RunError::Crashed)
}

fn read(stdout: impl Read, on_event: &mut impl FnMut(Event)) -> Result<(), RunError> {
    let mut stdout = BufReader::new(stdout);
    let mut line = Vec::new();
    loop {
        line.clear();
        let read = stdout
            .by_ref()
            .take(MAX_LINE_BYTES)
            .read_until(b'\n', &mut line);
        if !matches!(read, Ok(n) if n > 0) {
            return Err(RunError::Crashed);
        }
        match serde_json::from_slice(&line).map_err(|_| RunError::Crashed)? {
            Event::Done => return Ok(()),
            Event::Failed { reason } => return Err(RunError::Failed(reason)),
            event => on_event(event),
        }
    }
}
