//! Runs an engine as a separate process. It gets a request as a line of JSON
//! and answers with lines of JSON until a last one. An engine that takes more
//! requests can be kept for the next.

use serde::{Serialize, de::DeserializeOwned};
use std::{
    io,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, ChildStdin, ChildStdout, Command, Stdio},
    sync::{Mutex, MutexGuard, PoisonError},
};

/// Longer lines are treated as a broken engine.
const MAX_LINE_BYTES: u64 = 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum RunError<F> {
    Cancelled,
    /// The engine is missing or Windows refused to run it.
    NotStarted,
    /// It ended or answered nonsense without giving a reason.
    Crashed,
    /// The reason it gave.
    Failed(F),
}

/// Lets another thread stop the engine or end its input, also before it has
/// started.
#[derive(Default)]
pub struct Canceller(Mutex<Running>);

#[derive(Default)]
struct Running {
    cancelled: bool,
    /// The last line for the engine's input, once there is one.
    last_line: Option<String>,
    process: Option<Process>,
    /// Stays open until the engine is done: closing it stops the engine.
    stdin: Option<ChildStdin>,
}

impl Canceller {
    pub fn cancel(&self) {
        let mut running = self.lock();
        running.cancelled = true;
        if let Some(process) = &mut running.process {
            let _ = process.0.kill(); // fails only if it has already ended
        }
    }

    /// Adds a last line to the engine's input, such as the end of a live
    /// recording. Also reaches an engine that is started after this one fails.
    pub fn send_last(&self, line: &str) {
        let mut running = self.lock();
        running.last_line = Some(line.into());
        if let Some(stdin) = &mut running.stdin {
            let _ = send_line(stdin, line.as_bytes()); // fails only if it has already ended
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.lock().cancelled
    }

    fn lock(&self) -> MutexGuard<'_, Running> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// An engine that has answered and waits for its next request. Ends when
/// dropped.
pub struct Idle {
    process: Process,
    /// Closing it would end the engine.
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

/// Ended when dropped.
struct Process(Child);

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill(); // fails only if it has already ended
        let _ = self.0.wait();
    }
}

/// Blocks until the engine has ended. `request` is one that the engine accepts.
/// `on_event` gets every answer and returns the result once it is the last.
pub fn run<E: DeserializeOwned, T, F>(
    program: &Path,
    request: &impl Serialize,
    canceller: &Canceller,
    on_event: impl FnMut(E) -> Option<Result<T, F>>,
) -> Result<T, RunError<F>> {
    run_and_keep(program, request, canceller, on_event).map(|(result, _)| result)
}

/// Like `run`, but an engine that did its work is returned for `run_again`.
pub fn run_and_keep<E: DeserializeOwned, T, F>(
    program: &Path,
    request: &impl Serialize,
    canceller: &Canceller,
    on_event: impl FnMut(E) -> Option<Result<T, F>>,
) -> Result<(T, Idle), RunError<F>> {
    let start = || {
        let mut child = command(program).spawn().map_err(|e| {
            log::error!("starting the engine failed: {:?}", e.kind());
            RunError::NotStarted
        })?;
        let pipes = child.stdin.take().zip(child.stdout.take());
        let process = Process(child);
        let (stdin, stdout) = pipes.ok_or(RunError::NotStarted)?;
        Ok(Idle {
            process,
            stdin,
            stdout: BufReader::new(stdout),
        })
    };
    work(start, request, canceller, on_event)
}

/// Gives a kept engine its next request. It may have crashed meanwhile.
pub fn run_again<E: DeserializeOwned, T, F>(
    engine: Idle,
    request: &impl Serialize,
    canceller: &Canceller,
    on_event: impl FnMut(E) -> Option<Result<T, F>>,
) -> Result<(T, Idle), RunError<F>> {
    work(|| Ok(engine), request, canceller, on_event)
}

fn work<E: DeserializeOwned, T, F>(
    engine: impl FnOnce() -> Result<Idle, RunError<F>>,
    request: &impl Serialize,
    canceller: &Canceller,
    on_event: impl FnMut(E) -> Option<Result<T, F>>,
) -> Result<(T, Idle), RunError<F>> {
    let mut stdout = {
        // Held while starting, so a cancel cannot slip in between.
        let mut running = canceller.lock();
        if running.cancelled {
            return Err(RunError::Cancelled);
        }
        let Idle {
            process,
            mut stdin,
            stdout,
        } = engine()?;
        serde_json::to_vec(request)
            .map_err(io::Error::from)
            .and_then(|line| send_line(&mut stdin, &line))
            .and_then(|()| match &running.last_line {
                Some(line) => send_line(&mut stdin, line.as_bytes()),
                None => Ok(()),
            })
            .map_err(|_| RunError::Crashed)?;
        running.process = Some(process);
        running.stdin = Some(stdin);
        stdout
    };
    let result = read(&mut stdout, on_event);

    let mut running = canceller.lock();
    let stdin = running.stdin.take();
    // Ends here after a failure, whatever it is still doing.
    let process = running.process.take();
    match (result, process.zip(stdin)) {
        (Ok(result), Some((process, stdin))) => Ok((
            result,
            Idle {
                process,
                stdin,
                stdout,
            },
        )),
        _ if running.cancelled => Err(RunError::Cancelled),
        (Err(e), _) => Err(e),
        (Ok(_), None) => Err(RunError::Crashed), // never: only this function takes them
    }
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

fn send_line(stdin: &mut impl Write, line: &[u8]) -> io::Result<()> {
    stdin.write_all(line)?;
    stdin.write_all(b"\n")?;
    stdin.flush()
}

fn read<E: DeserializeOwned, T, F>(
    stdout: &mut impl BufRead,
    mut on_event: impl FnMut(E) -> Option<Result<T, F>>,
) -> Result<T, RunError<F>> {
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
        let event = serde_json::from_slice(&line).map_err(|_| RunError::Crashed)?;
        if let Some(result) = on_event(event) {
            return result.map_err(RunError::Failed);
        }
    }
}
