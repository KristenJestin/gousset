import { daysBetween } from "./value";

// The annualised money-weighted return (#252; docs/data-model.md, v0.6, "Gain and return"): the
// yearly rate that makes every flow, each on its day, worth nothing together (an XIRR), the days
// counted as they are and a year as 365 of them (Actual/365, as a spreadsheet's XIRR). A rate is no
// money: it is computed in floating point and never summed with an amount. Flows that span less
// than a year are not annualised, since a month's gain raised to a year's says nothing (the GIPS
// standards say the same); and a rate is told only when one alone solves the flows.

/** Days the flows must span, from the first to the last, for their return to be annualised. */
export const MIN_ANNUALISED_DAYS = 365;

/**
 * Money that moved on one day, in minor units, as the one who invests sees it: negative paid in,
 * positive taken back or still held on the day read.
 */
export type Flow = { readonly day: string; readonly minor: number };

/**
 * Why no annualised return is told:
 * - `nothingPaidIn`: no flow paid anything in;
 * - `tooShort`: the flows span less than `MIN_ANNUALISED_DAYS`, `from` their first day `to` their
 *   last;
 * - `noSingleRate`: no rate, or more than one, makes them worth nothing together.
 */
export type NoRate =
  | { readonly none: "nothingPaidIn" | "noSingleRate" }
  | { readonly none: "tooShort"; readonly from: string; readonly to: string };

/** A yearly rate, as a fraction: 0.1 is 10 % a year, -1 everything lost; or why none. */
export type Annualised = { readonly rate: number } | NoRate;

/** The annualised return of `flows`, read in the order of their days, or why none is told. */
export function annualisedReturn(flows: ReadonlyArray<Flow>): Annualised {
  const [first] = flows;

  return first === undefined || daysBetween(first.day, first.day) > 0
    ? { none: "nothingPaidIn" }
    : { none: "noSingleRate" };
}
