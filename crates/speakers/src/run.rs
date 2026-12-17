//! Calculates an ONNX graph step by step. Only what the two models need is
//! here; anything else is refused when a model is loaded.

use crate::{
    Error,
    kernels::{self, Window},
    onnx::{Attribute, Graph, Node, parse},
    tensor::{Data, Tensor, broadcast, broadcast_shape, place, walk},
};
use std::collections::{HashMap, HashSet};

const KNOWN: &[&str] = &[
    "Abs",
    "Add",
    "AveragePool",
    "BatchNormalization",
    "Cast",
    "Concat",
    "Constant",
    "ConstantOfShape",
    "Conv",
    "Div",
    "Equal",
    "Expand",
    "Flatten",
    "Gather",
    "Identity",
    "If",
    "InstanceNormalization",
    "LSTM",
    "LeakyRelu",
    "LogSoftmax",
    "MatMul",
    "MaxPool",
    "Mul",
    "Pad",
    "ReduceMean",
    "ReduceProd",
    "Relu",
    "Reshape",
    "Shape",
    "Sigmoid",
    "Slice",
    "Sqrt",
    "Squeeze",
    "Sub",
    "Transpose",
    "Unsqueeze",
    "Where",
];

const MISMATCH: Error = Error::Model("shapes do not match");
const BAD_SHAPE: Error = Error::Model("bad shape");
const MIXED: Error = Error::Model("mixed number types");

pub struct Model {
    graph: Graph,
    /// For each step, the values that no later step needs.
    finished: Vec<Vec<String>>,
}

type Values<'a> = HashMap<&'a str, Tensor>;

impl Model {
    pub fn load(file: &[u8]) -> Result<Self, Error> {
        let graph = parse(file)?;
        check(&graph)?;
        if graph.inputs.len() != 1 || graph.outputs.is_empty() {
            return Err(Error::Model("unexpected inputs or outputs"));
        }
        let mut later: HashSet<&str> = graph.outputs.iter().map(String::as_str).collect();
        let mut finished = Vec::new();
        for node in graph.nodes.iter().rev() {
            let mut used = Vec::new();
            names(node, &mut used);
            let last = used.into_iter().filter(|name| later.insert(name));
            finished.push(last.map(str::to_owned).collect());
        }
        finished.reverse();
        Ok(Self { graph, finished })
    }

    /// The first output for one input.
    pub fn run(&self, input: Tensor) -> Result<Tensor, Error> {
        let mut values = Values::new();
        values.insert(&self.graph.inputs[0], input);
        for (node, finished) in self.graph.nodes.iter().zip(&self.finished) {
            step(node, &mut values, &[&self.graph], finished)?;
            for name in finished {
                values.remove(name.as_str());
            }
        }
        find(&self.graph.outputs[0], &values, &[&self.graph]).cloned()
    }
}

fn check(graph: &Graph) -> Result<(), Error> {
    for node in &graph.nodes {
        if !KNOWN.contains(&node.op.as_str()) {
            return Err(Error::Model("unknown calculation"));
        }
        for attribute in node.attributes.values() {
            if let Attribute::Graph(inner) = attribute {
                check(inner)?;
            }
        }
    }
    Ok(())
}

fn names<'a>(node: &'a Node, out: &mut Vec<&'a str>) {
    out.extend(node.inputs.iter().map(String::as_str));
    for attribute in node.attributes.values() {
        if let Attribute::Graph(graph) = attribute {
            out.extend(graph.outputs.iter().map(String::as_str));
            graph.nodes.iter().for_each(|node| names(node, out));
        }
    }
}

