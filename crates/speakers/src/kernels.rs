//! The calculations that take nearly all of the time.

use crate::{Error, onnx::Node, tensor::Tensor};
use std::ops::Range;

const MISMATCH: Error = Error::Model("shapes do not match");

pub fn sigmoid(v: f32) -> f32 {
    1.0 / (1.0 + (-v).exp())
}

/// Row-major `a` (rows x inner) times `b` (inner x columns), added to `out`.
fn gemm(a: &[f32], b: &[f32], out: &mut [f32], rows: usize, inner: usize, columns: usize) {
    strided(
        a,
        b,
        (inner, columns, 1),
        out,
        columns,
        [rows, inner, columns],
    );
}

/// `steps`: between rows of `a`, rows of `b` and columns of `b`. `out_row`:
/// between rows of `out`.
fn strided(
    a: &[f32],
    b: &[f32],
    steps: (usize, usize, usize),
    out: &mut [f32],
    out_row: usize,
    [rows, inner, columns]: [usize; 3],
) {
    if rows == 0 || inner == 0 || columns == 0 {
        return;
    }
    let (a_row, b_row, b_column) = steps;
    assert!(a.len() >= (rows - 1) * a_row + inner);
    assert!(b.len() > (inner - 1) * b_row + (columns - 1) * b_column);
    assert!(columns <= out_row && out.len() >= (rows - 1) * out_row + columns);
    // SAFETY: every place that is read or written lies within the slices, as
    // checked above, and `out` does not overlap the others.
    unsafe {
        matrixmultiply::sgemm(
            rows,
            inner,
            columns,
            1.0,
            a.as_ptr(),
            a_row as isize,
            1,
            b.as_ptr(),
            b_row as isize,
            b_column as isize,
            1.0,
            out.as_mut_ptr(),
            out_row as isize,
            1,
        );
    }
}

pub fn multiply(a: &Tensor, b: &Tensor) -> Result<Tensor, Error> {
    let ([.., _, inner], [inner_b, columns]) = (&a.shape[..], &b.shape[..]) else {
        return Err(MISMATCH);
    };
    if inner != inner_b {
        return Err(MISMATCH);
    }
    let rows = a.len() / (*inner).max(1);
    let mut out = vec![0.0; rows * columns];
    gemm(a.f()?, b.f()?, &mut out, rows, *inner, *columns);
    let mut shape = a.shape.clone();
    if let Some(last) = shape.last_mut() {
        *last = *columns;
    }
    Tensor::floats(shape, out)
}

/// Scales each channel with fixed statistics, or with its own.
pub fn normalize(
    x: Tensor,
    scale: &[f32],
    shift: &[f32],
    fixed: Option<(&[f32], &[f32])>,
    epsilon: f32,
) -> Result<Tensor, Error> {
    let (batches, channels, size) = x.around(1)?;
    let fits = |s: &[f32]| s.len() == channels;
    if !fits(scale) || !fits(shift) || fixed.is_some_and(|(m, v)| !fits(m) || !fits(v)) {
        return Err(MISMATCH);
    }
    if size == 0 || channels == 0 {
        return Err(Error::Model("empty input"));
    }
    let (shape, mut out) = x.into_floats()?;
    for batch in out.chunks_mut(channels * size).take(batches) {
        for (c, values) in batch.chunks_mut(size).enumerate() {
            let (mean, variance) = match fixed {
                Some((mean, variance)) => (mean[c], variance[c]),
                None => {
                    // In f64: a long row of small numbers loses too much.
                    let n = size as f64;
                    let mean = values.iter().map(|&v| f64::from(v)).sum::<f64>() / n;
                    let squares = values.iter().map(|&v| (f64::from(v) - mean).powi(2));
                    (mean as f32, (squares.sum::<f64>() / n) as f32)
                }
            };
            let factor = scale[c] / (variance + epsilon).sqrt();
            let offset = shift[c] - mean * factor;
            values.iter_mut().for_each(|v| *v = *v * factor + offset);
        }
    }
    Tensor::floats(shape, out)
}

