//! Writes a result from top to bottom, so that it never has to fit into memory:
//! the full image, and pieces of it for the window.

use crate::picture::jpeg;
use image::{
    ExtendedColorType, ImageEncoder,
    codecs::png::{CompressionType, FilterType, PngEncoder},
};
use std::{
    borrow::Cow,
    fs::File,
    io::{self, BufReader, BufWriter, Write},
    path::{Path, PathBuf},
};
use unmetered_upscale_protocol::{RESULT, SMALL, TILE, fit_factor, tile_name};

const VIEW_QUALITY: u8 = 92;

pub struct Output {
    folder: PathBuf,
    colors: Vec<u8>,
    width: usize,
    height: usize,
    channels: usize,
    /// Write the pieces for the window.
    view: bool,
    png: png::StreamWriter<'static, BufWriter<File>>,
    /// Rows written so far.
    rows: usize,
    /// The rows of the current line of tiles.
    strip: Vec<u8>,
    small: Vec<u8>,
    /// Sums of the pixels that become the next row of `small`.
    sums: Vec<u32>,
}

impl Output {
    pub fn create(
        folder: &Path,
        width: u32,
        height: u32,
        channels: usize,
        colors: &[u8],
        notes: &[u8],
        view: bool,
    ) -> io::Result<Self> {
        let mut info = png::Info::with_size(width, height);
        info.bit_depth = png::BitDepth::Eight;
        info.color_type = if channels == 4 {
            png::ColorType::Rgba
        } else {
            png::ColorType::Rgb
        };
        if !colors.is_empty() {
            info.icc_profile = Some(Cow::Owned(colors.to_vec()));
        }
        if !notes.is_empty() {
            info.exif_metadata = Some(Cow::Owned(notes.to_vec()));
        }
        let file = BufWriter::new(File::create(folder.join(RESULT))?);
        let mut encoder = png::Encoder::with_info(file, info)?;
        encoder.set_compression(png::Compression::Fast);
        let small_width = width.div_ceil(fit_factor(width, height)) as usize;
        Ok(Self {
            folder: folder.into(),
            colors: colors.into(),
            width: width as usize,
            height: height as usize,
            channels,
            view,
            png: encoder.write_header()?.into_stream_writer()?,
            rows: 0,
            strip: Vec::new(),
            small: Vec::new(),
            sums: vec![0; small_width * channels],
        })
    }

    /// How many rows are written.
    pub fn rows(&self) -> usize {
        self.rows
    }

    pub fn write(&mut self, row: &[u8]) -> io::Result<()> {
        assert_eq!(row.len(), self.width * self.channels);
        self.png.write_all(row)?;
        self.rows += 1;
        if !self.view {
            return Ok(());
        }
        self.strip.extend_from_slice(row);
        self.shrink(row);
        if self.rows.is_multiple_of(TILE as usize) || self.rows == self.height {
            self.write_tiles()?;
        }
        Ok(())
    }

    fn shrink(&mut self, row: &[u8]) {
        let factor = fit_factor(self.width as u32, self.height as u32) as usize;
        for (pixels, sums) in row
            .chunks(factor * self.channels)
            .zip(self.sums.chunks_mut(self.channels))
        {
            for pixel in pixels.chunks(self.channels) {
                for (sum, value) in sums.iter_mut().zip(pixel) {
                    *sum += u32::from(*value);
                }
            }
        }
        let rows = (self.rows - 1) % factor + 1;
        if rows < factor && self.rows < self.height {
            return;
        }
        for (i, sum) in self.sums.iter_mut().enumerate() {
            let columns = factor.min(self.width - i / self.channels * factor);
            let count = (columns * rows) as u32;
            self.small.push(((*sum + count / 2) / count) as u8);
            *sum = 0;
        }
    }

    fn write_tiles(&mut self) -> io::Result<()> {
        let size = TILE as usize;
        let (width, channels) = (self.width, self.channels);
        let line = (self.rows - 1) / size;
        let height = self.strip.len() / (width * channels);
        let this = &*self;
        let write = |column: usize| {
            let from = column * size * channels;
            let to = (from + size * channels).min(width * channels);
            let rows = this.strip.chunks(width * channels);
            let pixels: Vec<u8> = rows.flat_map(|r| &r[from..to]).copied().collect();
            let path = this.folder.join(tile_name(column as u32, line as u32));
            let width = (to - from) / channels;
            write_view(&path, &pixels, width as u32, height as u32, &this.colors)
        };
        std::thread::scope(|scope| {
            let tiles: Vec<_> = (0..width.div_ceil(size))
                .map(|column| scope.spawn(move || write(column)))
                .collect();
            let failed = || io::Error::from(io::ErrorKind::Other);
            tiles
                .into_iter()
                .try_for_each(|t| t.join().map_err(|_| failed())?)
        })?;
        self.strip.clear();
        Ok(())
    }