fn find<'v>(name: &str, values: &'v Values, graphs: &[&'v Graph]) -> Result<&'v Tensor, Error> {
    values
        .get(name)
        .or_else(|| graphs.iter().rev().find_map(|g| g.constants.get(name)))
        .ok_or(Error::Model("a value is missing"))
}

fn step<'a>(
    node: &'a Node,
    values: &mut Values<'a>,
    graphs: &[&'a Graph],
    finished: &[String],
) -> Result<(), Error> {
    if node.op == "If" {
        let condition = node.inputs.first().map_or("", String::as_str);
        let branch = match find(condition, values, graphs)?.i()?.first() {
            Some(0) => "else_branch",
            _ => "then_branch",
        };
        let Some(Attribute::Graph(inner)) = node.attributes.get(branch) else {
            return Err(Error::Model("a branch is missing"));
        };
        let graphs = [graphs, &[inner]].concat();
        for node in &inner.nodes {
            step(node, values, &graphs, &[])?;
        }
        for (from, to) in inner.outputs.iter().zip(&node.outputs) {
            let value = find(from, values, &graphs)?.clone();
            values.insert(to, value);
        }
        return Ok(());
    }
    // A value that nobody else needs can be changed in place.
    let first = match node.inputs.split_first() {
        None => None,
        Some((name, rest)) => {
            let last = finished.contains(name) && !rest.contains(name);
            let owned = if last {
                values.remove(name.as_str())
            } else {
                None
            };
            Some(match owned {
                Some(value) => value,
                None => find(name, values, graphs)?.clone(),
            })
        }
    };
    let others = node
        .inputs
        .iter()
        .skip(1)
        .map(|name| match name.as_str() {
            "" => Ok(None),
            name => find(name, values, graphs).map(Some),
        })
        .collect::<Result<Vec<_>, _>>()?;
    let output = calculate(node, first, &Inputs(&others))?;
    if let Some(name) = node.outputs.first() {
        values.insert(name, output);
    }
    Ok(())
}

/// All but the first, which is number 0.
struct Inputs<'a>(&'a [Option<&'a Tensor>]);

impl<'a> Inputs<'a> {
    fn get(&self, index: usize) -> Result<&'a Tensor, Error> {
        self.optional(index)
            .ok_or(Error::Model("an input is missing"))
    }

    fn optional(&self, index: usize) -> Option<&'a Tensor> {
        self.0.get(index.checked_sub(1)?).copied().flatten()
    }
}