/// A window that moves over the last one or two axes.
pub struct Window {
    kernel: [usize; 2],
    strides: [usize; 2],
    dilations: [usize; 2],
    /// Top, left, bottom, right.
    pads: [usize; 4],
    round_up: bool,
}

impl Window {
    pub fn of(node: &Node) -> Result<Self, Error> {
        let size = |v: i64| usize::try_from(v).map_err(|_| Error::Model("bad window"));
        let read = |name: &str| match node.ints(name) {
            None => Ok([1; 2]),
            Some(&[x]) => Ok([1, size(x)?]),
            Some(&[y, x]) => Ok([size(y)?, size(x)?]),
            Some(_) => Err(Error::Model("bad window")),
        };
        let pads = match node.ints("pads") {
            None => [0; 4],
            Some(&[l, r]) => [0, size(l)?, 0, size(r)?],
            Some(&[t, l, b, r]) => [size(t)?, size(l)?, size(b)?, size(r)?],
            Some(_) => return Err(Error::Model("bad window")),
        };
        let window = Self {
            kernel: read("kernel_shape")?,
            strides: read("strides")?,
            dilations: read("dilations")?,
            pads,
            round_up: node.int("ceil_mode", 0) != 0,
        };
        let moves = [window.kernel, window.strides, window.dilations];
        if moves.as_flattened().contains(&0) {
            return Err(Error::Model("bad window"));
        }
        Ok(window)
    }

    fn places(&self, axis: usize, size: usize) -> Result<usize, Error> {
        let covered = (self.kernel[axis] - 1) * self.dilations[axis] + 1;
        let room = (size + self.pads[axis] + self.pads[axis + 2])
            .checked_sub(covered)
            .ok_or(Error::Model("the sound is too short"))?;
        Ok(if self.round_up {
            room.div_ceil(self.strides[axis]) + 1
        } else {
            room / self.strides[axis] + 1
        })
    }
}

/// Batches, channels, height and width. A row of sound has the height 1.
fn sides(x: &Tensor) -> Result<[usize; 4], Error> {
    match x.shape[..] {
        [n, c, w] => Ok([n, c, 1, w]),
        [n, c, h, w] => Ok([n, c, h, w]),
        _ => Err(MISMATCH),
    }
}

fn like(x: &Tensor, [n, c, h, w]: [usize; 4]) -> Vec<usize> {
    if x.shape.len() == 3 {
        vec![n, c, w]
    } else {
        vec![n, c, h, w]
    }
}

/// Numbers that are multiplied at once.
const PATCHES: usize = 1 << 16;

pub fn convolve(
    x: &Tensor,
    filters: &Tensor,
    bias: Option<&[f32]>,
    window: &Window,
) -> Result<Tensor, Error> {
    let [batches, channels, height, width] = sides(x)?;
    let [count, depth, kh, kw] = sides(filters)?;
    if depth != channels
        || [kh, kw] != window.kernel
        || bias.is_some_and(|b| b.len() != count)
        || channels * height * width == 0
    {
        return Err(MISMATCH);
    }
    let (oh, ow) = (window.places(0, height)?, window.places(1, width)?);
    let places = oh * ow;
    let inner = channels * kh * kw;
    let plain = window.pads == [0; 4] && window.strides[0] == 1;
    let (data, weights) = (x.f()?, filters.f()?);
    let mut out = Vec::with_capacity(batches * count * places);
    let mut patches = Vec::new();
    for batch in data.chunks(channels * height * width).take(batches) {
        let from = out.len();
        match bias {
            Some(bias) => bias
                .iter()
                .for_each(|&b| out.extend(std::iter::repeat_n(b, places))),
            None => out.resize(from + count * places, 0.0),
        }
        let out = &mut out[from..];
        if plain && [kh, kw] == [1, 1] && window.strides[1] == 1 {
            gemm(weights, batch, out, count, inner, places);
        } else if plain && channels == 1 && height == 1 {
            // The windows overlap in memory just as they do in the sound.
            let steps = (inner, window.dilations[1], window.strides[1]);
            strided(weights, batch, steps, out, places, [count, inner, places]);
        } else {
            let size = [channels, height, width];
            // In pieces that fit into the processor's cache.
            let piece = (PATCHES / inner).clamp(16, 1024);
            for oy in 0..oh {
                for from in (0..ow).step_by(piece) {
                    let end = ow.min(from + piece);
                    spread(batch, size, window, (oy, from..end), &mut patches);
                    let steps = (inner, end - from, 1);
                    let out = &mut out[oy * ow + from..];
                    let size = [count, inner, end - from];
                    strided(weights, &patches, steps, out, places, size);
                }
            }
        }
    }
    Tensor::floats(like(x, [batches, count, oh, ow]), out)
}

