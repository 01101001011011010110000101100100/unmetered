"""Turns realesr-general-x4v3.pth into ncnn files, without PyTorch.

Usage: python -I convert.py <model.pth> <output name without ending>
Only plain tensors are read; anything else in the file is refused.
"""
import collections, pickle, struct, sys, zipfile

source, target = sys.argv[1:3]
archive = zipfile.ZipFile(source)
root = archive.namelist()[0].split("/")[0]

def tensor(storage, offset, size, stride, *_):
    count = 1
    for n in size:
        count *= n
    expected, step = [], 1
    for n in reversed(size):
        expected.insert(0, step)
        step *= n
    if offset or any(n > 1 and a != b for n, a, b in zip(size, stride, expected)):
        raise ValueError("unexpected tensor layout")
    data = archive.read(f"{root}/data/{storage}")
    if len(data) != count * 4:
        raise ValueError("unexpected tensor size")
    return tuple(size), data

class Reader(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ("collections", "OrderedDict"):
            return collections.OrderedDict
        if (module, name) == ("torch._utils", "_rebuild_tensor_v2"):
            return tensor
        if (module, name) == ("torch", "FloatStorage"):
            return "float"
        raise pickle.UnpicklingError(f"refused {module}.{name}")

    def persistent_load(self, pid):
        if pid[1] != "float":
            raise pickle.UnpicklingError("only 32-bit floats")
        return pid[2]

state = Reader(archive.open(f"{root}/data.pkl")).load()
state = state.get("params", state)
weights = []
lines = ["Input data 0 1 data", "Split split 1 2 data body skip"]
blob = "body"
layers = max(int(k.split(".")[1]) for k in state) + 1
for i in range(layers):
    shape, data = state[f"body.{i}.weight"]
    out = f"b{i}"
    if len(shape) == 4:
        assert shape[2:] == (3, 3)
        lines.append(f"Convolution conv{i} 1 1 {blob} {out} 0={shape[0]} 1=3 4=1 5=1 6={len(data) // 4}")
        weights += [struct.pack("<I", 0), data, state[f"body.{i}.bias"][1]]
    else:
        lines.append(f"PReLU act{i} 1 1 {blob} {out} 0={shape[0]}")
        weights.append(data)
    blob = out
lines += [
    f"PixelShuffle shuffle 1 1 {blob} detail 0=4",
    "Interp enlarge 1 1 skip large 0=1 1=4.0 2=4.0",
    "BinaryOp add 2 1 detail large output 0=0",
]
blobs = sum(int(line.split()[3]) for line in lines)
open(target + ".param", "w", newline="\n").write(f"7767517\n{len(lines)} {blobs}\n" + "\n".join(lines) + "\n")
open(target + ".bin", "wb").write(b"".join(weights))
print(len(lines), "layers,", len(b"".join(weights)), "bytes")
