//! Runs the speech engine.

use serde::Serialize;
use std::path::{Path, PathBuf};
pub use unmetered_desktop_core::process::Canceller;
use unmetered_desktop_core::process::{self, RunError as ProcessError};
use unmetered_transcribe_protocol::{Event, Failure, Request};

pub type RunError = ProcessError<Failure>;

/// The two builds of the engine. The graphics build cannot even start on a PC
/// without a Vulkan driver, so both are needed.
#[derive(Clone, Debug)]
pub struct Engines {
    pub cpu: PathBuf,
    pub gpu: PathBuf,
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

/// Blocks until the engine has ended. `request` is one that the engine accepts.
/// `on_event` gets everything except the final result.
pub fn run(
    program: &Path,
    request: &impl Serialize,
    canceller: &Canceller,
    mut on_event: impl FnMut(Event),
) -> Result<(), RunError> {
    process::run(program, request, canceller, |event| match event {
        Event::Done => Some(Ok(())),
        Event::Failed { reason } => Some(Err(reason)),
        event => {
            on_event(event);
            None
        }
    })
}
