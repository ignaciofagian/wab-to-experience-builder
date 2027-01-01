import { hexOf } from './themes.ts';

/** Relative luminance of a `#rrggbb` color. */
function luminance(color: string): number | undefined {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hexOf(color) ?? '');
  if (!match) return undefined;
  const [red = 0, green = 0, blue = 0] = match.slice(1).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Black or white, whichever reads better on a `#rrggbb` color. */
export function readableOn(color: string): string {
  return (luminance(color) ?? 0) > 0.4 ? '#000000' : '#ffffff';
}

/** Whether text of one color would disappear on a background of the other. */
export function blends(color: string, background: string): boolean {
  const [one, other] = [luminance(color), luminance(background)];
  if (one === undefined || other === undefined) return false;
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05) < 1.6;
}

/** Mixes two `#rrggbb` colors; `amount` is the share of the second one. */
export function mix(color: string, other: string, amount: number): string {
  const parts = (value: string): number[] => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const target = parts(other);
  const mixed = parts(color).map((part, index) => part * (1 - amount) + (target[index] ?? 0) * amount);
  return `#${mixed.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
}

export function withOpacity(color: string, opacity: number): string {
  if (opacity >= 1 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const alpha = Math.round(Math.max(0, opacity) * 255);
  return `${color}${alpha.toString(16).padStart(2, '0')}`;
}
