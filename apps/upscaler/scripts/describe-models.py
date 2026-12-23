"""Describes the Real-ESRGAN models for ncnn, in crates/upscale-engine/models.

Usage: python -I describe-models.py <folder with the three .pth files>

The app keeps the original files. For each, this writes the network (.param) and
where its numbers are in that exact file (.parts), so that the engine never has
to interpret what else is in there. A line of .parts is "first byte, length" and
starts with "w" for weights, which ncnn expects after a marker.
"""
import collections, hashlib, pathlib, pickle, struct, sys, zipfile

MODELS = {
    "fast": ("realesr-general-x4v3.pth", "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292"),
    "photo": ("RealESRGAN_x4plus.pth", "4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1"),
    "drawing": ("RealESRGAN_x4plus_anime_6B.pth", "f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da"),
}
OUT = pathlib.Path(__file__).resolve().parents[3] / "crates/upscale-engine/models"


def tensor(storage, offset, size, stride, *_):
    expected, step = [], 1
    for n in reversed(size):
        expected.insert(0, step)
        step *= n
    if offset or any(n > 1 and a != b for n, a, b in zip(size, stride, expected)):
        raise ValueError("unexpected tensor layout")
    return tuple(size), storage, step * 4


class Reader(pickle.Unpickler):
    """Accepts plain tables of numbers and refuses everything else."""

    def find_class(self, module, name):
        known = {
            ("collections", "OrderedDict"): collections.OrderedDict,
            ("torch._utils", "_rebuild_tensor_v2"): tensor,
            ("torch", "FloatStorage"): "float",
        }
        if (module, name) not in known:
            raise pickle.UnpicklingError(f"refused {module}.{name}")
        return known[module, name]

    def persistent_load(self, pid):
        if pid[1] != "float":
            raise pickle.UnpicklingError("only 32-bit floats")
        return pid[2]


def read(path):
    """The tensors by name, each as (shape, first byte, bytes)."""
    raw = path.read_bytes()
    archive = zipfile.ZipFile(path)
    root = archive.namelist()[0].split("/")[0]
    state = Reader(archive.open(f"{root}/data.pkl")).load()
    state = state.get("params_ema") or state["params"]
    result = {}
    for name, (shape, storage, length) in state.items():
        info = archive.getinfo(f"{root}/data/{storage}")
        if info.compress_type or info.file_size != length:
            raise ValueError("unexpected storage")
        at = info.header_offset
        name_length, extra = struct.unpack("<HH", raw[at + 26 : at + 30])
        at += 30 + name_length + extra
        if raw[at : at + length] != archive.read(info):
            raise ValueError("wrong position")
        result[name] = shape, at, length
    return result


class Network:
    """Blobs that several layers read are split automatically."""

    def __init__(self, tensors):
        self.tensors, self.unused = tensors, set(tensors)
        self.layers, self.parts, self.uses = [], [], collections.Counter()

    def layer(self, kind, inputs, options="", out=None):
        out = out or f"b{len(self.layers)}"
        self.uses.update(inputs)
        self.layers.append((kind, inputs, out, options))
        return out

    def numbers(self, name, mark):
        shape, at, length = self.tensors[name]
        self.unused.remove(name)
        self.parts.append(f"{mark} {at} {length}")
        return shape, length // 4

    def conv(self, blob, name, options=""):
        shape, count = self.numbers(f"{name}.weight", "w")
        assert shape[2:] == (3, 3)
        self.numbers(f"{name}.bias", "b")
        return self.layer("Convolution", [blob], f"0={shape[0]} 1=3 4=1 5=1 6={count}{options}")

    def text(self):
        lines, copies = [], {}
        for i, (kind, inputs, out, options) in enumerate(self.layers):
            names = [copies[blob].pop(0) if blob in copies else blob for blob in inputs]
            lines.append(f"{kind} l{i} {len(names)} 1 {' '.join([*names, out])} {options}".rstrip())
            if self.uses[out] > 1:
                copies[out] = [f"{out}_{n}" for n in range(self.uses[out])]
                lines.append(f"Split s{i} 1 {len(copies[out])} {out} {' '.join(copies[out])}")
        blobs = sum(int(line.split()[3]) for line in lines)
        return f"7767517\n{len(lines)} {blobs}\n" + "\n".join(lines) + "\n"


def compact(net):
    """SRVGGNetCompact: a chain of layers added to the plainly enlarged image."""
    first = net.layer("Input", [], out="data").strip()
    blob = first
    for i in range(max(int(name.split(".")[1]) for name in net.tensors) + 1):
        if len(net.tensors[f"body.{i}.weight"][0]) == 4:
            blob = net.conv(blob, f"body.{i}")
        else:
            shape, _ = net.numbers(f"body.{i}.weight", "b")
            blob = net.layer("PReLU", [blob], f"0={shape[0]}")
    detail = net.layer("PixelShuffle", [blob], "0=4")
    large = net.layer("Interp", [first], "0=1 1=4.0 2=4.0")
    net.layer("BinaryOp", [detail, large], "0=0", out="output")


def rrdb(net):
    """RRDBNet: blocks of densely connected layers, then enlarged twice."""
    leaky = " 9=2 -23310=1,0.2"
    part = "0=1 -23301=2,0.2,1.0"  # a fifth of the first plus the second
    first = blob = net.conv(net.layer("Input", [], out="data"), "conv_first")
    for i in range(max(int(n.split(".")[1]) for n in net.tensors if n.startswith("body.")) + 1):
        block = blob
        for j in (1, 2, 3):
            seen = [blob]
            for k in (1, 2, 3, 4, 5):
                joined = net.layer("Concat", list(seen)) if k > 1 else blob
                seen.append(net.conv(joined, f"body.{i}.rdb{j}.conv{k}", leaky if k < 5 else ""))
            blob = net.layer("Eltwise", [seen[-1], blob], part)
        blob = net.layer("Eltwise", [blob, block], part)
    blob = net.layer("BinaryOp", [first, net.conv(blob, "conv_body")], "0=0")
    for name in ("conv_up1", "conv_up2"):
        blob = net.conv(net.layer("Interp", [blob], "0=1 1=2.0 2=2.0"), name, leaky)
    net.conv(net.conv(blob, "conv_hr", leaky), "conv_last")
    kind, inputs, _, options = net.layers[-1]
    net.layers[-1] = kind, inputs, "output", options


for name, (file, sha256) in MODELS.items():
    path = pathlib.Path(sys.argv[1], file)
    if hashlib.sha256(path.read_bytes()).hexdigest() != sha256:
        raise SystemExit(f"{path} is not the expected file")
    net = Network(read(path))
    (compact if name == "fast" else rrdb)(net)
    if net.unused:
        raise SystemExit(f"unused numbers: {net.unused}")
    (OUT / f"{name}.param").write_text(net.text(), newline="\n")
    (OUT / f"{name}.parts").write_text("\n".join(net.parts) + "\n", newline="\n")
    print(name, len(net.layers), "layers,", len(net.parts), "parts")
