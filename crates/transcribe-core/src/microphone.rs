//! Sound from the microphone chosen in Windows, as 16 kHz mono.

use crate::recorder::{Problem, Source};

/// Opens the default microphone and starts listening. Call it on the thread
/// that will read from it.
pub fn open() -> Result<Box<dyn Source>, Problem> {
    platform::open()
}

#[cfg(windows)]
mod platform {
    use super::{Problem, Source};
    use crate::recorder::SAMPLE_RATE;
    use windows::{
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
            Foundation::{E_ACCESSDENIED, ERROR_NOT_FOUND},
            Media::Audio::{
                AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_E_DEVICE_IN_USE, AUDCLNT_E_DEVICE_INVALIDATED,
                AUDCLNT_E_RESOURCES_INVALIDATED, AUDCLNT_E_SERVICE_NOT_RUNNING,
                AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, IAudioCaptureClient, IAudioClient,
                IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, WAVE_FORMAT_PCM, WAVEFORMATEX,
                eCapture, eConsole,
            },
            System::{
                Com::{
                    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
                    CoUninitialize, STGM_READ,
                },
                Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState},
            },
        },
        core::{Error, HRESULT},
    };

    /// Windows keeps this much sound if the disk is slow (in units of 100 ns).
    const BUFFER: i64 = 20_000_000;

    /// Fields are released in this order, so COM goes last.
    struct Microphone {
        capture: IAudioCaptureClient,
        client: IAudioClient,
        name: String,
        _awake: Awake,
        _com: Com,
    }

    struct Com;
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: balances the successful CoInitializeEx in `open`.
            unsafe { CoUninitialize() }
        }
    }

    /// Keeps the PC from going to sleep in the middle of a recording.
    struct Awake;
    impl Awake {
        fn new() -> Self {
            // SAFETY: only changes the power state requested by this thread.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
            Self
        }
    }
    impl Drop for Awake {
        fn drop(&mut self) {
            // SAFETY: as above.
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        }
    }

    pub fn open() -> Result<Box<dyn Source>, Problem> {
        // SAFETY: balanced by `Com`, which is dropped on this same thread
        // because COM objects cannot move to another one.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .ok()
            .map_err(problem)?;
        let com = Com;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        // SAFETY: COM is initialized on this thread, `format` outlives the
        // call that reads it, and every object is checked before its use.
        unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(problem)?;
            let device = devices
                .GetDefaultAudioEndpoint(eCapture, eConsole)
                .map_err(problem)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None).map_err(problem)?;
            client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    // Windows converts from whatever the microphone delivers.
                    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                    BUFFER,
                    0,
                    &format,
                    None,
                )
                .map_err(problem)?;
            let capture = client.GetService().map_err(problem)?;
            client.Start().map_err(problem)?;
            Ok(Box::new(Microphone {
                capture,
                client,
                name: name(&device).unwrap_or_default(),
                _awake: Awake::new(),
                _com: com,
            }))
        }
    }

    fn name(device: &IMMDevice) -> Option<String> {
        // SAFETY: `device` is a live object; the value owns its memory.
        let value = unsafe {
            device
                .OpenPropertyStore(STGM_READ)
                .and_then(|store| store.GetValue(&PKEY_Device_FriendlyName))
        };
        Some(value.ok()?.to_string())
    }

    impl Source for Microphone {
        fn name(&self) -> String {
            self.name.clone()
        }

        fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem> {
            // SAFETY: Windows guarantees `frames` mono 16-bit samples at `data`
            // until ReleaseBuffer. Silent packets may have no valid data.
            unsafe {
                while self.capture.GetNextPacketSize().map_err(problem)? > 0 {
                    let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                    self.capture
                        .GetBuffer(&mut data, &mut frames, &mut flags, None, None)
                        .map_err(problem)?;
                    let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
                    if silent || data.is_null() {
                        out.resize(out.len() + frames as usize, 0);
                    } else {
                        let samples = data.cast::<i16>();
                        out.extend((0..frames as usize).map(|i| samples.add(i).read_unaligned()));
                    }
                    self.capture.ReleaseBuffer(frames).map_err(problem)?;
                }
            }
            Ok(())
        }
    }

    impl Drop for Microphone {
        fn drop(&mut self) {
            // SAFETY: `client` is a live object. A lost device cannot be
            // stopped, which does not matter any more.
            let _ = unsafe { self.client.Stop() };
        }
    }

    fn problem(error: Error) -> Problem {
        const NOT_FOUND: HRESULT = HRESULT::from_win32(ERROR_NOT_FOUND.0);
        log::warn!("the microphone reported {:?}", error.code());
        match error.code() {
            NOT_FOUND => Problem::NoMicrophone,
            E_ACCESSDENIED => Problem::Denied,
            AUDCLNT_E_DEVICE_IN_USE => Problem::Busy,
            AUDCLNT_E_DEVICE_INVALIDATED
            | AUDCLNT_E_RESOURCES_INVALIDATED
            | AUDCLNT_E_SERVICE_NOT_RUNNING => Problem::Lost,
            _ => Problem::Failed,
        }
    }
}

/// Other systems are not supported yet.
#[cfg(not(windows))]
mod platform {
    use super::{Problem, Source};

    pub fn open() -> Result<Box<dyn Source>, Problem> {
        Err(Problem::NoMicrophone)
    }
}
