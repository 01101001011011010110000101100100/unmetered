//! Reads images, which can be damaged or made to do harm, within limits.

use crate::notes;
use image::{
    DynamicImage, GenericImageView, ImageDecoder, ImageEncoder, ImageReader, Limits, Rgb,
    codecs::jpeg::JpegEncoder, metadata::Orientation,
};
use std::{
    cell::RefCell,
    fs::File,
    io::{self, BufReader, BufWriter, Write},
    path::Path,
};
use unmetered_upscale_protocol::{Failure, MAX_PIXELS, MAX_SIDE};

const JPEG_QUALITY: u8 = 95;

/// Upright, 8 bits per color.
pub struct Picture {
    pub width: u32,
    pub height: u32,
    /// Red, green, blue and, only if some of it is transparent, alpha.
    pub pixels: Vec<u8>,
    /// The color profile. Empty means the usual one, sRGB.
    pub colors: Vec<u8>,
    /// When and with what it was taken, for the result. Can be empty.
    pub notes: Vec<u8>,
}

impl Picture {
    /// Gives every invisible pixel the color of a visible one nearby. The
    /// networks see only colors, so whatever is hidden there, often black or
    /// white, would become a rim around what is visible.
    pub fn fill_invisible(&mut self) {
        if !self.transparent() {
            return;
        }
        let (width, height) = (self.width as usize, self.height as usize);
        let (pixels, _) = self.pixels.as_chunks_mut::<4>();
        // How far the visible pixel is that a color came from.
        let far = u16::MAX - 1;
        let mut steps: Vec<u16> = pixels
            .iter()
            .map(|p| if p[3] == 0 { far } else { 0 })
            .collect();
        let mut take = |at: usize, from: usize| {
            if steps[from] + 1 < steps[at] {
                steps[at] = steps[from] + 1;
                let [r, g, b, _] = pixels[from];
                pixels[at][..3].copy_from_slice(&[r, g, b]);
            }
        };
        // Once downwards and once upwards reaches every pixel.
        for y in 0..height {
            for x in 0..width {
                let at = y * width + x;
                if y > 0 {
                    take(at, at - width);
                }
                if x > 0 {
                    take(at, at - 1);
                }
            }
            for x in (1..width).rev() {
                take(y * width + x - 1, y * width + x);
            }
        }
        for y in (1..height).rev() {
            for x in 0..width {
                take((y - 1) * width + x, y * width + x);
            }
        }
    }

    pub fn open(path: &Path) -> Result<Self, Failure> {
        read(path)
    }

    pub fn transparent(&self) -> bool {
        self.channels() == 4
    }

    pub fn channels(&self) -> usize {
        self.pixels.len() / (self.width as usize * self.height as usize)
    }
}

