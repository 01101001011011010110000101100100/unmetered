//! The few functions of audio.cpp's C interface (`include/audiocpp.h`, version
//! 0.6) that the engine uses, behind types that cannot be misused.

use std::{
    ffi::{CStr, CString, c_char, c_int, c_void},
    path::Path,
    ptr::{null, null_mut},
    slice,
};
use unmetered_voice_protocol::{Failure, SAMPLE_RATE, Voice, wav};

#[repr(C)]
struct ModelConfig {
    family: *const c_char,
    config: *const c_char,
    weight: *const c_char,
    spec: *const c_char,
}

#[repr(C)]
struct BackendConfig {
    backend: *const c_char,
    device: c_int,
    threads: c_int,
}

type LogCallback = unsafe extern "C" fn(c_int, *const c_char, *mut c_void);

unsafe extern "C" {
    fn audiocpp_last_error() -> *const c_char;
    fn audiocpp_log_set(callback: Option<LogCallback>, data: *mut c_void);
    fn audiocpp_registry_create(config: *const c_char, out: *mut *mut c_void) -> c_int;
    fn audiocpp_model_load(
        registry: *mut c_void,
        path: *const c_char,
        config: *const ModelConfig,
        options: *const c_void,
        out: *mut *mut c_void,
    ) -> c_int;
    fn audiocpp_session_create(
        model: *const c_void,
        task: *const c_char,
        mode: *const c_char,
        backend: *const BackendConfig,
        options: *const c_void,
        out: *mut *mut c_void,
    ) -> c_int;
    fn audiocpp_session_run(
        session: *mut c_void,
        request: *const c_void,
        out: *mut *mut c_void,
    ) -> c_int;
    fn audiocpp_request_create() -> *mut c_void;
    fn audiocpp_request_free(request: *mut c_void);
    fn audiocpp_request_set_text(
        request: *mut c_void,
        text: *const c_char,
        language: *const c_char,
    ) -> c_int;
    fn audiocpp_request_set_voice_id(request: *mut c_void, voice: *const c_char) -> c_int;
    fn audiocpp_request_set_speaking_rate(request: *mut c_void, rate: f32) -> c_int;
    fn audiocpp_request_set_voice_audio(
        request: *mut c_void,
        samples: *const f32,
        frames: usize,
        rate: c_int,
        channels: c_int,
    ) -> c_int;
    fn audiocpp_request_set_option(
        request: *mut c_void,
        key: *const c_char,
        value: *const c_char,
    ) -> c_int;
    fn audiocpp_request_set_option_array(
        request: *mut c_void,
        key: *const c_char,
        values: *const *const c_char,
        count: usize,
    ) -> c_int;
    fn audiocpp_result_audio(
        result: *const c_void,
        samples: *mut *const f32,
        frames: *mut usize,
        rate: *mut c_int,
        channels: *mut c_int,
    ) -> c_int;
    fn audiocpp_result_free(result: *mut c_void);

    fn ggml_backend_dev_count() -> usize;
    fn ggml_backend_dev_get(index: usize) -> *mut c_void;
    fn ggml_backend_dev_type(device: *mut c_void) -> c_int;
    fn ggml_backend_dev_description(device: *mut c_void) -> *const c_char;
}

const GGML_GPU: c_int = 1;
const GGML_INTEGRATED_GPU: c_int = 2;

/// The library writes texts and paths to its log, so nothing of it is kept.
unsafe extern "C" fn ignore_log(_: c_int, _: *const c_char, _: *mut c_void) {}

/// For developers who run the engine themselves. The app ignores stderr.
fn explain() {
    // SAFETY: never null, and copied before the next call.
    let error = unsafe { CStr::from_ptr(audiocpp_last_error()) };
    eprintln!("audio.cpp: {}", error.to_string_lossy());
}

pub struct Gpu {
    /// Counts only graphics cards.
    index: c_int,
    pub name: String,
}

/// The first dedicated card, else built-in graphics. Laptops often list the
/// built-in one first. Vulkan must be present.
pub fn gpu() -> Option<Gpu> {
    // SAFETY: the devices and their texts live as long as the program.
    let cards = (0..unsafe { ggml_backend_dev_count() }).filter_map(|i| unsafe {
        let device = ggml_backend_dev_get(i);
        let kind = ggml_backend_dev_type(device);
        let name = ggml_backend_dev_description(device);
        (matches!(kind, GGML_GPU | GGML_INTEGRATED_GPU) && !name.is_null())
            .then(|| (kind, CStr::from_ptr(name).to_string_lossy().into_owned()))
    });
    let cards: Vec<_> = cards.collect();
    let dedicated = cards.iter().position(|(kind, _)| *kind == GGML_GPU);
    let index = dedicated.unwrap_or(0);
    let (_, name) = cards.into_iter().nth(index)?;
    Some(Gpu {
        index: c_int::try_from(index).ok()?,
        name,
    })
}