    /// Returns once everything is on the disk.
    pub fn finish(self) -> io::Result<()> {
        if self.view {
            let width = self.sums.len() / self.channels;
            let height = self.small.len() / self.sums.len();
            write_view(
                &self.folder.join(SMALL),
                &self.small,
                width as u32,
                height as u32,
                &self.colors,
            )?;
        }
        self.png.finish()?;
        File::options()
            .write(true)
            .open(self.folder.join(RESULT))?
            .sync_all()
    }
}

/// Reads a result back, row by row. Its checksums reveal damage.
pub fn check(path: &Path, width: u32, height: u32) -> io::Result<()> {
    let mut reader = png::Decoder::new(BufReader::new(File::open(path)?)).read_info()?;
    if (reader.info().width, reader.info().height) != (width, height) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    while reader.next_row()?.is_some() {}
    Ok(reader.finish()?)
}

/// For the window only: a JPEG, or a PNG when something is transparent.
pub fn write_view(
    path: &Path,
    pixels: &[u8],
    width: u32,
    height: u32,
    colors: &[u8],
) -> io::Result<()> {
    let mut file = BufWriter::new(File::create(path)?);
    let transparent = pixels.len() == width as usize * height as usize * 4;
    if transparent {
        let mut encoder =
            PngEncoder::new_with_quality(&mut file, CompressionType::Fast, FilterType::Adaptive);
        if !colors.is_empty() {
            let _ = encoder.set_icc_profile(colors.to_vec()); // PNG always takes one
        }
        encoder.write_image(pixels, width, height, ExtendedColorType::Rgba8)
    } else {
        jpeg(&mut file, pixels, width, height, colors, VIEW_QUALITY)
    }
    .map_err(io::Error::other)?;
    file.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::picture::Picture;

    #[test]
    fn a_damaged_result_is_noticed() {
        let folder = tempfile::tempdir().unwrap();
        let mut output = Output::create(folder.path(), 300, 200, 3, &[], &[], false).unwrap();
        for y in 0..200u32 {
            let row: Vec<u8> = (0..900).map(|x| (x * 7 + y * 13) as u8).collect();
            output.write(&row).unwrap();
        }
        output.finish().unwrap();
        // Nothing for the window
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
        let path = folder.path().join(RESULT);
        check(&path, 300, 200).unwrap();
        assert!(check(&path, 300, 201).is_err());
        let bytes = std::fs::read(&path).unwrap();
        let mut flipped = bytes.clone();
        flipped[bytes.len() / 2] ^= 1;
        for damaged in [&flipped[..], &bytes[..bytes.len() * 2 / 3]] {
            std::fs::write(&path, damaged).unwrap();
            assert!(check(&path, 300, 200).is_err());
        }
    }

    #[test]
    fn the_result_the_tiles_and_the_small_copy_fit_together() {
        let folder = tempfile::tempdir().unwrap();
        let (width, height) = (2500, 1030);
        let mut output = Output::create(folder.path(), width, height, 3, &[], &[], true).unwrap();
        let row = |y: u32| -> Vec<u8> {
            let pixel = |x: u32| [(x / 10) as u8, (y / 5) as u8, 128];
            (0..width).flat_map(pixel).collect()
        };
        for y in 0..height {
            output.write(&row(y)).unwrap();
        }
        output.finish().unwrap();

        let open = |name: &str| Picture::open(&folder.path().join(name)).unwrap();
        let result = open(RESULT);
        assert_eq!((result.width, result.height), (width, height));
        assert!(result.pixels == (0..height).flat_map(row).collect::<Vec<_>>());
        let small = open(SMALL);
        assert_eq!((small.width, small.height), (1250, 515));
        let last = open(&tile_name(2, 1));
        assert_eq!((last.width, last.height), (2500 - 2048, 6));
        let near = |a: u8, b: u32| u32::from(a).abs_diff(b) <= 4;
        assert!(near(last.pixels[0], 204) && near(last.pixels[1], 1024 / 5));
    }
}
