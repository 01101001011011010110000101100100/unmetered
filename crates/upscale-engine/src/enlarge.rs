//! Enlarges an image in overlapping tiles that fade into each other. Memory
//! depends on the width of the image, not on its height.

use crate::{
    network::{Network, SCALE, find_gpu},
    output::{self, Output},
    picture::Picture,
};
use unmetered_upscale_protocol::{Event, Failure, RESULT, Request};

/// In pixels of the original. The values come from `spikes/ups-01/README.md`.
const TILE: usize = 200;
/// What the network sees around a tile. Less leaves a visible grid.
const CONTEXT: usize = 32;
/// Tiles fade into each other this far on both sides of their border.
const FADE: usize = 16;

pub fn enlarge(request: &Request, send: fn(Event)) -> Result<(u32, u32, bool), Failure> {
    let Request::Enlarge {
        image,
        folder,
        network,
        model,
        scale,
        gpu,
        threads,
        view,
    } = request
    else {
        return Err(Failure::Engine);
    };
    if !matches!(scale, 2 | 4) {
        return Err(Failure::Engine);
    }
    let mut picture = Picture::open(image)?;
    picture.fill_invisible();
    let gpu = if *gpu {
        Some(find_gpu().ok_or(Failure::NoGpu)?)
    } else {
        None
    };
    let network = Network::load(*network, model, gpu.as_ref(), *threads)?;
    send(Event::Started {
        gpu: gpu.map(|g| g.name),
    });
    let (width, height) = (picture.width * scale, picture.height * scale);
    let transparent = picture.transparent();
    let channels = picture.channels();
    let output = Output::create(
        folder,
        width,
        height,
        channels,
        &picture.colors,
        &picture.notes,
        *view,
    )
    .map_err(|_| Failure::Disk)?;
    let mut rows = Rows {
        picture: &picture,
        shrink: SCALE / *scale as usize,
        output,
        waiting: Vec::new(),
    };
    in_tiles(
        &picture,
        |rgb, w, h| network.run(rgb, w, h),
        |row| rows.add(row).map_err(|_| Failure::Disk),
        |done| send(Event::Progress { done }),
    )?;
    rows.output.finish().map_err(|_| Failure::Disk)?;
    if !view {
        output::check(&folder.join(RESULT), width, height).map_err(|_| Failure::Disk)?;
    }
    Ok((width, height, transparent))
}

/// Gives the enlarged rows from top to bottom, with red, green and blue values
/// from about 0 to 1.
fn in_tiles(
    picture: &Picture,
    run: impl Fn(&[u8], usize, usize) -> Result<Vec<f32>, Failure>,
    mut on_row: impl FnMut(&[f32]) -> Result<(), Failure>,
    on_progress: impl Fn(f32),
) -> Result<(), Failure> {
    let (width, height) = (picture.width as usize, picture.height as usize);
    let channels = picture.channels();
    let fade = FADE * SCALE;
    let line = width * SCALE * 3;
    let columns: Vec<Span> = spans(width).collect();
    let lines: Vec<Span> = spans(height).collect();
    // Rows that still wait for the tiles below them.
    let highest = lines.iter().map(Span::len).max().unwrap_or(0);
    let mut rows = vec![0f32; line * (highest + 2 * FADE) * SCALE];
    let mut top = 0; // the row of the result where `rows` starts
    let mut tiles = 0;
    for down in &lines {
        for across in &columns {
            let (w, h) = (across.len() + 2 * CONTEXT, down.len() + 2 * CONTEXT);
            let mut rgb = Vec::with_capacity(w * h * 3);
            for y in 0..h {
                let y = mirrored(down.from + y, height);
                for x in 0..w {
                    let x = mirrored(across.from + x, width);
                    let at = (y * width + x) * channels;
                    rgb.extend_from_slice(&picture.pixels[at..at + 3]);
                }
            }
            let result = run(&rgb, w, h)?;
            let across_weights = across.weights(fade);
            for (y, down_weight) in down.weights(fade) {
                let row = &mut rows[(y - top) * line..][..line];
                // Rows and columns of the tile's own result.
                let own = (y + CONTEXT * SCALE - down.from * SCALE) * w * SCALE;
                for color in 0..3 {
                    let values = &result[color * w * h * SCALE * SCALE + own..][..w * SCALE];
                    for (x, weight) in &across_weights {
                        let value = values[x + CONTEXT * SCALE - across.from * SCALE];
                        row[x * 3 + color] += value * weight * down_weight;
                    }
                }
            }
            tiles += 1;
            on_progress(tiles as f32 / (columns.len() * lines.len()) as f32);
        }
        let done = if down.last {
            height * SCALE
        } else {
            down.to * SCALE - fade
        };
        for row in rows.chunks(line).take(done - top) {
            on_row(row)?;
        }
        let gone = (done - top) * line;
        rows.copy_within(gone.., 0);
        let kept = rows.len() - gone;
        rows[kept..].fill(0.0);
        top = done;
    }
    Ok(())
}