fn calculate(node: &Node, first: Option<Tensor>, inputs: &Inputs) -> Result<Tensor, Error> {
    if node.op == "Constant" {
        return match node.attributes.get("value") {
            Some(Attribute::Tensor(value)) => Ok(value.clone()),
            _ => Err(Error::Model("a constant has no value")),
        };
    }
    let owned = first.ok_or(Error::Model("an input is missing"))?;
    let x = &owned;
    match node.op.as_str() {
        "Identity" => Ok(owned),
        "Abs" => each(owned, f32::abs),
        "Relu" => each(owned, |v| v.max(0.0)),
        "Sigmoid" => each(owned, kernels::sigmoid),
        "Sqrt" => each(owned, f32::sqrt),
        "LeakyRelu" => {
            let slope = node.float("alpha", 0.01);
            each(owned, |v| if v < 0.0 { v * slope } else { v })
        }
        "Add" => pair(owned, inputs.get(1)?, |a, b| a + b, i64::wrapping_add),
        "Sub" => pair(owned, inputs.get(1)?, |a, b| a - b, i64::wrapping_sub),
        "Mul" => pair(owned, inputs.get(1)?, |a, b| a * b, i64::wrapping_mul),
        "Div" => {
            let whole = |a: i64, b| a.checked_div(b).unwrap_or(0);
            pair(owned, inputs.get(1)?, |a, b| a / b, whole)
        }
        "Equal" => {
            let y = inputs.get(1)?;
            // Decimal numbers are not compared.
            x.i()?;
            y.i()?;
            pair(owned, y, |_, _| f32::NAN, |a, b| i64::from(a == b))
        }
        "Where" => choose(x, inputs.get(1)?, inputs.get(2)?),
        "Cast" => match (node.int("to", 1), &x.data) {
            (1, Data::Ints(v)) => {
                Tensor::floats(x.shape.clone(), v.iter().map(|&v| v as f32).collect())
            }
            (7, Data::Floats(v)) => {
                Tensor::ints(x.shape.clone(), v.iter().map(|&v| v as i64).collect())
            }
            (1 | 7, _) => Ok(x.clone()),
            _ => Err(Error::Model("unknown number type")),
        },
        "Shape" => {
            let shape: Vec<_> = x.shape.iter().map(|&d| d as i64).collect();
            Tensor::ints(vec![shape.len()], shape)
        }
        "ConstantOfShape" => {
            let shape = sizes(x.i()?)?;
            let count = shape.iter().product();
            match node.attributes.get("value") {
                Some(Attribute::Tensor(v)) => match &v.data {
                    Data::Ints(v) if v.len() == 1 => Tensor::ints(shape, vec![v[0]; count]),
                    Data::Floats(v) if v.len() == 1 => Tensor::floats(shape, vec![v[0]; count]),
                    _ => Err(Error::Model("unexpected value")),
                },
                _ => Tensor::floats(shape, vec![0.0; count]),
            }
        }
        "Reshape" => reshape(x, inputs.get(1)?.i()?),
        "Flatten" => {
            let axis = node.int("axis", 1).clamp(0, x.shape.len() as i64) as usize;
            let (a, b) = x.shape.split_at(axis);
            x.reshaped(vec![a.iter().product(), b.iter().product()])
        }
        "Unsqueeze" => {
            let axes = inputs.get(1)?.i()?;
            let axes = places(axes, x.shape.len() + axes.len())?;
            let mut old = x.shape.iter().copied();
            let new = (0..x.shape.len() + axes.len()).map(|i| {
                if axes.contains(&i) {
                    Some(1)
                } else {
                    old.next()
                }
            });
            x.reshaped(new.collect::<Option<_>>().ok_or(BAD_SHAPE)?)
        }
        "Squeeze" => {
            let axes = match inputs.optional(1) {
                Some(axes) => places(axes.i()?, x.shape.len())?,
                None => (0..x.shape.len()).filter(|&i| x.shape[i] == 1).collect(),
            };
            let kept = (0..x.shape.len()).filter(|i| !axes.contains(i));
            x.reshaped(kept.map(|i| x.shape[i]).collect())
        }
        "Transpose" => {
            let order = node.ints("perm").ok_or(Error::Model("no order"))?;
            let order = places(order, x.shape.len())?;
            if order.len() != x.shape.len() {
                return Err(MISMATCH);
            }
            let mut steps = vec![1; x.shape.len()];
            for i in (1..steps.len()).rev() {
                steps[i - 1] = steps[i] * x.shape[i];
            }
            let shape: Vec<_> = order.iter().map(|&i| x.shape[i]).collect();
            let steps: Vec<_> = order.iter().map(|&i| steps[i]).collect();
            let data = match &x.data {
                Data::Floats(v) => Data::Floats(walk(v, &shape, &steps).into()),
                Data::Ints(v) => Data::Ints(walk(v, &shape, &steps).into()),
            };
            Tensor::new(shape, data)
        }
        "Expand" => {
            let shape = broadcast_shape(&x.shape, &sizes(inputs.get(1)?.i()?)?)?;
            let data = match &x.data {
                Data::Floats(v) => Data::Floats(broadcast(v, &x.shape, &shape).into_owned().into()),
                Data::Ints(v) => Data::Ints(broadcast(v, &x.shape, &shape).into_owned().into()),
            };
            Tensor::new(shape, data)
        }
        "Gather" => {
            let axis = x.axis(node.int("axis", 0))?;
            let wanted = inputs.get(1)?;
            let indices = places(wanted.i()?, x.shape[axis])?;
            let shape = [&x.shape[..axis], &wanted.shape, &x.shape[axis + 1..]].concat();
            pick(x, axis, &indices)?.reshaped(shape)
        }
        "Slice" => slice(x, inputs),
        "Concat" => concat(node, owned, inputs),
        "Pad" => pad(x, inputs),
        "ReduceMean" | "ReduceProd" => reduce(node, x),
        "LogSoftmax" => {
            if x.axis(node.int("axis", -1))? + 1 != x.shape.len() {
                return Err(Error::Model("unexpected axis"));
            }
            let mut out = x.f()?.to_vec();
            for row in out.chunks_mut(x.shape[x.shape.len() - 1].max(1)) {
                let top = row.iter().copied().fold(f32::MIN, f32::max);
                let sum = row.iter().map(|v| (v - top).exp()).sum::<f32>().ln();
                row.iter_mut().for_each(|v| *v -= top + sum);
            }
            Tensor::floats(x.shape.clone(), out)
        }
        "MatMul" => kernels::multiply(x, inputs.get(1)?),
        "BatchNormalization" => {
            let [scale, shift, mean, variance] = [1, 2, 3, 4].map(|i| inputs.get(i)?.f());
            let epsilon = node.float("epsilon", 1e-5);
            kernels::normalize(owned, scale?, shift?, Some((mean?, variance?)), epsilon)
        }
        "InstanceNormalization" => {
            let epsilon = node.float("epsilon", 1e-5);
            let (scale, shift) = (inputs.get(1)?.f()?, inputs.get(2)?.f()?);
            kernels::normalize(owned, scale, shift, None, epsilon)
        }
        "Conv" => {
            if node.int("group", 1) != 1 {
                return Err(Error::Model("grouped filters are not supported"));
            }
            let bias = inputs.optional(2).map(Tensor::f).transpose()?;
            kernels::convolve(x, inputs.get(1)?, bias, &Window::of(node)?)
        }
        "MaxPool" => kernels::pool(x, &Window::of(node)?, true),
        "AveragePool" => kernels::pool(x, &Window::of(node)?, false),
        "LSTM" => {
            if node.text("direction") != Some("bidirectional") {
                return Err(Error::Model("unexpected direction"));
            }
            kernels::lstm(x, inputs.get(1)?, inputs.get(2)?, inputs.get(3)?)
        }
        _ => Err(Error::Model("unknown calculation")),
    }
}

