import { interpolateBlues } from "d3-scale-chromatic";

// Near-black: mid-scale blues are too light for white text and too dark for
// the page's navy ink to reach 4.5:1, but black reaches it everywhere white doesn't.
const DARK_TEXT = "#000814";
const LIGHT_TEXT = "#ffffff";

// WCAG relative luminance of an "rgb(r, g, b)" or "#rrggbb" color.
function luminance(color: string): number {
  const channels = color.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : (color.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const [r, g, b] = channels.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Fill and text color for a heatmap count, picking whichever text color reads better on that fill. */
export function cellColors(value: number, max: number): { background: string; color: string } {
  // Start a little above white so a count of 1 is still visibly shaded.
  const background = interpolateBlues(0.08 + (value / Math.max(max, 1)) * 0.85);
  const color = contrast(background, DARK_TEXT) >= contrast(background, LIGHT_TEXT) ? DARK_TEXT : LIGHT_TEXT;
  return { background, color };
}