fn read(path: &Path) -> Result<Picture, Failure> {
    let reader = ImageReader::open(path).and_then(ImageReader::with_guessed_format);
    let mut reader = reader.map_err(|_| Failure::Image)?;
    reader.no_limits(); // set below, once the size is known
    let mut decoder = reader.into_decoder().map_err(|_| Failure::Image)?;
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 {
        return Err(Failure::Image);
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > MAX_PIXELS || width.max(height) > MAX_SIDE {
        return Err(Failure::TooLarge);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(pixels * 16 + 64_000_000);
    decoder.set_limits(limits).map_err(|_| Failure::TooLarge)?;
    let colors = decoder.icc_profile().ok().flatten();
    // Profiles for printing or for gray do not fit what the pixels become.
    let colors = colors.filter(|p| p.get(16..20) == Some(b"RGB "));
    let notes = decoder.exif_metadata().ok().flatten();
    let notes = notes.and_then(|n| notes::kept(&n));
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| Failure::Image)?;
    image.apply_orientation(orientation);

    let (width, height) = (image.width(), image.height());
    let pixels = if image.color().has_alpha() {
        let image = image.into_rgba8();
        if image.pixels().any(|p| p.0[3] < 255) {
            image.into_raw()
        } else {
            DynamicImage::from(image).into_rgb8().into_raw()
        }
    } else {
        image.into_rgb8().into_raw()
    };
    Ok(Picture {
        width,
        height,
        pixels,
        colors: colors.unwrap_or_default(),
        notes: notes.unwrap_or_default(),
    })
}

/// Converts a result of this program. It can be larger than the memory, so only
/// a few rows are read at a time.
pub fn write_jpeg(from: &Path, to: &Path) -> Result<(u32, u32, bool), Failure> {
    let rows = Rows::open(from).map_err(|_| Failure::Image)?;
    let info = rows.0.borrow().reader.info().clone();
    let transparent = info.color_type == png::ColorType::Rgba;
    let file = File::create(to).map_err(|_| Failure::Disk)?;
    let mut file = BufWriter::new(file);
    let mut encoder = JpegEncoder::new_with_quality(&mut file, JPEG_QUALITY);
    // JPEG always takes both.
    if let Some(colors) = info.icc_profile {
        let _ = encoder.set_icc_profile(colors.into_owned());
    }
    if let Some(notes) = info.exif_metadata {
        let _ = encoder.set_exif_metadata(notes.into_owned());
    }
    encoder.encode_image(&rows).map_err(|_| Failure::Disk)?;
    drop(encoder);
    if rows.0.borrow().failed {
        return Err(Failure::Image);
    }
    file.flush()
        .and_then(|()| file.get_ref().sync_all())
        .map_err(|_| Failure::Disk)?;
    Ok((info.width, info.height, transparent))
}

/// A PNG file for the JPEG encoder, which asks for squares of 8 pixels from top
/// to bottom.
struct Rows(RefCell<Window>);

struct Window {
    reader: png::Reader<BufReader<File>>,
    /// The number of the first row in `pixels`.
    from: u32,
    /// Up to 8 rows, on white.
    pixels: Vec<Rgb<u8>>,
    failed: bool,
}

impl Rows {
    const HEIGHT: u32 = 8;

    fn open(path: &Path) -> io::Result<Self> {
        let reader = png::Decoder::new(BufReader::new(File::open(path)?)).read_info()?;
        let info = reader.info();
        let known = matches!(info.color_type, png::ColorType::Rgb | png::ColorType::Rgba);
        if !known || info.bit_depth != png::BitDepth::Eight || info.interlaced {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut window = Window {
            reader,
            from: 0,
            pixels: Vec::new(),
            failed: false,
        };
        window.fill();
        Ok(Self(RefCell::new(window)))
    }
}

impl Window {
    fn fill(&mut self) {
        self.pixels.clear();
        let width = self.reader.info().width as usize;
        let height = self.reader.info().height;
        let on_white = |[r, g, b, a]: &[u8; 4]| {
            let mix = |c: u8| {
                let sum = u32::from(c) * u32::from(*a) + 255 * (255 - u32::from(*a));
                ((sum + 127) / 255) as u8
            };
            Rgb([mix(*r), mix(*g), mix(*b)])
        };
        for _ in self.from..height.min(self.from + Rows::HEIGHT) {
            match self.reader.next_row() {
                Ok(Some(row)) if row.data().len() == width * 4 => {
                    let (pixels, _) = row.data().as_chunks();
                    self.pixels.extend(pixels.iter().map(on_white));
                }
                Ok(Some(row)) if row.data().len() == width * 3 => {
                    let (pixels, _) = row.data().as_chunks();
                    self.pixels.extend(pixels.iter().map(|p| Rgb(*p)));
                }
                // The encoder cannot stop, so this is reported at the end.
                _ => {
                    self.failed = true;
                    self.pixels.resize(self.pixels.len() + width, Rgb([0; 3]));
                }
            }
        }
    }
}

impl GenericImageView for Rows {
    type Pixel = Rgb<u8>;

    fn dimensions(&self) -> (u32, u32) {
        self.0.borrow().reader.info().size()
    }

    fn get_pixel(&self, x: u32, y: u32) -> Rgb<u8> {
        let mut window = self.0.borrow_mut();
        while y >= window.from + Self::HEIGHT {
            window.from += Self::HEIGHT;
            window.fill();
        }
        let width = window.reader.info().width;
        window.pixels[((y - window.from) * width + x) as usize]
    }
}

pub fn jpeg(
    to: impl Write,
    rgb: &[u8],
    width: u32,
    height: u32,
    colors: &[u8],
    quality: u8,
) -> image::ImageResult<()> {
    let mut encoder = JpegEncoder::new_with_quality(to, quality);
    if !colors.is_empty() {
        encoder
            .set_icc_profile(colors.to_vec())
            .map_err(std::io::Error::other)?;
    }
    encoder.write_image(rgb, width, height, image::ExtendedColorType::Rgb8)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn save(image: impl Into<DynamicImage>) -> (tempfile::TempDir, std::path::PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("image");
        let image: DynamicImage = image.into();
        image
            .save_with_format(&path, image::ImageFormat::Png)
            .unwrap();
        (folder, path)
    }

    #[test]
    fn alpha_is_kept_only_when_something_is_transparent() {
        let solid = image::RgbaImage::from_pixel(3, 2, image::Rgba([9, 8, 7, 255]));
        let (_folder, path) = save(solid.clone());
        assert_eq!(Picture::open(&path).unwrap().channels(), 3);
        let mut glass = solid;
        glass.get_pixel_mut(1, 1).0[3] = 100;
        let (_folder, path) = save(glass);
        let picture = Picture::open(&path).unwrap();
        assert!(picture.transparent());
        assert_eq!((picture.width, picture.height), (3, 2));
    }

    #[test]
    fn damaged_and_huge_files_are_refused() {
        let (_folder, path) = save(image::RgbImage::new(300, 300));
        let bytes = std::fs::read(&path).unwrap();
        std::fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
        assert_eq!(Picture::open(&path).err(), Some(Failure::Image));
        std::fs::write(&path, "not an image").unwrap();
        assert_eq!(Picture::open(&path).err(), Some(Failure::Image));
        let (_folder, path) = save(image::GrayImage::new(MAX_SIDE + 1, 1));
        assert_eq!(Picture::open(&path).err(), Some(Failure::TooLarge));
    }

    #[test]
    fn a_jpeg_has_white_behind_what_is_transparent() {
        let glass = image::RgbaImage::from_pixel(8, 8, image::Rgba([0, 0, 0, 0]));
        let (folder, path) = save(glass);
        let output = folder.path().join("result.jpg");
        write_jpeg(&path, &output).unwrap();
        let picture = Picture::open(&output).unwrap();
        assert!(picture.pixels.iter().all(|v| *v > 250));
    }

    #[test]
    fn a_jpeg_is_made_row_by_row_like_all_at_once() {
        let (width, height) = (70, 45);
        let color = |x, y| image::Rgb([(x * 3) as u8, (y * 5) as u8, (x + y) as u8]);
        let image = image::RgbImage::from_fn(width, height, color);
        let (folder, path) = save(image.clone());
        let output = folder.path().join("result.jpg");
        assert_eq!(write_jpeg(&path, &output), Ok((width, height, false)));
        let mut expected = Vec::new();
        jpeg(&mut expected, &image, width, height, &[], JPEG_QUALITY).unwrap();
        assert!(std::fs::read(&output).unwrap() == expected);

        let bytes = std::fs::read(&path).unwrap();
        std::fs::write(&path, &bytes[..bytes.len() * 2 / 3]).unwrap();
        assert_eq!(write_jpeg(&path, &output), Err(Failure::Image));
    }

    #[test]
    fn invisible_pixels_get_the_color_of_their_neighbors() {
        let red = [200, 10, 20, 255];
        let mut picture = Picture {
            width: 5,
            height: 4,
            pixels: [0, 255, 0, 0].repeat(20),
            colors: Vec::new(),
            notes: Vec::new(),
        };
        picture.fill_invisible(); // nothing visible, nothing to do
        assert_eq!(picture.pixels[..4], [0, 255, 0, 0]);
        picture.pixels[12 * 4..][..4].copy_from_slice(&red);
        picture.fill_invisible();
        let (pixels, _) = picture.pixels.as_chunks::<4>();
        for (at, pixel) in pixels.iter().enumerate() {
            assert_eq!(pixel[..3], red[..3]);
            assert_eq!(pixel[3], if at == 12 { 255 } else { 0 });
        }
    }

    #[test]
    fn photos_are_turned_upright() {
        // A JPEG that is 2 wide and 1 high, with the note "turn it by 90 degrees".
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("photo.jpg");
        let mut bytes = Vec::new();
        jpeg(&mut bytes, &[0; 6], 2, 1, &[], 90).unwrap();
        let mut marker = vec![0xff, 0xe1, 0, 0];
        marker.extend(b"Exif\0\0");
        marker.extend(notes::tests::sample(true));
        marker[3] = marker.len() as u8 - 2;
        bytes.splice(2..2, marker);
        std::fs::write(&path, bytes).unwrap();
        let picture = Picture::open(&path).unwrap();
        assert_eq!((picture.width, picture.height), (1, 2));
        assert!(picture.notes.windows(7).any(|w| w == b"TestCam"));
    }
}
