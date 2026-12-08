import { readFileSync } from "node:fs";

import { CATEGORY_COLORS } from "@gousset/core/category-looks";
import { describe, expect, it } from "vite-plus/test";

import {
  DISTANCE_MINIMUM,
  EDGE_MINIMUM,
  MARK_MINIMUM,
  contrastRatio,
  hexToLinearRgb,
  measureDistances,
  measureEdgePairs,
  measureMarkPairs,
  measurePalette,
  measureTextPairs,
  oklabDistance,
  over,
  readDeclarations,
  resolveColor,
  toLinearRgb,
  toOklch,
} from "./contrast";
import { THEME_COLORS } from "./theme-color";

const css = readFileSync(new URL("../styles/globals.css", import.meta.url), "utf8");

describe("contrast", () => {
  it("measures black on white at 21:1", () => {
    expect(contrastRatio(hexToLinearRgb("#000000"), hexToLinearRgb("#ffffff"))).toBeCloseTo(21, 5);
  });

  it("measures the brand violet on white as WCAG does", () => {
    // #6a44c8 on white is 6.41:1 by the WCAG formula.
    expect(contrastRatio(hexToLinearRgb("#6a44c8"), hexToLinearRgb("#ffffff"))).toBeCloseTo(
      6.41,
      2,
    );
  });

  it("blends a colour over a surface as the browser does, in encoded sRGB", () => {
    // Black at half over white is #808080, not #bcbcbc, the mean of linear light.
    const half = over(hexToLinearRgb("#000000"), hexToLinearRgb("#ffffff"), 0.5);

    expect(half.r).toBeCloseTo(hexToLinearRgb("#808080").r, 2);
  });

  it("converts white and the brand violet to OKLCH and back", () => {
    const white = toLinearRgb({ l: 1, c: 0, h: 0 });

    expect(white.r).toBeCloseTo(1, 3);
    expect(white.g).toBeCloseTo(1, 3);
    expect(white.b).toBeCloseTo(1, 3);

    const violet = hexToLinearRgb("#6a44c8");
    const back = toLinearRgb(toOklch(violet));

    expect(back.r).toBeCloseTo(violet.r, 6);
    expect(back.g).toBeCloseTo(violet.g, 6);
    expect(back.b).toBeCloseTo(violet.b, 6);
    expect(toOklch(violet).h).toBeGreaterThan(280);
    expect(toOklch(violet).h).toBeLessThan(300);
  });

  it("measures the OKLab distance between two colours", () => {
    expect(oklabDistance({ l: 0.5, c: 0.1, h: 0 }, { l: 0.5, c: 0.1, h: 180 })).toBeCloseTo(0.2, 6);
    expect(oklabDistance({ l: 0.4, c: 0, h: 0 }, { l: 0.7, c: 0, h: 90 })).toBeCloseTo(0.3, 6);
  });
});

describe("the theme", () => {
  it.each(measureTextPairs(css))("sets $text on $surface at 4.5:1 or more", (pair) => {
    expect(pair.light).toBeGreaterThanOrEqual(4.5);
    expect(pair.dark).toBeGreaterThanOrEqual(4.5);
  });

  it.each(measureMarkPairs(css))("draws the mark $text on $surface at 3:1 or more", (pair) => {
    expect(pair.light).toBeGreaterThanOrEqual(MARK_MINIMUM);
    expect(pair.dark).toBeGreaterThanOrEqual(MARK_MINIMUM);
  });

  it.each(measureDistances(css))("keeps $text and $surface 0.1 or more apart in OKLab", (pair) => {
    expect(pair.light).toBeGreaterThanOrEqual(DISTANCE_MINIMUM);
    expect(pair.dark).toBeGreaterThanOrEqual(DISTANCE_MINIMUM);
  });

  it.each(measureEdgePairs(css))(
    "draws the edge of a floating surface ($text) on $surface at 1.7:1 or more",
    (pair) => {
      expect(pair.light).toBeGreaterThanOrEqual(EDGE_MINIMUM);
      expect(pair.dark).toBeGreaterThanOrEqual(EDGE_MINIMUM);
    },
  );

  it.each(measurePalette(css, CATEGORY_COLORS))(
    "draws the palette's $color on $on at 4.5:1 or more",
    (swatch) => {
      expect(swatch.light).toBeGreaterThanOrEqual(4.5);
      expect(swatch.dark).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("declares one palette colour per key of the categories' palette, and no other", () => {
    const declared = [...readDeclarations(css).keys()].flatMap((name) =>
      name.startsWith("--palette-") ? [name.slice("--palette-".length)] : [],
    );

    expect(declared).toEqual([...CATEGORY_COLORS]);
  });

  it("gives floating surfaces their own edge and shadow, not the blocks' border", () => {
    const declarations = readDeclarations(css);

    expect(declarations.get("--popover-border")).not.toBe(declarations.get("--border"));
    expect(declarations.get("--popover-shadow")).toContain("light-dark(");
  });

  it("says done quietly, in the muted grey: no hue to be read as money in", () => {
    expect(readDeclarations(css).get("--success")).toBe("var(--muted-foreground)");
  });

  it("draws a warning as an amber fill under the ink, never as text", () => {
    const declarations = readDeclarations(css);

    expect(declarations.get("--warning-foreground")).toBeDefined();
    expect(css).toContain("--color-warning-foreground: var(--warning-foreground);");

    for (const scheme of ["light", "dark"] as const) {
      const warning = resolveColor(declarations, "--warning", scheme);

      // Amber, light enough to be a fill in both schemes: never the brown of amber text.
      expect(warning.l).toBeGreaterThan(0.8);
      expect(warning.h).toBeGreaterThan(70);
      expect(warning.h).toBeLessThan(100);
    }
  });

  it("draws a chart's series in the ink, not in a money role", () => {
    const declarations = readDeclarations(css);

    expect(declarations.get("--chart-1")).toBe("var(--foreground)");
    expect(declarations.get("--chart-2")).toBe("var(--muted-foreground)");
  });

  it.each(["light", "dark"] as const)("keeps every grey cool, no warm hue, in %s", (scheme) => {
    const declarations = readDeclarations(css);

    for (const grey of [
      "--background",
      "--foreground",
      "--card",
      "--popover",
      "--muted",
      "--muted-foreground",
      "--soft-foreground",
      "--border",
      "--input",
      "--popover-border",
      "--money-left",
      "--money-restricted",
      "--palette-grey",
    ]) {
      const color = resolveColor(declarations, grey, scheme);

      // White has no hue; any other grey takes the violet's, at a trace of chroma.
      expect(color.c === 0 || (color.h >= 270 && color.h <= 300)).toBe(true);
    }
  });

  it("uses the brand violet as the accent and the focus ring", () => {
    const declarations = readDeclarations(css);

    expect(declarations.get("--primary")).toBe("light-dark(var(--brand-light), var(--brand-dark))");
    expect(declarations.get("--ring")).toBe("var(--primary)");
  });

  it.each(["light", "dark"] as const)(
    "gives the browser's bars the page's background in %s (theme-color)",
    (scheme) => {
      const background = toLinearRgb(resolveColor(readDeclarations(css), "--background", scheme));

      // The hex is the token rounded to 8 bits a channel: no step the eye sees between the two.
      expect(contrastRatio(hexToLinearRgb(THEME_COLORS[scheme]), background)).toBeLessThan(1.01);
    },
  );
});