/// A loaded model with its voice. Never freed: the process ends with it.
pub struct Model {
    session: *mut c_void,
    voice: Voice,
    /// The sound to imitate.
    sample: Vec<f32>,
}

impl Model {
    /// `voice` can be changed later for one of the same kind.
    pub fn load(
        model: &Path,
        gpu: Option<&Gpu>,
        threads: u16,
        voice: &Voice,
    ) -> Result<Self, Failure> {
        let path = model.to_str().and_then(|p| CString::new(p).ok());
        let path = path.ok_or(Failure::Model)?;
        let (family, task) = match voice {
            Voice::Small { .. } => (c"kokoro_tts", c"tts"),
            Voice::Expressive { .. } => (c"qwen3_tts", c"tts"),
            Voice::Cloned { .. } => (c"qwen3_tts", c"clon"),
            Voice::Described { .. } => (c"qwen3_tts", c"vdes"),
            Voice::ClonedLanguages { .. } => (c"chatterbox", c"clon"),
            Voice::Turbo => (c"chatterbox_turbo", c"tts"),
        };
        let config = ModelConfig {
            family: family.as_ptr(),
            config: null(),
            weight: null(),
            spec: null(),
        };
        let backend = BackendConfig {
            backend: if gpu.is_some() { c"vulkan" } else { c"cpu" }.as_ptr(),
            device: gpu.map_or(0, |g| g.index),
            threads: c_int::from(threads.max(1)),
        };
        let (mut registry, mut loaded, mut session) = (null_mut(), null_mut(), null_mut());
        // SAFETY: all strings end with a zero and outlive the calls; each
        // handle is used only after the call that made it succeeded.
        unsafe {
            audiocpp_log_set(Some(ignore_log), null_mut());
            if audiocpp_registry_create(null(), &raw mut registry) != 0
                || audiocpp_model_load(
                    registry,
                    path.as_ptr(),
                    &raw const config,
                    null(),
                    &raw mut loaded,
                ) != 0
                || audiocpp_session_create(
                    loaded,
                    task.as_ptr(),
                    c"offline".as_ptr(),
                    &raw const backend,
                    null(),
                    &raw mut session,
                ) != 0
            {
                explain();
                return Err(Failure::Model);
            }
        }
        Ok(Self {
            session,
            voice: voice.clone(),
            sample: Vec::new(),
        })
    }

    pub fn set_voice(&mut self, voice: &Voice) -> Result<(), Failure> {
        let sample = match voice {
            Voice::Cloned { sample, .. } | Voice::ClonedLanguages { sample, .. } => {
                wav::read(sample).map_err(|_| Failure::Sample)?
            }
            _ => Vec::new(),
        };
        self.sample = sample.into_iter().map(|s| f32::from(s) / 32768.0).collect();
        self.voice = voice.clone();
        Ok(())
    }

    /// The sound of a part, in `SAMPLE_RATE` and one channel.
    pub fn say(&mut self, text: &str) -> Result<Vec<f32>, Failure> {
        let mut best = self.say_once(text)?;
        // Qwen3-TTS sometimes babbles instead of reading a very short text. That
        // takes much longer, and every try starts from another random number.
        let is_qwen = matches!(
            self.voice,
            Voice::Expressive { .. } | Voice::Cloned { .. } | Voice::Described { .. }
        );
        for _ in 0..MORE_TRIES {
            if !is_qwen || best.len() <= plausible(text) {
                break;
            }
            let next = self.say_once(text)?;
            if next.len() < best.len() {
                best = next;
            }
        }
        Ok(best)
    }

    fn say_once(&mut self, text: &str) -> Result<Vec<f32>, Failure> {
        let request = Request::new()?;
        match &self.voice {
            Voice::Small { name, speed } => {
                let british = name.starts_with('b');
                // The text is not spoken when sounds are given, but must be there.
                request.text(".", Some(if british { "en-gb" } else { "en-us" }))?;
                request.voice_id(name)?;
                request.speed(*speed)?;
                request.list(c"phonemes", text)?;
            }
            Voice::Expressive {
                name,
                directions,
                language,
            } => {
                request.text(text, language.as_deref())?;
                request.option(c"speaker", name)?;
                request.option(c"max_tokens", &longest(text))?;
                if !directions.is_empty() {
                    request.option(c"instruct", directions)?;
                }
            }
            Voice::Cloned { said, language, .. } => {
                request.text(text, language.as_deref())?;
                request.sample(&self.sample)?;
                request.option(c"max_tokens", &longest(text))?;
                match said {
                    Some(said) => request.option(c"reference_text", said)?,
                    None => request.option(c"x_vector_only_mode", "true")?,
                }
            }
            Voice::Described { description } => {
                request.text(text, None)?;
                request.option(c"instruct", description)?;
                request.option(c"max_tokens", &longest(text))?;
            }
            Voice::ClonedLanguages {
                language, emotion, ..
            } => {
                request.text(text, Some(language))?;
                request.sample(&self.sample)?;
                request.option(c"exaggeration", &emotion.to_string())?;
            }
            Voice::Turbo => request.text(text, None)?,
        }
        request.run(self.session)
    }
}