fn places(indices: &[i64], len: usize) -> Result<Vec<usize>, Error> {
    indices.iter().map(|&i| place(i, len)).collect()
}

fn sizes(ints: &[i64]) -> Result<Vec<usize>, Error> {
    ints.iter()
        .map(|&d| usize::try_from(d).map_err(|_| BAD_SHAPE))
        .collect()
}

fn each(x: Tensor, f: impl Fn(f32) -> f32) -> Result<Tensor, Error> {
    let (shape, mut data) = x.into_floats()?;
    data.iter_mut().for_each(|v| *v = f(*v));
    Tensor::floats(shape, data)
}

fn pair(
    a: Tensor,
    b: &Tensor,
    floats: impl Fn(f32, f32) -> f32,
    ints: impl Fn(i64, i64) -> i64,
) -> Result<Tensor, Error> {
    let shape = broadcast_shape(&a.shape, &b.shape)?;
    if a.shape == shape
        && let (Data::Floats(_), Data::Floats(y)) = (&a.data, &b.data)
    {
        let y = broadcast(y, &b.shape, &shape);
        let (shape, mut x) = a.into_floats()?;
        x.iter_mut()
            .zip(y.iter())
            .for_each(|(x, &y)| *x = floats(*x, y));
        return Tensor::floats(shape, x);
    }
    match (&a.data, &b.data) {
        (Data::Floats(x), Data::Floats(y)) => {
            let x = broadcast(x, &a.shape, &shape);
            let y = broadcast(y, &b.shape, &shape);
            let out = x.iter().zip(y.iter()).map(|(&x, &y)| floats(x, y));
            Tensor::floats(shape, out.collect())
        }
        (Data::Ints(x), Data::Ints(y)) => {
            let x = broadcast(x, &a.shape, &shape);
            let y = broadcast(y, &b.shape, &shape);
            let out = x.iter().zip(y.iter()).map(|(&x, &y)| ints(x, y));
            Tensor::ints(shape, out.collect())
        }
        _ => Err(MIXED),
    }
}

