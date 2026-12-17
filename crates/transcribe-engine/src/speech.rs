//! Runs Whisper and reports text as soon as it is found.

use crate::{audio::is_silent, send};
use std::{
    borrow::Cow,
    ffi::{CStr, c_char, c_void},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
};
use unmetered_transcribe_protocol::{Event, Failure, Request, Segment};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
    get_lang_id, get_lang_str, whisper_rs_sys::ggml_log_level,
};

/// Whisper ignores shorter input, so it is padded with silence.
const MIN_SAMPLES: usize = 17_600;

/// Whisper silently uses the processor when the graphics card fails; only its
/// log says so.
static GPU_FAILED: AtomicBool = AtomicBool::new(false);

unsafe extern "C" fn on_log(_: ggml_log_level, text: *const c_char, _: *mut c_void) {
    if text.is_null() {
        return;
    }
    // SAFETY: whisper.cpp passes a null-terminated string.
    let text = unsafe { CStr::from_ptr(text) }.to_bytes();
    let says = |part: &[u8]| text.windows(part.len()).any(|w| w == part);
    if says(b"no GPU found") || says(b"failed to initialize") {
        GPU_FAILED.store(true, Relaxed);
    }
}

/// whisper.cpp is compiled for these, and would crash without them.
pub fn check_processor() -> Result<(), Failure> {
    let supported = is_x86_feature_detected!("avx2")
        && is_x86_feature_detected!("fma")
        && is_x86_feature_detected!("f16c")
        && is_x86_feature_detected!("bmi2");
    if supported {
        Ok(())
    } else {
        Err(Failure::Processor)
    }
}

pub struct Engine {
    state: WhisperState,
    gpu: Option<String>,
    language: Option<String>,
    threads: i32,
}

impl Engine {
    pub fn load(request: &Request) -> Result<Self, Failure> {
        // SAFETY: the callback is a plain function and uses no user data.
        unsafe { whisper_rs::set_log_callback(Some(on_log), std::ptr::null_mut()) };
        let gpu = gpu()?;
        let mut params = WhisperContextParameters::default();
        params.use_gpu(gpu.is_some()).flash_attn(true);
        // Device 0: dedicated cards are listed before built-in graphics.
        let state = WhisperContext::new_with_params(&request.model, params)
            .and_then(|context| context.create_state())
            .map_err(|_| Failure::Model)?;
        if gpu.is_some() && GPU_FAILED.load(Relaxed) {
            return Err(Failure::NoGpu);
        }
        let known = |code: &String| !code.contains('\0') && get_lang_id(code).is_some();
        Ok(Self {
            state,
            gpu,
            language: request.language.clone().filter(known),
            threads: i32::from(request.threads.max(1)),
        })
    }

    pub fn gpu(&self) -> Option<&str> {
        self.gpu.as_deref()
    }

    pub fn transcribe(&mut self, samples: &[f32], start_ms: u64) -> Result<(), Failure> {
        let length_ms = samples.len() as u64 / 16;
        let end_ms = start_ms + length_ms;
        if !is_silent(samples) {
            self.run(samples, start_ms, end_ms)?;
        }
        send(&Event::Progress {
            position_ms: end_ms,
        });
        Ok(())
    }

    /// Sends what `samples` seem to say, without settling on it.
    pub fn preview(&mut self, samples: &[f32]) -> Result<(), Failure> {
        let samples = padded(samples);
        self.state
            .full(params(self.language.as_deref(), self.threads), &samples)
            .map_err(|_| Failure::Engine)?;
        let mut text = String::new();
        for segment in self.state.as_iter() {
            text.push_str(&segment.to_str_lossy().map_err(|_| Failure::Engine)?);
        }
        send(&Event::Preview { text });
        Ok(())
    }

    fn run(&mut self, samples: &[f32], start_ms: u64, end_ms: u64) -> Result<(), Failure> {
        let samples = padded(samples);
        let mut params = params(self.language.as_deref(), self.threads);
        // Times arrive in units of 10 ms, counted from the start of the chunk.
        let time = move |t: i64| (start_ms + u64::try_from(t).unwrap_or(0) * 10).min(end_ms);
        params.set_segment_callback_safe_lossy(move |s: whisper_rs::SegmentCallbackData| {
            let start = time(s.start_timestamp);
            if !s.text.trim().is_empty() && start < end_ms {
                send(&Event::Segment(Segment {
                    start_ms: start,
                    end_ms: time(s.end_timestamp).max(start),
                    text: s.text,
                    speaker: None,
                }));
            }
        });
        let length_ms = end_ms - start_ms;
        params.set_progress_callback_safe(move |percent: i32| {
            let percent = u64::try_from(percent).unwrap_or(0).min(100);
            send(&Event::Progress {
                position_ms: start_ms + length_ms * percent / 100,
            });
        });
        self.state
            .full(params, &samples)
            .map_err(|_| Failure::Engine)?;

        if self.language.is_none() {
            // Detected once, so the language cannot change between chunks.
            let detected = get_lang_str(self.state.full_lang_id_from_state());
            if let Some(code) = detected {
                send(&Event::Language {
                    code: code.to_owned(),
                });
                self.language = Some(code.to_owned());
            }
        }
        Ok(())
    }
}

fn padded(samples: &[f32]) -> Cow<'_, [f32]> {
    let mut samples = Cow::Borrowed(samples);
    if samples.len() < MIN_SAMPLES {
        samples.to_mut().resize(MIN_SAMPLES, 0.0);
    }
    samples
}

fn params(language: Option<&str>, threads: i32) -> FullParams<'_, 'static> {
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_language(language);
    params.set_n_threads(threads);
    // Leaves out descriptions of sounds such as "[MUSIC]".
    params.set_suppress_nst(true);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_print_special(false);
    params
}

#[cfg(feature = "vulkan")]
fn gpu() -> Result<Option<String>, Failure> {
    let first = whisper_rs::vulkan::list_devices().into_iter().next();
    first.map(|d| Some(d.name)).ok_or(Failure::NoGpu)
}

#[cfg(not(feature = "vulkan"))]
fn gpu() -> Result<Option<String>, Failure> {
    Ok(None)
}
