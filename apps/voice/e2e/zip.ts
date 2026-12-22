import { deflateRawSync } from "node:zlib";

/** A ZIP archive. Every second file is compressed. */
export function zip(files: Record<string, string>) {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  Object.entries(files).forEach(([name, text], i) => {
    const data = i % 2 ? deflateRawSync(text) : Buffer.from(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(i % 2 ? 8 : 0, 4);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(text.length, 18);
    common.writeUInt16LE(Buffer.byteLength(name), 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), common]);
    const central = Buffer.alloc(46);
    central.write("PK\x01\x02");
    common.copy(central, 6);
    central.writeUInt32LE(at, 42);
    list.push(central, Buffer.from(name));
    parts.push(local, Buffer.from(name), data);
    at += local.length + Buffer.byteLength(name) + data.length;
  });
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06");
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}