/// One row for each weight of a filter, one column for each place of the
/// window in one row of the result, so that a convolution becomes a matrix
/// multiplication.
fn spread(
    x: &[f32],
    [channels, height, width]: [usize; 3],
    window: &Window,
    (oy, places): (usize, Range<usize>),
    out: &mut Vec<f32>,
) {
    let [top, left, ..] = window.pads;
    let [sy, sx] = window.strides;
    let [dy, dx] = window.dilations;
    out.clear();
    for plane in x.chunks(height * width).take(channels) {
        for ky in 0..window.kernel[0] {
            let y = (oy * sy + ky * dy).checked_sub(top).filter(|&y| y < height);
            let row = y.map(|y| &plane[y * width..(y + 1) * width]);
            for shift in (0..window.kernel[1]).map(|kx| kx * dx) {
                // Places before `first` and from `end` on lie in the padding.
                let first = left.saturating_sub(shift).div_ceil(sx);
                let first = first.clamp(places.start, places.end);
                let end = (width + left).saturating_sub(shift).div_ceil(sx);
                let end = end.clamp(first, places.end);
                let Some(row) = row.filter(|_| first < end) else {
                    out.extend(std::iter::repeat_n(0.0, places.len()));
                    continue;
                };
                let start = first * sx + shift - left;
                out.extend(std::iter::repeat_n(0.0, first - places.start));
                if sx == 1 {
                    out.extend_from_slice(&row[start..start + end - first]);
                } else {
                    out.extend(row[start..].iter().step_by(sx).take(end - first));
                }
                out.extend(std::iter::repeat_n(0.0, places.end - end));
            }
        }
    }
}

/// The largest or the average value in each window, along the last axis.
pub fn pool(x: &Tensor, window: &Window, largest: bool) -> Result<Tensor, Error> {
    let [batches, channels, height, width] = sides(x)?;
    if window.kernel[0] != 1 || window.pads != [0; 4] || window.dilations != [1; 2] {
        return Err(Error::Model("unexpected window"));
    }
    if width == 0 {
        return Err(Error::Model("empty input"));
    }
    let (kernel, stride) = (window.kernel[1], window.strides[1]);
    let places = if width < kernel {
        usize::from(window.round_up)
    } else {
        window.places(1, width)?
    };
    let mut out = Vec::with_capacity(batches * channels * height * places);
    for row in x.f()?.chunks(width) {
        for start in (0..places).map(|p| p * stride) {
            let part = row.get(start..).filter(|p| !p.is_empty()).ok_or(MISMATCH)?;
            let part = &part[..kernel.min(part.len())];
            out.push(if largest {
                part.iter().copied().fold(f32::MIN, f32::max)
            } else {
                part.iter().sum::<f32>() / part.len() as f32
            });
        }
    }
    Tensor::floats(like(x, [batches, channels, height, places]), out)
}

