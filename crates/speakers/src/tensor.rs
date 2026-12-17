//! Numbers with a shape, rows last.

use crate::Error;
use std::{borrow::Cow, sync::Arc};

#[derive(Clone, Debug)]
pub enum Data {
    Floats(Arc<Vec<f32>>),
    Ints(Arc<Vec<i64>>),
}

#[derive(Clone, Debug)]
pub struct Tensor {
    pub shape: Vec<usize>,
    pub data: Data,
}

const MISMATCH: Error = Error::Model("shapes do not match");

impl Tensor {
    pub fn new(shape: Vec<usize>, data: Data) -> Result<Self, Error> {
        let len = match &data {
            Data::Floats(v) => v.len(),
            Data::Ints(v) => v.len(),
        };
        let wanted = shape.iter().try_fold(1_usize, |a, &b| a.checked_mul(b));
        if wanted != Some(len) {
            return Err(MISMATCH);
        }
        Ok(Self { shape, data })
    }

    pub fn floats(shape: Vec<usize>, data: Vec<f32>) -> Result<Self, Error> {
        Self::new(shape, Data::Floats(data.into()))
    }

    pub fn ints(shape: Vec<usize>, data: Vec<i64>) -> Result<Self, Error> {
        Self::new(shape, Data::Ints(data.into()))
    }

    pub fn f(&self) -> Result<&[f32], Error> {
        match &self.data {
            Data::Floats(v) => Ok(v),
            Data::Ints(_) => Err(Error::Model("expected decimal numbers")),
        }
    }

    /// Without a copy if nothing else uses the numbers.
    pub fn into_floats(self) -> Result<(Vec<usize>, Vec<f32>), Error> {
        match self.data {
            Data::Floats(v) => Ok((self.shape, Arc::unwrap_or_clone(v))),
            Data::Ints(_) => Err(Error::Model("expected decimal numbers")),
        }
    }

    pub fn i(&self) -> Result<&[i64], Error> {
        match &self.data {
            Data::Ints(v) => Ok(v),
            Data::Floats(_) => Err(Error::Model("expected whole numbers")),
        }
    }

    pub fn len(&self) -> usize {
        self.shape.iter().product()
    }

    pub fn reshaped(&self, shape: Vec<usize>) -> Result<Self, Error> {
        Self::new(shape, self.data.clone())
    }

    /// Positions in the data after the axis, at it, and before it.
    pub fn around(&self, axis: usize) -> Result<(usize, usize, usize), Error> {
        if axis >= self.shape.len() {
            return Err(MISMATCH);
        }
        Ok((
            self.shape[..axis].iter().product(),
            self.shape[axis],
            self.shape[axis + 1..].iter().product(),
        ))
    }

    /// `axis` as ONNX writes it: negative ones count from the end.
    pub fn axis(&self, axis: i64) -> Result<usize, Error> {
        place(axis, self.shape.len())
    }
}

pub fn place(index: i64, len: usize) -> Result<usize, Error> {
    let index = if index < 0 { index + len as i64 } else { index };
    usize::try_from(index)
        .ok()
        .filter(|&i| i < len)
        .ok_or(MISMATCH)
}

pub fn broadcast_shape(a: &[usize], b: &[usize]) -> Result<Vec<usize>, Error> {
    let rank = a.len().max(b.len());
    let at = |s: &[usize], i: usize| (i + s.len()).checked_sub(rank).map_or(1, |i| s[i]);
    (0..rank)
        .map(|i| match (at(a, i), at(b, i)) {
            (x, y) if x == y => Ok(x),
            (1, x) | (x, 1) => Ok(x),
            _ => Err(MISMATCH),
        })
        .collect()
}

/// Repeats `data` so that it fills `shape`.
pub fn broadcast<'a, T: Copy>(data: &'a [T], from: &[usize], shape: &[usize]) -> Cow<'a, [T]> {
    if from == shape {
        return data.into();
    }
    let mut steps = vec![0; shape.len()];
    let mut step = 1;
    for (i, &d) in from.iter().enumerate().rev() {
        steps[i + shape.len() - from.len()] = if d == 1 { 0 } else { step };
        step *= d;
    }
    walk(data, shape, &steps).into()
}

/// Reads `data` in the order given by a step for each dimension.
pub fn walk<T: Copy>(data: &[T], shape: &[usize], steps: &[usize]) -> Vec<T> {
    let total = shape.iter().product();
    let mut out = Vec::with_capacity(total);
    let Some((&width, outer)) = shape.split_last() else {
        return data.first().copied().into_iter().collect();
    };
    if total == 0 {
        return out;
    }
    let inner = steps[outer.len()];
    let mut index = vec![0; outer.len()];
    let mut from = 0;
    loop {
        out.extend((0..width).map(|i| data[from + i * inner]));
        let mut d = outer.len();
        loop {
            if d == 0 {
                return out;
            }
            d -= 1;
            index[d] += 1;
            from += steps[d];
            if index[d] < outer[d] {
                break;
            }
            from -= steps[d] * outer[d];
            index[d] = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_shapes_repeat_to_fill_larger_ones() {
        assert_eq!(broadcast_shape(&[2, 1, 3], &[4, 1]).unwrap(), [2, 4, 3]);
        assert!(broadcast_shape(&[2], &[3]).is_err());
        assert_eq!(*broadcast(&[1, 2], &[2, 1], &[2, 3]), [1, 1, 1, 2, 2, 2]);
        assert_eq!(*broadcast(&[7], &[], &[2]), [7, 7]);
    }

    #[test]
    fn a_shape_must_fit_its_data() {
        assert!(Tensor::floats(vec![2, 2], vec![0.0; 3]).is_err());
        assert!(Tensor::floats(vec![usize::MAX, 2], vec![]).is_err());
    }
}
