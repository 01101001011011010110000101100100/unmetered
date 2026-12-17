//! Reads the parts of an ONNX file that the two models use. ONNX is a
//! Protocol Buffers message; its field numbers are fixed by the format.

use crate::{
    Error,
    tensor::{Data, Tensor},
};
use std::collections::HashMap;

#[derive(Default)]
pub struct Graph {
    pub nodes: Vec<Node>,
    pub constants: HashMap<String, Tensor>,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
}

#[derive(Default)]
pub struct Node {
    pub op: String,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    pub attributes: HashMap<String, Attribute>,
}

pub enum Attribute {
    Int(i64),
    Float(f32),
    Text(String),
    Ints(Vec<i64>),
    Tensor(Tensor),
    Graph(Graph),
}

impl Node {
    pub fn int(&self, name: &str, default: i64) -> i64 {
        match self.attributes.get(name) {
            Some(Attribute::Int(v)) => *v,
            _ => default,
        }
    }

    pub fn float(&self, name: &str, default: f32) -> f32 {
        match self.attributes.get(name) {
            Some(Attribute::Float(v)) => *v,
            _ => default,
        }
    }

    pub fn ints(&self, name: &str) -> Option<&[i64]> {
        match self.attributes.get(name) {
            Some(Attribute::Ints(v)) => Some(v),
            _ => None,
        }
    }

    pub fn text(&self, name: &str) -> Option<&str> {
        match self.attributes.get(name) {
            Some(Attribute::Text(v)) => Some(v),
            _ => None,
        }
    }
}

pub fn parse(file: &[u8]) -> Result<Graph, Error> {
    for (field, value) in fields(file)? {
        if let (7, Value::Bytes(bytes)) = (field, value) {
            return graph(bytes, 0);
        }
    }
    Err(Error::Model("no graph"))
}

fn graph(bytes: &[u8], depth: usize) -> Result<Graph, Error> {
    if depth > 4 {
        return Err(Error::Model("graphs are nested too deeply"));
    }
    let mut graph = Graph::default();
    for (field, value) in fields(bytes)? {
        let Value::Bytes(bytes) = value else { continue };
        match field {
            1 => graph.nodes.push(node(bytes, depth)?),
            5 => {
                let (name, tensor) = tensor(bytes)?;
                graph.constants.insert(name, tensor);
            }
            11 => graph.inputs.push(first_text(bytes)?),
            12 => graph.outputs.push(first_text(bytes)?),
            _ => {}
        }
    }
    let constants = &graph.constants;
    graph.inputs.retain(|name| !constants.contains_key(name));
    Ok(graph)
}

fn node(bytes: &[u8], depth: usize) -> Result<Node, Error> {
    let mut node = Node::default();
    for (field, value) in fields(bytes)? {
        let Value::Bytes(bytes) = value else { continue };
        match field {
            1 => node.inputs.push(text(bytes)?),
            2 => node.outputs.push(text(bytes)?),
            4 => node.op = text(bytes)?,
            5 => {
                if let Some((name, attribute)) = attribute(bytes, depth)? {
                    node.attributes.insert(name, attribute);
                }
            }
            _ => {}
        }
    }
    Ok(node)
}

fn attribute(bytes: &[u8], depth: usize) -> Result<Option<(String, Attribute)>, Error> {
    let mut name = String::new();
    let mut ints = Vec::new();
    let mut single = None;
    let mut kind = 0;
    for (field, value) in fields(bytes)? {
        match (field, value) {
            (1, Value::Bytes(b)) => name = text(b)?,
            (2, Value::Fixed32(v)) => single = Some(Attribute::Float(f32::from_bits(v))),
            (3, Value::Varint(v)) => single = Some(Attribute::Int(v as i64)),
            (4, Value::Bytes(b)) => single = Some(Attribute::Text(text(b)?)),
            (5, Value::Bytes(b)) => single = Some(Attribute::Tensor(tensor(b)?.1)),
            (6, Value::Bytes(b)) => single = Some(Attribute::Graph(graph(b, depth + 1)?)),
            (8, value) => integers(value, &mut ints)?,
            (20, Value::Varint(v)) => kind = v,
            _ => {}
        }
    }
    let attribute = match kind {
        7 => Some(Attribute::Ints(ints)),
        // Zero is not always written.
        1 if single.is_none() => Some(Attribute::Float(0.0)),
        2 if single.is_none() => Some(Attribute::Int(0)),
        _ => single,
    };
    Ok(attribute.map(|a| (name, a)))
}