/// A recurrent layer that reads the sound forwards and backwards. Starts with
/// an empty memory.
pub fn lstm(x: &Tensor, w: &Tensor, r: &Tensor, b: &Tensor) -> Result<Tensor, Error> {
    let (&[steps, 1, inputs], &[2, gates, inputs_w], &[2, gates_r, hidden]) =
        (&x.shape[..], &w.shape[..], &r.shape[..])
    else {
        return Err(MISMATCH);
    };
    if inputs != inputs_w || gates != gates_r || gates != 4 * hidden || b.shape != [2, 2 * gates] {
        return Err(MISMATCH);
    }
    if steps * inputs * hidden == 0 {
        return Err(Error::Model("empty input"));
    }
    let (x, w, r, b) = (x.f()?, w.f()?, r.f()?, b.f()?);
    let mut out = vec![0.0; steps * 2 * hidden];
    let mut turned = vec![0.0; gates * hidden];
    let mut sums = vec![0.0; gates * steps];
    for direction in 0..2 {
        let w = &w[direction * gates * inputs..][..gates * inputs];
        let r = &r[direction * gates * hidden..][..gates * hidden];
        let b = &b[direction * 2 * gates..][..2 * gates];
        for (row, values) in r.chunks(hidden).enumerate() {
            for (column, &v) in values.iter().enumerate() {
                turned[column * gates + row] = v;
            }
        }
        // What each step takes from the sound does not depend on the memory.
        // One column for each step.
        for (row, sums) in sums.chunks_mut(steps).enumerate() {
            sums.fill(b[row] + b[gates + row]);
        }
        let size = [gates, inputs, steps];
        strided(w, x, (inputs, 1, inputs), &mut sums, steps, size);
        let (mut h, mut c) = (vec![0.0; hidden], vec![0.0; hidden]);
        let mut now = vec![0.0; gates];
        for step in 0..steps {
            let step = if direction == 0 {
                step
            } else {
                steps - 1 - step
            };
            for (row, now) in now.iter_mut().enumerate() {
                *now = sums[row * steps + step];
            }
            advance(&turned, &mut now, &mut h, &mut c);
            out[(step * 2 + direction) * hidden..][..hidden].copy_from_slice(&h);
        }
    }
    Tensor::floats(vec![steps, 2, 1, hidden], out)
}

/// One step of a recurrent layer. `now` is what the sound says, `h` and `c`
/// are the memory.
fn advance(turned: &[f32], now: &mut [f32], h: &mut [f32], c: &mut [f32]) {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma") {
        #[target_feature(enable = "avx2,fma")]
        fn wide(turned: &[f32], now: &mut [f32], h: &mut [f32], c: &mut [f32]) {
            advance_with(turned, now, h, c, f32::mul_add);
        }
        // SAFETY: the processor has just been checked.
        unsafe { wide(turned, now, h, c) };
        return;
    }
    advance_with(turned, now, h, c, |a, b, c| a * b + c);
}

#[inline(always)]
fn advance_with(
    turned: &[f32],
    now: &mut [f32],
    h: &mut [f32],
    c: &mut [f32],
    mul_add: impl Fn(f32, f32, f32) -> f32 + Copy,
) {
    // Adds each column, multiplied by its part of the memory. Four at a time,
    // so that `now` is read and written less often.
    let n = now.len();
    let mut blocks = turned.chunks_exact(4 * n);
    let (fours, last) = h.as_chunks::<4>();
    for (block, f) in (&mut blocks).zip(fours) {
        let (p, rest) = block.split_at(n);
        let (q, rest) = rest.split_at(n);
        let (r, s) = rest.split_at(n);
        let columns = p.iter().zip(q).zip(r.iter().zip(s));
        for (now, ((p, q), (r, s))) in now.iter_mut().zip(columns) {
            let sum = mul_add(*q, f[1], mul_add(*p, f[0], *now));
            *now = mul_add(*s, f[3], mul_add(*r, f[2], sum));
        }
    }
    for (column, f) in blocks.remainder().chunks_exact(n).zip(last) {
        for (now, v) in now.iter_mut().zip(column) {
            *now = mul_add(*v, *f, *now);
        }
    }
    let sigmoid = |v: f32| 1.0 / (1.0 + exp(-v, mul_add));
    let tanh = |v: f32| 1.0 - 2.0 / (1.0 + exp(2.0 * v, mul_add));
    let (input, rest) = now.split_at(h.len());
    let (output, rest) = rest.split_at(h.len());
    let (forget, new) = rest.split_at(h.len());
    let gates = input.iter().zip(output).zip(forget.iter().zip(new));
    for ((h, c), ((input, output), (forget, new))) in h.iter_mut().zip(c).zip(gates) {
        *c = sigmoid(*forget) * *c + sigmoid(*input) * tanh(*new);
        *h = sigmoid(*output) * tanh(*c);
    }
}

