import { describe, expect, it } from "vitest";
import { cellColors, contrast } from "./color";

describe("heatmap cell colors", () => {
  it.each([1, 5, 12, 40])("every count on a scale up to %i meets WCAG AA text contrast (4.5:1)", (max) => {
    for (let value = 1; value <= max; value++) {
      const { background, color } = cellColors(value, max);
      expect(contrast(background, color), `${value}/${max} on ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
