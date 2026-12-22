//! Sound from a microphone, as one channel.

use crate::recorder::{Problem, Source};
use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Device {
    /// Stays the same when the microphone is connected again.
    pub id: String,
    pub name: String,
}

/// The microphones that can be used right now.
pub fn list() -> Vec<Device> {
    platform::list()
}

/// Opens a microphone and starts listening. `None` means the one chosen in
/// Windows, and `rate` the samples per second. Call it on the thread that will
/// read from it.
pub fn open(id: Option<&str>, rate: u32) -> Result<Box<dyn Source>, Problem> {
    // Tests must not depend on a microphone, nor record the person testing.
    #[cfg(debug_assertions)]
    if let Ok(test) = std::env::var("UNMETERED_TEST_MIC") {
        return test_tone::open(id, rate, &test);
    }
    platform::open(id, rate)
}

#[cfg(windows)]
mod platform {
    use super::{Device, Problem, Source};
    use windows::{
        Win32::{
            Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
            Foundation::{E_ACCESSDENIED, ERROR_NOT_FOUND},
            Media::Audio::{
                AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_E_DEVICE_IN_USE, AUDCLNT_E_DEVICE_INVALIDATED,
                AUDCLNT_E_RESOURCES_INVALIDATED, AUDCLNT_E_SERVICE_NOT_RUNNING,
                AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
                AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, DEVICE_STATE_ACTIVE, IAudioCaptureClient,
                IAudioClient, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, WAVE_FORMAT_PCM,
                WAVEFORMATEX, eCapture, eConsole,
            },
            System::{
                Com::{
                    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
                    CoTaskMemFree, CoUninitialize, STGM_READ,
                },
                Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState},
            },
        },
        core::{Error, HRESULT, HSTRING},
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
    impl Com {
        fn new() -> Result<Self, Error> {
            // SAFETY: balanced by `drop`. The value stays on this thread,
            // because the COM objects used with it cannot move either.
            unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok()?;
            Ok(Self)
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            // SAFETY: balances the successful CoInitializeEx in `new`.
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

    fn devices() -> Result<IMMDeviceEnumerator, Error> {
        // SAFETY: fails cleanly when COM is not initialized.
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
    }

    pub fn list() -> Vec<Device> {
        active_devices().unwrap_or_else(|e| {
            log::warn!("listing microphones failed: {:?}", e.code());
            Vec::new()
        })
    }

    fn active_devices() -> Result<Vec<Device>, Error> {
        let _com = Com::new()?;
        let mut list = Vec::new();
        // SAFETY: COM is initialized on this thread until `_com` is dropped,
        // after every object here. Windows hands over the memory of each id,
        // which is copied and then freed once.
        unsafe {
            let active = devices()?.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
            for i in 0..active.GetCount()? {
                let device = active.Item(i)?;
                let raw = device.GetId()?;
                let id = raw.to_string();
                CoTaskMemFree(Some(raw.as_ptr().cast()));
                if let (Ok(id), Some(name)) = (id, name(&device)) {
                    list.push(Device { id, name });
                }
            }
        }
        Ok(list)
    }

    fn find(devices: &IMMDeviceEnumerator, id: Option<&str>) -> Result<IMMDevice, Problem> {
        // SAFETY: `devices` is a live object and the id outlives the call.
        unsafe {
            let Some(id) = id else {
                return devices
                    .GetDefaultAudioEndpoint(eCapture, eConsole)
                    .map_err(problem);
            };
            // Windows also finds microphones that are unplugged.
            let device = devices.GetDevice(&HSTRING::from(id));
            device
                .ok()
                .filter(|d| d.GetState().is_ok_and(|s| s == DEVICE_STATE_ACTIVE))
                .ok_or(Problem::NotConnected)
        }
    }

    pub fn open(id: Option<&str>, rate: u32) -> Result<Box<dyn Source>, Problem> {
        let com = Com::new().map_err(problem)?;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: rate,
            nAvgBytesPerSec: rate * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        // SAFETY: COM is initialized on this thread, `format` outlives the
        // call that reads it, and every object is checked before its use.
        unsafe {
            let device = find(&devices().map_err(problem)?, id)?;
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

#[cfg(debug_assertions)]
mod test_tone {
    use super::{Problem, Source};
    use std::time::Instant;

    /// A square wave in real time.
    struct Tone {
        start: Instant,
        sent: u64,
        rate: u32,
    }

    /// Everything but "denied" gives the tone.
    pub fn open(id: Option<&str>, rate: u32, test: &str) -> Result<Box<dyn Source>, Problem> {
        if id.is_some_and(|id| id != "test") {
            return Err(Problem::NotConnected);
        }
        if test == "denied" {
            return Err(Problem::Denied);
        }
        Ok(Box::new(Tone {
            start: Instant::now(),
            sent: 0,
            rate,
        }))
    }

    impl Source for Tone {
        fn name(&self) -> String {
            "Test microphone".into()
        }

        fn read(&mut self, out: &mut Vec<i16>) -> Result<(), Problem> {
            let due = self.start.elapsed().as_millis() as u64 * u64::from(self.rate) / 1000;
            out.extend((self.sent..due).map(|i| if i / 20 % 2 == 0 { 4000 } else { -4000 }));
            self.sent = due;
            Ok(())
        }
    }
}

/// Other systems are not supported yet.
#[cfg(not(windows))]
mod platform {
    use super::{Device, Problem, Source};

    pub fn list() -> Vec<Device> {
        Vec::new()
    }

    pub fn open(_: Option<&str>, _: u32) -> Result<Box<dyn Source>, Problem> {
        Err(Problem::NoMicrophone)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Opens nothing, so nobody is recorded.
    #[test]
    fn a_missing_microphone_is_not_replaced_by_another_one() {
        let id = "{0.0.1.00000000}.{00000000-0000-0000-0000-000000000000}";
        assert_eq!(open(Some(id), 16_000).err(), Some(Problem::NotConnected));
        assert!(list().iter().all(|d| d.id != id && !d.name.is_empty()));
    }
}
