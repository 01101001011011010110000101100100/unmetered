//! Facts about this PC, read locally and never sent anywhere.

use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    /// Empty when Windows does not report a name.
    pub cpu: String,
    pub threads: usize,
    /// Zero when unknown.
    pub memory_bytes: u64,
    pub gpus: Vec<Gpu>,
    /// The graphics driver provides Vulkan. Says nothing about a given GPU.
    pub vulkan: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gpu {
    pub name: String,
    /// Memory on the card itself. Small for graphics built into a processor.
    pub dedicated_bytes: u64,
}

/// Missing facts are left empty; detection never fails as a whole.
pub fn detect() -> Hardware {
    Hardware {
        cpu: platform::cpu_name().unwrap_or_default(),
        threads: std::thread::available_parallelism().map_or(1, |n| n.get()),
        memory_bytes: platform::memory_bytes().unwrap_or(0),
        gpus: platform::gpus(),
        vulkan: platform::has_vulkan(),
    }
}

/// Space this user may still use on the drive holding `dir`, which must exist.
pub fn free_disk_bytes(dir: &Path) -> Option<u64> {
    platform::free_disk_bytes(dir)
}

#[cfg(windows)]
mod platform {
    use super::Gpu;
    use std::{
        collections::HashSet,
        path::{Path, PathBuf},
    };
    use windows::{
        Win32::{
            Graphics::Dxgi::{CreateDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE, IDXGIFactory1},
            Storage::FileSystem::GetDiskFreeSpaceExW,
            System::{
                Registry::{HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW},
                SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            },
        },
        core::{HSTRING, w},
    };

    /// Microsoft's software renderers, which are not real graphics cards.
    const MICROSOFT: u32 = 0x1414;
    const MAX_ADAPTERS: u32 = 16;

    pub fn cpu_name() -> Option<String> {
        let mut name = [0u16; 128];
        let mut bytes = size_of_val(&name) as u32;
        // SAFETY: `bytes` is the true size of `name`; both outlive the call.
        let result = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                w!("HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0"),
                w!("ProcessorNameString"),
                RRF_RT_REG_SZ,
                None,
                Some(name.as_mut_ptr().cast()),
                Some(&mut bytes),
            )
        };
        result.is_ok().then(|| text(&name))
    }

    pub fn memory_bytes() -> Option<u64> {
        let mut status = MEMORYSTATUSEX {
            dwLength: size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        // SAFETY: `status` is valid and its length field is set.
        unsafe { GlobalMemoryStatusEx(&mut status) }.ok()?;
        Some(status.ullTotalPhys)
    }

    pub fn free_disk_bytes(dir: &Path) -> Option<u64> {
        let mut free = 0;
        // SAFETY: the path is null-terminated and `free` outlives the call.
        unsafe {
            GetDiskFreeSpaceExW(&HSTRING::from(dir.as_os_str()), Some(&mut free), None, None)
        }
        .ok()?;
        Some(free)
    }

    /// Checks for the file only, so no driver code is loaded into the app.
    pub fn has_vulkan() -> bool {
        std::env::var_os("SystemRoot")
            .is_some_and(|root| PathBuf::from(root).join("System32/vulkan-1.dll").is_file())
    }

    pub fn gpus() -> Vec<Gpu> {
        // SAFETY: creates a reference-counted object that frees itself.
        let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
            return Vec::new();
        };
        let mut seen = HashSet::new();
        (0..MAX_ADAPTERS)
            // SAFETY: an index past the last adapter returns an error.
            .map_while(|i| unsafe { factory.EnumAdapters1(i) }.ok())
            // SAFETY: `adapter` is a live object returned above.
            .filter_map(|adapter| unsafe { adapter.GetDesc1() }.ok())
            .filter(|d| {
                d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0 && d.VendorId != MICROSOFT
            })
            // Virtual displays can list one card several times.
            .filter(|d| seen.insert((d.VendorId, d.DeviceId, d.SubSysId)))
            .map(|d| Gpu {
                name: text(&d.Description),
                dedicated_bytes: d.DedicatedVideoMemory as u64,
            })
            .collect()
    }

    fn text(wide: &[u16]) -> String {
        let end = wide.iter().position(|c| *c == 0).unwrap_or(wide.len());
        String::from_utf16_lossy(&wide[..end]).trim().to_owned()
    }
}

/// Other systems are not supported yet and report nothing.
#[cfg(not(windows))]
mod platform {
    use super::Gpu;
    use std::path::Path;

    pub fn cpu_name() -> Option<String> {
        None
    }
    pub fn memory_bytes() -> Option<u64> {
        None
    }
    pub fn free_disk_bytes(_: &Path) -> Option<u64> {
        None
    }
    pub fn has_vulkan() -> bool {
        false
    }
    pub fn gpus() -> Vec<Gpu> {
        Vec::new()
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn reads_this_pc() {
        let pc = detect();
        assert!(!pc.cpu.is_empty());
        assert!(pc.threads > 0);
        assert!(pc.memory_bytes > 1_000_000_000);
        assert!(pc.gpus.iter().all(|g| !g.name.is_empty()));
    }

    #[test]
    fn free_space_needs_an_existing_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert!(free_disk_bytes(dir.path()).is_some());
        assert_eq!(free_disk_bytes(&dir.path().join("missing")), None);
    }
}