/// Where a tile is in one direction, in pixels of the original.
struct Span {
    from: usize,
    to: usize,
    first: bool,
    last: bool,
}

fn spans(size: usize) -> impl Iterator<Item = Span> {
    // A last tile that is shorter than its fade would not add up.
    let count = (size / TILE + usize::from(size % TILE >= 2 * FADE)).max(1);
    (0..count).map(move |i| Span {
        from: i * TILE,
        to: if i + 1 == count { size } else { (i + 1) * TILE },
        first: i == 0,
        last: i + 1 == count,
    })
}

impl Span {
    fn len(&self) -> usize {
        self.to - self.from
    }

    /// The positions in the result that this tile contributes to, and how much.
    /// Two tiles that meet always add up to 1.
    fn weights(&self, fade: usize) -> Vec<(usize, f32)> {
        let (from, to) = (self.from * SCALE, self.to * SCALE);
        let start = if self.first { from } else { from - fade };
        let end = if self.last { to } else { to + fade };
        let weight = |at: usize| {
            let band = 2.0 * fade as f32;
            let rising = (at + fade) as f32 - from as f32 + 0.5;
            let falling = (to + fade) as f32 - at as f32 - 0.5;
            let rising = if self.first { 1.0 } else { rising / band };
            let falling = if self.last { 1.0 } else { falling / band };
            (at, rising.min(falling).clamp(0.0, 1.0))
        };
        (start..end).map(weight).collect()
    }
}

/// Turns enlarged rows into those of the result: smaller where that is wanted,
/// and with the transparency of the original.
struct Rows<'a> {
    picture: &'a Picture,
    /// How many rows and columns become one.
    shrink: usize,
    output: Output,
    waiting: Vec<f32>,
}

impl Rows<'_> {
    fn add(&mut self, row: &[f32]) -> std::io::Result<()> {
        self.waiting.extend_from_slice(row);
        if self.waiting.len() < row.len() * self.shrink {
            return Ok(());
        }
        let y = self.output.rows();
        let scale = SCALE / self.shrink;
        let share = 255.0 / (self.shrink * self.shrink) as f32;
        let channels = self.picture.channels();
        let mut result = Vec::with_capacity(row.len() / 3 / self.shrink * channels);
        for x in 0..row.len() / 3 / self.shrink {
            for color in 0..3 {
                let mut sum = 0.0;
                for line in self.waiting.chunks(row.len()) {
                    for i in 0..self.shrink {
                        sum += line[(x * self.shrink + i) * 3 + color];
                    }
                }
                result.push((sum * share).round() as u8); // stays within 0 to 255
            }
            if channels == 4 {
                result.push(alpha(self.picture, x, y, scale));
            }
        }
        self.waiting.clear();
        self.output.write(&result)
    }
}