fn tensor(bytes: &[u8]) -> Result<(String, Tensor), Error> {
    let mut shape = Vec::new();
    let mut kind = 0;
    let mut name = String::new();
    let (mut floats, mut ints) = (Vec::new(), Vec::new());
    let mut raw: &[u8] = &[];
    for (field, value) in fields(bytes)? {
        match (field, value) {
            (1, value) => integers(value, &mut shape)?,
            (2, Value::Varint(v)) => kind = v,
            (4, Value::Bytes(b)) => {
                floats.extend(b.as_chunks().0.iter().map(|c| f32::from_le_bytes(*c)));
            }
            (4, Value::Fixed32(v)) => floats.push(f32::from_bits(v)),
            (7, value) => integers(value, &mut ints)?,
            (8, Value::Bytes(b)) => name = text(b)?,
            (9, Value::Bytes(b)) => raw = b,
            _ => {}
        }
    }
    let data = match kind {
        1 => {
            floats.extend(raw.as_chunks().0.iter().map(|c| f32::from_le_bytes(*c)));
            Data::Floats(floats.into())
        }
        7 => {
            ints.extend(raw.as_chunks().0.iter().map(|c| i64::from_le_bytes(*c)));
            Data::Ints(ints.into())
        }
        _ => return Err(Error::Model("unknown number type")),
    };
    let shape = shape
        .into_iter()
        .map(|d| usize::try_from(d).map_err(|_| Error::Model("bad shape")))
        .collect::<Result<_, _>>()?;
    Ok((name, Tensor::new(shape, data)?))
}

fn first_text(bytes: &[u8]) -> Result<String, Error> {
    for (field, value) in fields(bytes)? {
        if let (1, Value::Bytes(b)) = (field, value) {
            return text(b);
        }
    }
    Err(Error::Model("a value has no name"))
}

fn text(bytes: &[u8]) -> Result<String, Error> {
    String::from_utf8(bytes.to_vec()).map_err(|_| Error::Model("bad text"))
}

enum Value<'a> {
    Varint(u64),
    Fixed32(u32),
    Bytes(&'a [u8]),
}

/// One number, or many in a row.
fn integers(value: Value, out: &mut Vec<i64>) -> Result<(), Error> {
    match value {
        Value::Varint(v) => out.push(v as i64),
        Value::Bytes(mut b) => {
            while !b.is_empty() {
                out.push(varint(&mut b)? as i64);
            }
        }
        Value::Fixed32(_) => return Err(CUT),
    }
    Ok(())
}

const CUT: Error = Error::Model("damaged file");

fn fields(mut bytes: &[u8]) -> Result<Vec<(u64, Value<'_>)>, Error> {
    let mut fields = Vec::new();
    while !bytes.is_empty() {
        let key = varint(&mut bytes)?;
        let value = match key & 7 {
            0 => Value::Varint(varint(&mut bytes)?),
            1 => {
                take(&mut bytes, 8)?;
                continue; // no such number is used
            }
            2 => {
                let length = varint(&mut bytes)?;
                Value::Bytes(take(&mut bytes, usize::try_from(length).map_err(|_| CUT)?)?)
            }
            5 => {
                let four = take(&mut bytes, 4)?.try_into().map_err(|_| CUT)?;
                Value::Fixed32(u32::from_le_bytes(four))
            }
            _ => return Err(CUT),
        };
        fields.push((key >> 3, value));
    }
    Ok(fields)
}

fn take<'a>(bytes: &mut &'a [u8], count: usize) -> Result<&'a [u8], Error> {
    let (head, rest) = bytes.split_at_checked(count).ok_or(CUT)?;
    *bytes = rest;
    Ok(head)
}

fn varint(bytes: &mut &[u8]) -> Result<u64, Error> {
    let mut value = 0;
    for shift in (0..64).step_by(7) {
        let byte = take(bytes, 1)?[0];
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(CUT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn damaged_files_are_refused_without_a_crash() {
        for bytes in [
            &b""[..],
            b"\x3a\xff\xff\xff\xff\xff\xff\xff\xff\x7f",
            b"\x3a\x05\x0a",
            b"not a model at all",
            &[0xff; 64],
        ] {
            assert!(parse(bytes).is_err());
        }
    }
}