/// Only for whole numbers.
fn choose(which: &Tensor, yes: &Tensor, no: &Tensor) -> Result<Tensor, Error> {
    let shape = broadcast_shape(&broadcast_shape(&which.shape, &yes.shape)?, &no.shape)?;
    let which = broadcast(which.i()?, &which.shape, &shape);
    let yes = broadcast(yes.i()?, &yes.shape, &shape);
    let no = broadcast(no.i()?, &no.shape, &shape);
    let both = yes.iter().zip(no.iter());
    let out = which.iter().zip(both);
    let out = out.map(|(&w, (&yes, &no))| if w != 0 { yes } else { no });
    Tensor::ints(shape.clone(), out.collect())
}

fn reshape(x: &Tensor, wanted: &[i64]) -> Result<Tensor, Error> {
    let mut open = None;
    let mut shape = Vec::new();
    for (i, &d) in wanted.iter().enumerate() {
        shape.push(match d {
            0 => *x.shape.get(i).ok_or(BAD_SHAPE)?,
            -1 => {
                open = Some(i);
                1
            }
            d => usize::try_from(d).map_err(|_| BAD_SHAPE)?,
        });
    }
    if let Some(i) = open {
        shape[i] = x.len() / shape.iter().product::<usize>().max(1);
    }
    x.reshaped(shape)
}

/// Keeps the given places along one axis, in that order.
fn pick(x: &Tensor, axis: usize, indices: &[usize]) -> Result<Tensor, Error> {
    fn copy<T: Copy>(v: &[T], parts: (usize, usize, usize), indices: &[usize]) -> Vec<T> {
        let (before, size, after) = parts;
        let mut out = Vec::with_capacity(before * indices.len() * after);
        for b in 0..before {
            for i in indices {
                out.extend_from_slice(&v[(b * size + i) * after..][..after]);
            }
        }
        out
    }
    let parts = x.around(axis)?;
    let mut shape = x.shape.clone();
    shape[axis] = indices.len();
    match &x.data {
        Data::Floats(v) => Tensor::floats(shape, copy(v, parts, indices)),
        Data::Ints(v) => Tensor::ints(shape, copy(v, parts, indices)),
    }
}

fn slice(x: &Tensor, inputs: &Inputs) -> Result<Tensor, Error> {
    let (starts, ends) = (inputs.get(1)?.i()?, inputs.get(2)?.i()?);
    let axes = inputs.optional(3).map(Tensor::i).transpose()?;
    let steps = inputs.optional(4).map(Tensor::i).transpose()?;
    let at = |list: Option<&[i64]>, n: usize| list.and_then(|l| l.get(n)).copied();
    let mut out = x.clone();
    for (n, (&start, &end)) in starts.iter().zip(ends).enumerate() {
        let axis = x.axis(at(axes, n).unwrap_or(n as i64))?;
        let len = x.shape[axis] as i64;
        let from_end = |v: i64| if v < 0 { v.saturating_add(len) } else { v };
        let (start, end) = (from_end(start), from_end(end));
        let range = match at(steps, n).unwrap_or(1) {
            1 => start.clamp(0, len)..end.clamp(0, len),
            -1 => end.clamp(-1, len - 1) + 1..start.clamp(-1, len - 1) + 1,
            _ => return Err(Error::Model("unexpected step")),
        };
        let mut indices: Vec<_> = range.map(|i| i as usize).collect();
        if at(steps, n) == Some(-1) {
            indices.reverse();
        }
        out = pick(&out, axis, &indices)?;
    }
    Ok(out)
}

