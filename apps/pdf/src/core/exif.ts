/**
 * Reads the EXIF orientation (1-8) of a JPEG, or 1 when absent/unreadable.
 * Bounded: only the first 128 KB are scanned.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return 1;
  let offset = 2;
  const end = Math.min(view.byteLength, 128 * 1024);
  while (offset + 4 <= end) {
    const marker = view.getUint16(offset);
    const length = view.getUint16(offset + 2);
    if ((marker & 0xff00) !== 0xff00 || length < 2) return 1;
    if (marker === 0xffe1 && offset + 10 <= end) {
      const exif = offset + 4;
      if (view.getUint32(exif) !== 0x45786966) return 1; // "Exif"
      const tiff = exif + 6;
      if (tiff + 8 > end) return 1;
      const little = view.getUint16(tiff) === 0x4949;
      const ifd = tiff + view.getUint32(tiff + 4, little);
      if (ifd + 2 > end) return 1;
      const entries = view.getUint16(ifd, little);
      for (let i = 0; i < entries; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > end) return 1;
        if (view.getUint16(entry, little) === 0x0112) {
          const value = view.getUint16(entry + 8, little);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    if (marker === 0xffda) return 1; // start of scan: no more metadata
    offset += 2 + length;
  }
  return 1;
}
