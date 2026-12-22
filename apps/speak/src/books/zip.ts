/** Reads single files out of a ZIP archive, which is what an EPUB is. */

/** More than any chapter needs; stops files made to fill the memory. */
const MAX_UNPACKED = 20_000_000;

interface Entry {
  at: number;
  size: number;
  method: number;
}

export class Zip {
  private entries = new Map<string, Entry>();
  private view: DataView;

  /** Throws if this is not a ZIP archive. */
  constructor(private bytes: Uint8Array<ArrayBuffer>) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    this.view = view;
    let end = bytes.length - 22;
    const first = Math.max(0, end - 0xffff); // a comment can follow
    while (end >= first && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < first) throw new Error("Not a ZIP archive");
    const count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new Error("Damaged");
      const name = view.getUint16(at + 28, true);
      const rest =
        view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      const bytesOfName = bytes.subarray(at + 46, at + 46 + name);
      this.entries.set(new TextDecoder().decode(bytesOfName), {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        at: view.getUint32(at + 42, true),
      });
      at += 46 + name + rest;
    }
  }

  async text(name: string): Promise<string | undefined> {
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    const { at, size, method } = entry;
    const start =
      at +
      30 +
      this.view.getUint16(at + 26, true) +
      this.view.getUint16(at + 28, true);
    const packed = this.bytes.subarray(start, start + size);
    if (method === 0) return decode(packed);
    if (method !== 8) throw new Error("Unknown compression");
    const stream = new Blob([packed])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let length = 0;
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_UNPACKED) {
        void reader.cancel();
        throw new Error("Too large");
      }
      chunks.push(value);
    }
    return decode(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  }
}

function decode(bytes: Uint8Array): string {
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || bytes[1] === 0;
  return new TextDecoder(wide ? "utf-16le" : "utf-8").decode(bytes);
}
