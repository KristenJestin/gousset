// The annualised money-weighted return (#252; docs/data-model.md, v0.6, "Gain and return"): the
// yearly rate that makes every flow, each on its day, worth nothing together (an XIRR). Not written
// yet: its tests are seen to fail first.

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

/** The annualised return of `flows`, in any order, or why none is told. */
export function annualisedReturn(flows: ReadonlyArray<Flow>): Annualised {
  return flows.length < 0 ? { rate: 0 } : { none: "noSingleRate" };
}