/// About as exact as `f32::exp`, but written so that the compiler calculates
/// several at once.
#[inline(always)]
fn exp(v: f32, mul_add: impl Fn(f32, f32, f32) -> f32) -> f32 {
    // 2^n * e^rest. Adding this number rounds and leaves n in the lowest bits.
    const ROUND: f32 = 12_582_912.0;
    let v = v.clamp(-87.0, 87.0);
    let shifted = mul_add(v, std::f32::consts::LOG2_E, ROUND);
    let n = shifted - ROUND;
    let rest = mul_add(n, -0.693_359_4, v);
    let rest = mul_add(n, 2.121_944_4e-4, rest);
    let sum = [1.0 / 120.0, 1.0 / 24.0, 1.0 / 6.0, 0.5, 1.0, 1.0]
        .into_iter()
        .fold(1.0 / 720.0, |sum, factor| mul_add(sum, rest, factor));
    sum * f32::from_bits(shifted.to_bits().wrapping_add(127) << 23)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fast_exponential_is_exact_enough() {
        for i in -8700..=8700 {
            let v = i as f32 / 100.0;
            let error = exp(v, f32::mul_add) / v.exp() - 1.0;
            assert!(error.abs() < 1e-6, "{v}: {error}");
        }
        assert!(exp(-1000.0, f32::mul_add) < 1e-37);
        assert!(exp(1000.0, f32::mul_add).is_finite());
    }

    /// Moves the window by hand, as slowly and simply as possible.
    #[test]
    fn filters_match_the_definition() {
        let (height, width) = (7, 40);
        let sound = |c: usize, y: i64, x: i64| {
            if (0..height).contains(&y) && (0..width).contains(&x) {
                ((c as i64 * 71 + y * 13 + x * 29) % 17) as f32 - 8.0
            } else {
                0.0
            }
        };
        let weight = |i: usize| ((i * 37) % 11) as f32 - 5.0;
        let x = (0..2).flat_map(|c| (0..height).map(move |y| (c, y)));
        let x = x.flat_map(|(c, y)| (0..width).map(move |x| sound(c, y, x)));
        let x = Tensor::floats(vec![1, 2, 7, 40], x.collect()).unwrap();
        let filters = Tensor::floats(vec![3, 2, 3, 3], (0..54).map(weight).collect()).unwrap();
        for (strides, dilations, pads) in [
            ([1, 1], [1, 1], [1, 1, 1, 1]),
            ([2, 1], [1, 2], [1, 2, 1, 2]),
            ([1, 3], [2, 1], [0, 0, 2, 4]),
        ] {
            let window = Window {
                kernel: [3, 3],
                strides,
                dilations,
                pads,
                round_up: false,
            };
            let out = convolve(&x, &filters, Some(&[1.0, 2.0, 3.0]), &window).unwrap();
            let &[1, 3, oh, ow] = &out.shape[..] else {
                panic!("{:?}", out.shape);
            };
            for (at, &value) in out.f().unwrap().iter().enumerate() {
                let (n, oy, ox) = (at / oh / ow, at / ow % oh, at % ow);
                let mut sum = (n + 1) as f32;
                for k in 0..18 {
                    let (c, ky, kx) = (k / 9, k / 3 % 3, k % 3);
                    let y = (oy * strides[0] + ky * dilations[0]) as i64 - pads[0] as i64;
                    let x = (ox * strides[1] + kx * dilations[1]) as i64 - pads[1] as i64;
                    sum += weight(n * 18 + k) * sound(c, y, x);
                }
                assert_eq!(value, sum);
            }
        }
    }
}
