export interface ImageSize {
  width: number;
  height: number;
}

/** Size of a PNG, GIF or JPEG image, read from its first bytes. */
export function imageSize(data: Uint8Array): ImageSize | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const starts = (...bytes: number[]): boolean => bytes.every((byte, index) => data[index] === byte);
  let size: ImageSize | undefined;
  if (starts(0x89, 0x50, 0x4e, 0x47) && data.length >= 24)
    size = { width: view.getUint32(16), height: view.getUint32(20) };
  else if (starts(0x47, 0x49, 0x46) && data.length >= 10)
    size = { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  else if (starts(0xff, 0xd8)) size = jpegSize(view);
  return size && size.width > 0 && size.height > 0 ? size : undefined;
}

function jpegSize(view: DataView): ImageSize | undefined {
  for (let at = 2; at + 9 <= view.byteLength; at += 2 + view.getUint16(at + 2)) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    // C4, C8 and CC share the range of the frames, but hold tables.
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
  }
  return undefined;
}
