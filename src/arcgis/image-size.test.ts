import { describe, expect, it } from 'vitest';
import { imageSize } from './image-size.ts';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

describe('imageSize', () => {
  it('reads PNG, GIF and JPEG images', () => {
    const png = bytes(
      0x89,
      0x50,
      0x4e,
      0x47,
      13,
      10,
      26,
      10,
      0,
      0,
      0,
      13,
      73,
      72,
      68,
      82,
      0,
      0,
      1,
      44,
      0,
      0,
      0,
      100,
    );
    const gif = bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 44, 1, 100, 0);
    const jpeg = bytes(
      0xff,
      0xd8,
      0xff,
      0xe0,
      0,
      4,
      0,
      0,
      0xff,
      0xc4,
      0,
      3,
      0,
      0xff,
      0xc0,
      0,
      17,
      8,
      0,
      100,
      1,
      44,
      3,
    );
    for (const image of [png, gif, jpeg]) expect(imageSize(image)).toEqual({ width: 300, height: 100 });
  });

  it('gives nothing for other files and for images cut short', () => {
    expect(imageSize(new TextEncoder().encode('<svg></svg>'))).toBeUndefined();
    expect(imageSize(bytes(0x89, 0x50, 0x4e, 0x47))).toBeUndefined();
    expect(imageSize(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 200, 0, 0, 0, 0, 0, 0))).toBeUndefined();
    expect(imageSize(bytes())).toBeUndefined();
  });
});
