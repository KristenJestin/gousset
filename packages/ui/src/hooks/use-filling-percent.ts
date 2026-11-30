import { animate, useMotionValue, useTransform } from "motion/react";
import type { MotionValue } from "motion/react";
import { useEffect } from "react";

import { transition } from "../lib/motion";

/**
 * A percentage that fills from zero once its element appears, then moves to each new value
 * (200 ms, ease-out), as `"37.5%"`, for an SVG attribute (a bar's `width`), as
 * `useAnimatedPercent` gives it: Motion writes it at each frame without React rendering, and
 * nothing reflows. Motion skips the move under reduced motion (`ThemeProvider`): the bar is drawn
 * at its value at once.
 */
export function useFillingPercent(target: number): MotionValue<string> {
  const value = useMotionValue(0);

  useEffect(() => {
    const controls = animate(value, target, transition.base);

    return () => controls.stop();
  }, [value, target]);

  return useTransform(value, (current) => `${String(current)}%`);
}