const MORE_TRIES: usize = 3;

/// Qwen3-TTS makes 12.5 pieces per second and sometimes does not find the end.
/// This is several times what a slow speaker needs.
fn longest(text: &str) -> String {
    // A Chinese, Japanese or Korean character is a whole syllable.
    let pieces = |c: char| if c >= '\u{2e80}' { 8 } else { 3 };
    let total: usize = text.chars().map(pieces).sum();
    (total + 100).min(2048).to_string()
}

/// The most samples that a slow speaker needs.
fn plausible(text: &str) -> usize {
    let ms = |c: char| if c >= '\u{2e80}' { 400 } else { 130 };
    let total: usize = text.chars().map(ms).sum();
    (total + 800) * SAMPLE_RATE as usize / 1000
}

/// Copies everything it is given. Freed at the end.
struct Request(*mut c_void);

impl Drop for Request {
    fn drop(&mut self) {
        // SAFETY: made by `new` and not used any more.
        unsafe { audiocpp_request_free(self.0) }
    }
}

// SAFETY, for all calls here: the request is live until `drop`, and all strings
// and samples outlive the calls, which copy them.
impl Request {
    fn new() -> Result<Self, Failure> {
        let request = unsafe { audiocpp_request_create() };
        if request.is_null() {
            return Err(Failure::Engine);
        }
        Ok(Self(request))
    }

    fn text(&self, text: &str, language: Option<&str>) -> Result<(), Failure> {
        let text = string(text)?;
        let language = language.map(string).transpose()?;
        let language = language.as_ref().map_or(null(), |l| l.as_ptr());
        check(unsafe { audiocpp_request_set_text(self.0, text.as_ptr(), language) })
    }

    fn voice_id(&self, id: &str) -> Result<(), Failure> {
        let id = string(id)?;
        check(unsafe { audiocpp_request_set_voice_id(self.0, id.as_ptr()) })
    }

    fn speed(&self, speed: f32) -> Result<(), Failure> {
        check(unsafe { audiocpp_request_set_speaking_rate(self.0, speed) })
    }

    fn sample(&self, samples: &[f32]) -> Result<(), Failure> {
        check(unsafe {
            audiocpp_request_set_voice_audio(
                self.0,
                samples.as_ptr(),
                samples.len(),
                SAMPLE_RATE as c_int,
                1,
            )
        })
    }

    fn option(&self, key: &CStr, value: &str) -> Result<(), Failure> {
        let value = string(value)?;
        check(unsafe { audiocpp_request_set_option(self.0, key.as_ptr(), value.as_ptr()) })
    }

    /// An option that takes a list, here of one.
    fn list(&self, key: &CStr, value: &str) -> Result<(), Failure> {
        let value = string(value)?;
        let list = [value.as_ptr()];
        check(unsafe {
            audiocpp_request_set_option_array(self.0, key.as_ptr(), list.as_ptr(), list.len())
        })
    }

    fn run(self, session: *mut c_void) -> Result<Vec<f32>, Failure> {
        let mut result = null_mut();
        check(unsafe { audiocpp_session_run(session, self.0, &raw mut result) })?;
        let (mut samples, mut frames, mut rate, mut channels) = (null(), 0, 0, 0);
        // SAFETY: the samples belong to the result, which is freed only after
        // they were copied.
        let copied = unsafe {
            let ok = audiocpp_result_audio(
                result,
                &raw mut samples,
                &raw mut frames,
                &raw mut rate,
                &raw mut channels,
            ) == 0;
            let fits = i64::from(rate) == i64::from(SAMPLE_RATE) && channels == 1;
            let copied = (ok && fits && !samples.is_null())
                .then(|| slice::from_raw_parts(samples, frames).to_vec());
            audiocpp_result_free(result);
            copied
        };
        copied.ok_or(Failure::Engine)
    }
}

fn string(text: &str) -> Result<CString, Failure> {
    CString::new(text).map_err(|_| Failure::Engine)
}

fn check(status: c_int) -> Result<(), Failure> {
    if status == 0 {
        return Ok(());
    }
    explain();
    Err(Failure::Engine)
}