fn concat(node: &Node, first: Tensor, inputs: &Inputs) -> Result<Tensor, Error> {
    fn join<T: Copy>(parts: &[(&[T], usize)], before: usize) -> Vec<T> {
        let mut out = Vec::new();
        for b in 0..before {
            for (values, n) in parts {
                out.extend_from_slice(&values[b * n..(b + 1) * n]);
            }
        }
        out
    }
    let axis = first.axis(node.int("axis", 0))?;
    let rest = (1..=inputs.0.len()).map(|i| inputs.get(i));
    let rest = rest.collect::<Result<Vec<_>, _>>()?;
    let mut shape = first.shape.clone();
    for x in &rest {
        let same = x.shape.len() == shape.len()
            && (0..shape.len()).all(|i| i == axis || x.shape[i] == shape[i]);
        if !same {
            return Err(MISMATCH);
        }
        shape[axis] += x.shape[axis];
    }
    let before = shape[..axis].iter().product();
    if before == 1 && matches!(first.data, Data::Floats(_)) {
        let (_, mut out) = first.into_floats()?;
        for x in rest {
            out.extend_from_slice(x.f()?);
        }
        return Tensor::floats(shape, out);
    }
    let (mut floats, mut ints) = (Vec::new(), Vec::new());
    for x in [&first].into_iter().chain(rest) {
        let (_, size, after) = x.around(axis)?;
        match &x.data {
            Data::Floats(v) => floats.push((&v[..], size * after)),
            Data::Ints(v) => ints.push((&v[..], size * after)),
        }
    }
    match (floats.is_empty(), ints.is_empty()) {
        (false, true) => Tensor::floats(shape, join(&floats, before)),
        (true, false) => Tensor::ints(shape, join(&ints, before)),
        _ => Err(MIXED),
    }
}

/// Only along the last axis.
fn pad(x: &Tensor, inputs: &Inputs) -> Result<Tensor, Error> {
    let pads = sizes(inputs.get(1)?.i()?)?;
    let value = match inputs.optional(2) {
        Some(v) => v.f()?.first().copied().unwrap_or(0.0),
        None => 0.0,
    };
    let rank = x.shape.len();
    if rank == 0
        || pads.len() != 2 * rank
        || (0..2 * rank).any(|i| pads[i] != 0 && (i + 1) % rank != 0)
    {
        return Err(Error::Model("unexpected padding"));
    }
    let (left, right) = (pads[rank - 1], pads[2 * rank - 1]);
    if left + right == 0 {
        return Ok(x.clone());
    }
    let mut shape = x.shape.clone();
    shape[rank - 1] += left + right;
    let mut out = Vec::new();
    for row in x.f()?.chunks(x.shape[rank - 1].max(1)) {
        out.extend(std::iter::repeat_n(value, left));
        out.extend(row);
        out.extend(std::iter::repeat_n(value, right));
    }
    Tensor::floats(shape, out)
}

/// The mean along the last axis, or the product of everything.
fn reduce(node: &Node, x: &Tensor) -> Result<Tensor, Error> {
    let keep = node.int("keepdims", 1) != 0;
    if node.op == "ReduceProd" {
        let shape = if keep { vec![1; x.shape.len()] } else { vec![] };
        return match &x.data {
            Data::Ints(v) => Tensor::ints(shape, vec![v.iter().product()]),
            Data::Floats(v) => Tensor::floats(shape, vec![v.iter().product()]),
        };
    }
    let last = x.shape.len().saturating_sub(1);
    match node.ints("axes") {
        Some(&[axis]) if x.axis(axis)? == last => {}
        _ => return Err(Error::Model("unexpected axis")),
    }
    let mut shape = x.shape.clone();
    let width = shape[last].max(1);
    if keep {
        shape[last] = 1;
    } else {
        shape.pop();
    }
    let rows = x.f()?.chunks(width);
    let means = rows.map(|r| r.iter().sum::<f32>() / width as f32);
    Tensor::floats(shape, means.collect())
}
