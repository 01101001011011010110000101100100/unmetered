/**
 * Minimal ZIP writer (no ZIP64, no encryption) using the browser's native
 * CompressionStream for DEFLATE. Falls back to STORED entries when
 * CompressionStream is unavailable.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array, previous = 0): number {
  let crc = previous ^ 0xffffffff;
  for (let i = 0; i < data.length; i++)
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipSource {
  name: string;
  /** Text chunks; encoded as UTF-8 while streaming. */
  chunks: Iterable<string> | AsyncIterable<string>;
}

interface Entry {
  name: Uint8Array;
  crc: number;
  size: number;
  compressedSize: number;
  method: number;
  offset: number;
}

const MAX_32 = 0xffffffff;

async function compressEntry(
  source: ZipSource,
  signal?: AbortSignal,
): Promise<{
  data: Uint8Array[];
  crc: number;
  size: number;
  compressedSize: number;
  method: number;
}> {
  const encoder = new TextEncoder();
  let crc = 0;
  let size = 0;
  const canDeflate = typeof CompressionStream === "function";
  if (!canDeflate) {
    const data: Uint8Array[] = [];
    for await (const chunk of source.chunks) {
      signal?.throwIfAborted();
      const bytes = encoder.encode(chunk);
      crc = crc32(bytes, crc);
      size += bytes.length;
      data.push(bytes);
    }
    return { data, crc, size, compressedSize: size, method: 0 };
  }
  const stream = new CompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const data: Uint8Array[] = [];
  let compressedSize = 0;
  const drain = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      data.push(value);
      compressedSize += value.length;
    }
  })();
  try {
    for await (const chunk of source.chunks) {
      signal?.throwIfAborted();
      const bytes = encoder.encode(chunk);
      crc = crc32(bytes, crc);
      size += bytes.length;
      await writer.write(bytes);
    }
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => undefined);
    await drain.catch(() => undefined);
    throw error;
  }
  await drain;
  return { data, crc, size, compressedSize, method: 8 };
}

/** DOS date/time for the archive timestamp. */
function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

export async function createZip(
  sources: ZipSource[],
  options: { signal?: AbortSignal; date?: Date } = {},
): Promise<Blob> {
  const encoder = new TextEncoder();
  const { time, day } = dosDateTime(options.date ?? new Date());
  const parts: BlobPart[] = [];
  const entries: Entry[] = [];
  let offset = 0;
  for (const source of sources) {
    const name = encoder.encode(source.name);
    const result = await compressEntry(source, options.signal);
    if (
      result.size > MAX_32 ||
      result.compressedSize > MAX_32 ||
      offset > MAX_32
    )
      throw new Error("The workbook is larger than 4 GB and cannot be saved.");
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true);
    header.setUint16(8, result.method, true);
    header.setUint16(10, time, true);
    header.setUint16(12, day, true);
    header.setUint32(14, result.crc, true);
    header.setUint32(18, result.compressedSize, true);
    header.setUint32(22, result.size, true);
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true);
    parts.push(header.buffer, name, ...(result.data as BlobPart[]));
    entries.push({
      name,
      crc: result.crc,
      size: result.size,
      compressedSize: result.compressedSize,
      method: result.method,
      offset,
    });
    offset += 30 + name.length + result.compressedSize;
  }
  const directoryStart = offset;
  for (const entry of entries) {
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, 0x0800, true);
    header.setUint16(10, entry.method, true);
    header.setUint16(12, time, true);
    header.setUint16(14, day, true);
    header.setUint32(16, entry.crc, true);
    header.setUint32(20, entry.compressedSize, true);
    header.setUint32(24, entry.size, true);
    header.setUint16(28, entry.name.length, true);
    header.setUint32(42, entry.offset, true);
    parts.push(header.buffer, entry.name as BlobPart);
    offset += 46 + entry.name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, offset - directoryStart, true);
  end.setUint32(16, directoryStart, true);
  parts.push(end.buffer);
  return new Blob(parts, { type: "application/zip" });
}