/// The network knows only colors, so transparency is enlarged smoothly.
fn alpha(picture: &Picture, x: usize, y: usize, scale: usize) -> u8 {
    let place = |at: usize, size: u32| {
        let at = ((at as f32 + 0.5) / scale as f32 - 0.5).clamp(0.0, size as f32 - 1.0);
        let before = at as usize;
        (before, (before + 1).min(size as usize - 1), at.fract())
    };
    let (left, right, across) = place(x, picture.width);
    let (above, below, down) = place(y, picture.height);
    let value =
        |x: usize, y: usize| f32::from(picture.pixels[(y * picture.width as usize + x) * 4 + 3]);
    let mix = |a: f32, b: f32, share: f32| a + (b - a) * share;
    let upper = mix(value(left, above), value(right, above), across);
    let lower = mix(value(left, below), value(right, below), across);
    mix(upper, lower, down).round() as u8
}

/// The pixel for a place counted from `CONTEXT` before the image. Beyond the
/// edges the image is mirrored: repeating the outermost pixels makes stripes
/// that the networks turn into lines.
fn mirrored(at: usize, size: usize) -> usize {
    let period = (2 * size - 2).max(1);
    let at = (at + CONTEXT * period - CONTEXT) % period;
    at.min(period - at) % size
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_image_is_mirrored_beyond_its_edges() {
        let around = |size, from: usize| -> Vec<usize> {
            (from..from + 6).map(|at| mirrored(at, size)).collect()
        };
        assert_eq!(around(100, CONTEXT - 3), [3, 2, 1, 0, 1, 2]);
        assert_eq!(around(100, CONTEXT + 97), [97, 98, 99, 98, 97, 96]);
        assert_eq!(around(3, CONTEXT - 3), [1, 2, 1, 0, 1, 2]);
        assert_eq!(around(2, CONTEXT - 1), [1, 0, 1, 0, 1, 0]);
        assert_eq!(around(1, 0), [0; 6]);
    }

    /// Stands in for a network: every pixel becomes a square.
    fn squares(rgb: &[u8], width: usize, height: usize) -> Result<Vec<f32>, Failure> {
        let mut out = Vec::new();
        for color in 0..3 {
            for y in 0..height * SCALE {
                for x in 0..width * SCALE {
                    let at = (y / SCALE * width + x / SCALE) * 3 + color;
                    out.push(f32::from(rgb[at]) / 255.0);
                }
            }
        }
        Ok(out)
    }

    #[test]
    fn tiles_of_any_size_join_without_a_trace() {
        for (width, height) in [(1, 1), (199, 201), (231, 233), (400, 432), (650, 33)] {
            let value = |i: usize| (i * 7919 % 251) as u8;
            let picture = Picture {
                width,
                height,
                pixels: (0..(width * height * 3) as usize).map(value).collect(),
                colors: Vec::new(),
                notes: Vec::new(),
            };
            let mut count = 0;
            let on_row = |row: &[f32]| {
                let y = count / SCALE;
                count += 1;
                for (x, pixel) in row.chunks(3).enumerate() {
                    let at = (y * width as usize + x / SCALE) * 3;
                    for (value, expected) in pixel.iter().zip(&picture.pixels[at..]) {
                        let expected = f32::from(*expected) / 255.0;
                        assert!((value - expected).abs() < 1e-4, "{width}x{height} {x} {y}");
                    }
                }
                Ok(())
            };
            in_tiles(&picture, squares, on_row, |_| ()).unwrap();
            assert_eq!(count, height as usize * SCALE);
        }
    }

    #[test]
    fn transparency_is_enlarged_smoothly() {
        let picture = Picture {
            width: 2,
            height: 1,
            pixels: vec![0, 0, 0, 0, 0, 0, 0, 200],
            colors: Vec::new(),
            notes: Vec::new(),
        };
        let row: Vec<u8> = (0..8).map(|x| alpha(&picture, x, 3, 4)).collect();
        assert_eq!(row, [0, 0, 25, 75, 125, 175, 200, 200]);
    }
}
