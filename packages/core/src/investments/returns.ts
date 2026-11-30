import { daysBetween } from "./value";

// The annualised money-weighted return (#252; docs/data-model.md, v0.6, "Gain and return"): the
// yearly rate that makes every flow, each on its day, worth nothing together (an XIRR), the days
// counted as they are and a year as 365 of them (Actual/365, as a spreadsheet's XIRR). A rate is no
// money: it is computed in floating point and never summed with an amount. Flows that span less
// than a year are not annualised, since a month's gain raised to a year's says nothing (the GIPS
// standards say the same); a day whose flows add up to nothing is no flow, so that an account
// emptied long ago spans the days it held money. A rate is told only when one alone solves the
// flows: one that their signs (Descartes' rule) or their running sums (Norström's criterion)
// change once guarantees, found on a coarse grid; otherwise the only one a fine grid finds.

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

/** The rates searched, as `ln(1 + rate)`: from about -100 % to some 485 million % a year. */
const LOWEST = -20;
const HIGHEST = 20;

/** The search's step when one rate alone is sure: it only brackets that rate. */
const STEP = 0.05;

/** The search's step otherwise: two rates of one step apart are told apart, as 10 % and 10.6 %. */
const FINE_STEP = 0.005;

/** How close to the root the search ends, on `ln(1 + rate)`. */
const PRECISION = 1e-12;

/** A flow, the years after the first flow's day. */
type Timed = { readonly minor: number; readonly years: number };

/** The flows of each day summed, by day; a day whose flows add up to nothing is left out. */
function byDay(flows: ReadonlyArray<Flow>): ReadonlyArray<Flow> {
  const sums = new Map<string, number>();

  for (const flow of flows) {
    sums.set(flow.day, (sums.get(flow.day) ?? 0) + flow.minor);
  }

  return [...sums]
    .flatMap(([day, minor]) => (minor === 0 ? [] : [{ day, minor }]))
    .toSorted((a, b) => a.day.localeCompare(b.day));
}

/** How many times the sign changes along `values`, zeros left out. */
function signChanges(values: ReadonlyArray<number>): number {
  let changes = 0;
  let last = 0;

  for (const value of values) {
    const sign = Math.sign(value);

    if (sign !== 0 && last !== 0 && sign !== last) {
      changes += 1;
    }

    if (sign !== 0) {
      last = sign;
    }
  }

  return changes;
}

/**
 * Whether one rate alone solves the flows, in the order of their days, for sure: their signs change
 * once (Descartes' rule of signs), or their running sums do (Norström's criterion).
 */
function surelySingle(flows: ReadonlyArray<Timed>): boolean {
  const running: Array<number> = [];
  let sum = 0;

  for (const each of flows) {
    sum += each.minor;
    running.push(sum);
  }

  return signChanges(flows.map((each) => each.minor)) === 1 || signChanges(running) === 1;
}

/** `ln(Σ exp(term))`, finite whatever the terms; minus infinity for none. */
function logSum(terms: ReadonlyArray<number>): number {
  const top = terms.reduce((highest, term) => Math.max(highest, term), -Infinity);

  if (top === -Infinity) {
    return top;
  }

  return top + Math.log(terms.reduce((sum, term) => sum + Math.exp(term - top), 0));
}

/**
 * The sign of what the flows are worth together on the first day at the yearly rate
 * `exp(logRate) - 1`: what was taken back or held against what was paid in, each discounted, both
 * sides as logarithms so that no power overflows.
 */
function worthSign(flows: ReadonlyArray<Timed>, logRate: number): number {
  const discounted = (each: Timed) => Math.log(Math.abs(each.minor)) - logRate * each.years;
  const back = logSum(flows.flatMap((each) => (each.minor > 0 ? [discounted(each)] : [])));
  const paid = logSum(flows.flatMap((each) => (each.minor < 0 ? [discounted(each)] : [])));

  return Math.sign(back - paid);
}

/**
 * The one `ln(1 + rate)` that makes the flows worth nothing, searched every `step`, or undefined
 * when the search finds none or several.
 */
function singleRoot(flows: ReadonlyArray<Timed>, step: number): number | undefined {
  const brackets: Array<readonly [number, number]> = [];
  let previous: { readonly at: number; readonly sign: number } | undefined;

  for (let index = 0; LOWEST + index * step <= HIGHEST; index += 1) {
    const at = LOWEST + index * step;
    const sign = worthSign(flows, at);

    if (sign !== 0 && previous !== undefined && sign !== previous.sign) {
      brackets.push([previous.at, at]);
    }

    if (sign !== 0) {
      previous = { at, sign };
    }
  }

  const [bracket, ...others] = brackets;

  if (bracket === undefined || others.length > 0) {
    return undefined;
  }

  let [low, high] = bracket;
  const lowSign = worthSign(flows, low);

  while (high - low > PRECISION) {
    const middle = (low + high) / 2;
    const sign = worthSign(flows, middle);

    if (sign === 0) {
      return middle;
    }

    if (sign === lowSign) {
      low = middle;
    } else {
      high = middle;
    }
  }

  return (low + high) / 2;
}

/** The annualised return of `flows`, in any order, or why none is told. */
export function annualisedReturn(flows: ReadonlyArray<Flow>): Annualised {
  const days = byDay(flows);
  const first = days.at(0);
  const last = days.at(-1);

  if (first === undefined || last === undefined || days.every((each) => each.minor > 0)) {
    return { none: "nothingPaidIn" };
  }

  // Nothing taken back nor held: all that was paid in is lost, however long it took.
  if (days.every((each) => each.minor < 0)) {
    return { rate: -1 };
  }

  if (daysBetween(first.day, last.day) < MIN_ANNUALISED_DAYS) {
    return { none: "tooShort", from: first.day, to: last.day };
  }

  const timed = days.map((each) => ({
    minor: each.minor,
    years: daysBetween(first.day, each.day) / 365,
  }));

  const root = singleRoot(timed, surelySingle(timed) ? STEP : FINE_STEP);

  return root === undefined ? { none: "noSingleRate" } : { rate: Math.expm1(root) };
}
