//! The networks: their layers, their numbers and running them with ncnn. Made
//! by `apps/upscaler/scripts/describe-models.py`.

use std::{
    ffi::{CString, c_char, c_int, c_void},
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};
use unmetered_upscale_protocol::{Failure, Network as Kind};

/// What every network of the app does.
pub const SCALE: usize = 4;

unsafe extern "C" {
    fn network_find_gpu(name: *mut c_char, size: c_int) -> c_int;
    fn network_load(
        layers: *const c_char,
        numbers: *const u8,
        gpu: c_int,
        threads: c_int,
    ) -> *mut c_void;
    fn network_run(
        network: *const c_void,
        rgb: *const u8,
        width: c_int,
        height: c_int,
        scale: c_int,
        out: *mut f32,
    ) -> c_int;
}

pub struct Gpu {
    number: c_int,
    pub name: String,
}

pub fn find_gpu() -> Option<Gpu> {
    let mut name = [0u8; 256];
    // SAFETY: writes at most the given size, ending with a zero.
    let number = unsafe { network_find_gpu(name.as_mut_ptr().cast(), name.len() as c_int) };
    let end = name.iter().position(|b| *b == 0)?;
    (number >= 0).then(|| Gpu {
        number,
        name: String::from_utf8_lossy(&name[..end]).into_owned(),
    })
}

/// Never freed: the process ends with its work, and a graphics driver's own
/// cleanup has nothing left to save.
pub struct Network {
    handle: *mut c_void,
    /// ncnn reads from here while it runs.
    _numbers: Vec<f32>,
}

impl Network {
    pub fn load(kind: Kind, file: &Path, gpu: Option<&Gpu>, threads: u16) -> Result<Self, Failure> {
        let (layers, parts) = match kind {
            Kind::Fast => (
                include_str!("../models/fast.param"),
                include_str!("../models/fast.parts"),
            ),
            Kind::Photo => (
                include_str!("../models/photo.param"),
                include_str!("../models/photo.parts"),
            ),
            Kind::Drawing => (
                include_str!("../models/drawing.param"),
                include_str!("../models/drawing.parts"),
            ),
        };
        let numbers = numbers(file, parts).map_err(|_| Failure::Model)?;
        let layers = CString::new(layers).map_err(|_| Failure::Model)?;
        let gpu = gpu.map_or(-1, |g| g.number);
        // SAFETY: both stay valid: ncnn copies the layers, and the numbers are
        // kept in the result, whose buffer does not move with it.
        let handle = unsafe {
            network_load(
                layers.as_ptr(),
                numbers.as_ptr().cast(),
                gpu,
                threads.into(),
            )
        };
        if handle.is_null() {
            return Err(Failure::Model);
        }
        Ok(Self {
            handle,
            _numbers: numbers,
        })
    }

    /// Takes pixels of red, green and blue. Gives all red values, then all
    /// green, then all blue, from about 0 to 1.
    pub fn run(&self, rgb: &[u8], width: usize, height: usize) -> Result<Vec<f32>, Failure> {
        assert_eq!(rgb.len(), width * height * 3);
        let mut out = vec![0f32; rgb.len() * SCALE * SCALE];
        // SAFETY: the sizes were just checked and `out` has room for all.
        let result = unsafe {
            network_run(
                self.handle,
                rgb.as_ptr(),
                width as c_int,
                height as c_int,
                SCALE as c_int,
                out.as_mut_ptr(),
            )
        };
        // Some graphics drivers answer with nonsense instead of an error.
        if result != 0 || !out.iter().sum::<f32>().is_finite() {
            return Err(Failure::Engine);
        }
        Ok(out)
    }
}

/// Collects the numbers in ncnn's order. Weights start with a zero that says
/// they are plain 32-bit numbers.
fn numbers(file: &Path, parts: &str) -> io::Result<Vec<f32>> {
    let mut file = File::open(file)?;
    let mut all = Vec::new();
    for part in parts.lines() {
        let mut words = part.split(' ');
        if words.next() == Some("w") {
            all.push(0.0);
        }
        let mut number = || words.next()?.parse::<u64>().ok();
        let (at, length) = number().zip(number()).ok_or(io::ErrorKind::InvalidData)?;
        file.seek(SeekFrom::Start(at))?;
        let mut bytes = vec![0; length as usize];
        file.read_exact(&mut bytes)?;
        let values = bytes.as_chunks().0.iter();
        all.extend(values.map(|b| f32::from_le_bytes(*b)));
    }
    Ok(all)
}
