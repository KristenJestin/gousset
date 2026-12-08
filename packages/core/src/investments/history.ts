import { minorDigits } from "@gousset/currency";

import type { AccountMode } from "../account-values";
import { productMinor } from "./decimal";
import type { DayAmount } from "./gain";
import { NO_POSITION, inLineOrder, isOpen, nextPosition } from "./positions";
import type { PositionOperation } from "./positions";
import { daysBetween, priceWalk } from "./value";
import type { DayPrice } from "./value";

// An investment account's value over time, with its net contributions beneath it (#399): what its
// chart draws, the gap between them its gain, and what the MCP door's `history` reads. Computed on
// read, never stored (docs/data-model.md, v0.6, "Value over time").
//
// Kept by its balance, an account's value is read on each day a balance was noted, the last of the
// day; kept by its lines, on each day something moved (a line, an operation, a price) from its own
// first day (its opening day, or its first line if earlier; prices are shared by ISIN): its cash and
// its open positions at their price of that day, as `positionValue` reads it; not read while a
// position has no price in the account's currency or more was sold than held, a day it leaves out.
// Its points run from the first day its value is read to the last, as its figures do; a day between
// where only its contributions moved is drawn on the straight line between the days around it, and
// says so (`read: false`). Net contributions are its opening balance and what came in from the
// user's pocket less what went back, cumulated up to the day.

/** One day of an account's chart, in minor units of its currency. */
export type HistoryPoint = {
  readonly day: string;
  readonly valueMinor: number;
  readonly contributedMinor: number;
  /** Its value was read that day; otherwise drawn between the days around it. */
  readonly read: boolean;
};

/** An account's value over time, or that of every account of one currency, oldest first. */
export type ValueHistory = {
  readonly currency: string;
  readonly points: ReadonlyArray<HistoryPoint>;
};

/** One security held on an account, as its history values it. */
export type HeldHistory = {
  /** The security's currency: a price in another is never used. */
  readonly currency: string;
  readonly operations: ReadonlyArray<PositionOperation>;
  /** Every price fetched of its ISIN, whatever its currency. */
  readonly fetched: ReadonlyArray<DayPrice>;
  /** Every price entered by hand, in its currency. */
  readonly entered: ReadonlyArray<Pick<DayPrice, "day" | "price">>;
};

/** What an account's history is read from, up to `day`. */
export type HistoryFacts = {
  readonly currency: string;
  readonly mode: AccountMode;
  /** The day read: today. */
  readonly day: string;
  readonly opening: DayAmount;
  /** Its lines that came from or went back to the user's pocket, summed by day. */
  readonly contributions: ReadonlyArray<DayAmount>;
  /** Kept by its balance: every balance noted, oldest first. */
  readonly noted: ReadonlyArray<DayAmount>;
  /** Kept by its lines: every counted line, summed by day. */
  readonly cash: ReadonlyArray<DayAmount>;
  /** Kept by its lines: each security it held. */
  readonly held: ReadonlyArray<HeldHistory>;
};

/** The sum of `amounts` on or before `day`. */
const sumUntil = (amounts: ReadonlyArray<DayAmount>, day: string) =>
  amounts.reduce((sum, each) => (each.day <= day ? sum + each.minor : sum), 0);

/**
 * An account kept by its lines, worth its cash and its positions on each of `days` (oldest first),
 * read in one pass: its cash and each position carried from one day to the next, each security's
 * prices walked forward once. A day it cannot tell (a position without a price in the account's
 * currency, or more sold than held) is left out.
 */
function linesValues(
  facts: HistoryFacts,
  days: ReadonlyArray<string>,
): ReadonlyMap<string, number> {
  const cash = facts.cash.toSorted((a, b) => a.day.localeCompare(b.day));

  const securities = facts.held.map((held) => ({
    held,
    operations: held.operations.toSorted(inLineOrder),
    booked: 0,
    position: NO_POSITION,
    priceOn: priceWalk(held),
  }));

  const values = new Map<string, number>();
  let counted = 0;
  let cashMinor = facts.opening.minor;

  for (const day of days) {
    for (let line = cash[counted]; line !== undefined && line.day <= day; line = cash[counted]) {
      cashMinor += line.minor;
      counted += 1;
    }

    let worth = cashMinor;
    let told = true;

    for (const security of securities) {
      const { operations, held } = security;

      for (
        let operation = operations[security.booked];
        operation !== undefined && operation.bookedOn <= day;
        operation = operations[security.booked]
      ) {
        security.position = nextPosition(security.position, operation);
        security.booked += 1;
      }

      // Asked every day, so that its walk never skips one.
      const unit = security.priceOn(day);

      if (!told || !isOpen(security.position)) {
        continue;
      }

      // Why there is no price is the figures' to say, not the chart's.
      if (unit === undefined || held.currency !== facts.currency) {
        told = false;
      } else {
        worth += productMinor(security.position.quantity, unit, minorDigits(held.currency));
      }
    }

    if (told && !securities.some((each) => each.position.incomplete)) {
      values.set(day, worth);
    }
  }

  return values;
}

/** The value read on each day it is read, oldest first. */
function readValues(facts: HistoryFacts): ReadonlyMap<string, number> {
  if (facts.mode === "balance") {
    // Oldest first: the last noted on a day wins.
    return new Map(
      facts.noted.filter((each) => each.day <= facts.day).map((each) => [each.day, each.minor]),
    );
  }

  // Its own first day: prices are shared with whoever held the same ISIN before it.
  const first = [
    facts.opening.day,
    ...facts.cash.map((each) => each.day),
    ...facts.held.flatMap((held) => held.operations.map((each) => each.bookedOn)),
  ].reduce((earliest, each) => (each < earliest ? each : earliest));

  const days = new Set([
    facts.opening.day,
    facts.day,
    ...facts.cash.map((each) => each.day),
    ...facts.held.flatMap((held) => [
      ...held.operations.map((each) => each.bookedOn),
      ...held.fetched.map((each) => each.day),
      ...held.entered.map((each) => each.day),
    ]),
  ]);

  return linesValues(
    facts,
    [...days].filter((each) => each >= first && each <= facts.day).toSorted(),
  );
}

/** What was put in, net, cumulated, from one day on. */
export type ContributionStep = { readonly day: string; readonly contributedMinor: number };

/**
 * What was put in over time, with or without a value (#511): the net contributions cumulated on
 * each day they move, an opening balance counted from its day, from the first to today, which
 * carries the last. Without a price the investments page draws them alone; none put in, none.
 */
export function contributionSteps(
  facts: Pick<HistoryFacts, "day" | "opening" | "contributions">,
): ReadonlyArray<ContributionStep> {
  // An opening dated after today counts today, as in `accountReturns`: the two agree.
  const opening =
    facts.opening.day <= facts.day ? facts.opening : { ...facts.opening, day: facts.day };

  const moves = [
    ...(opening.minor === 0 ? [] : [opening]),
    ...facts.contributions.filter((each) => each.minor !== 0 && each.day <= facts.day),
  ].toSorted((a, b) => a.day.localeCompare(b.day));

  if (moves.length === 0) {
    return [];
  }

  const days = [...new Set([...moves.map((each) => each.day), facts.day])];

  return days.map((day) => ({ day, contributedMinor: sumUntil(moves, day) }));
}

/** The value on `day` on the straight line from `before` to `after`, to the nearest minor unit. */
function between(before: HistoryPoint, after: HistoryPoint, day: string): number {
  const span = daysBetween(before.day, after.day);
  const gone = daysBetween(before.day, day);

  return Math.round(before.valueMinor + ((after.valueMinor - before.valueMinor) * gone) / span);
}

/** The account's value and net contributions from the first day its value is read to the last. */
export function accountHistory(facts: HistoryFacts): ValueHistory {
  const values = readValues(facts);
  const read = [...values.keys()].toSorted();
  const first = read[0];
  const last = read.at(-1);

  if (first === undefined || last === undefined) {
    return { currency: facts.currency, points: [] };
  }

  const days = new Set([...read, ...facts.contributions.map((each) => each.day)]);
  const shown = [...days].filter((day) => day >= first && day <= last).toSorted();
  const contributedOn = (day: string) => facts.opening.minor + sumUntil(facts.contributions, day);

  const known = new Map(
    read.map((day) => [
      day,
      { day, valueMinor: values.get(day) ?? 0, contributedMinor: contributedOn(day), read: true },
    ]),
  );

  const points = shown.map((day): HistoryPoint => {
    const found = known.get(day);

    if (found !== undefined) {
      return found;
    }

    const before = known.get(read.findLast((each) => each < day) ?? first);
    const after = known.get(read.find((each) => each > day) ?? last);

    return {
      day,
      valueMinor: before === undefined || after === undefined ? 0 : between(before, after, day),
      contributedMinor: contributedOn(day),
      read: false,
    };
  });

  return { currency: facts.currency, points };
}

/**
 * An account's point on `day`, from its first: its own, else drawn between the two around it, else
 * its last carried, its value and contributions as they were then. Undefined before its first.
 */
function pointOn(points: ReadonlyArray<HistoryPoint>, day: string): HistoryPoint | undefined {
  const index = points.findLastIndex((each) => each.day <= day);
  const before = points[index];
  const after = points[index + 1];

  if (before === undefined || before.day === day) {
    return before;
  }

  return after === undefined
    ? { ...before, day, read: false }
    : { ...before, day, valueMinor: between(before, after, day), read: false };
}

/** An account's history, and what it put in before its first point, for `overallHistory`. */
export type AccountSeries = Pick<HistoryFacts, "opening" | "contributions"> & {
  readonly history: ValueHistory;
};

/**
 * Before an account's first point, from its first contribution: worth what was put in by `day`,
 * no gain, since its value is not known (an opening balance counts from its day). Undefined before.
 */
function contributedOnly(account: AccountSeries, day: string): HistoryPoint | undefined {
  const { opening, contributions } = account;
  const opened = opening.minor !== 0 && opening.day <= day;
  const paid = contributions.filter((each) => each.day <= day);

  if (!opened && paid.length === 0) {
    return undefined;
  }

  const minor = (opened ? opening.minor : 0) + sumUntil(paid, day);

  return { day, valueMinor: minor, contributedMinor: minor, read: false };
}

/**
 * Every account of one currency at once: from the earliest first point of any to the last of any,
 * each account's value drawn between its points and carried past its last (an account kept by its
 * balance is worth its last one, as its figures say), their contributions likewise. Before its own
 * first point, an account counts at its net contributions, gain nothing, from its first one; a day
 * is read only when every account counted is.
 */
export function overallHistory(
  currency: string,
  accounts: ReadonlyArray<AccountSeries>,
): ValueHistory {
  const drawn = accounts.filter((each) => each.history.points.length > 0);
  const firsts = drawn.flatMap((each) => each.history.points.slice(0, 1).map((point) => point.day));
  const start = firsts.toSorted()[0];

  if (start === undefined) {
    return { currency, points: [] };
  }

  // Each account's points, and the days it was paid into before its first.
  const days = new Set(
    drawn.flatMap((each) => {
      const own = each.history.points.map((point) => point.day);

      const paid = [
        ...(each.opening.minor === 0 ? [] : [each.opening.day]),
        ...each.contributions.map((one) => one.day),
      ];

      return [...own, ...paid.filter((day) => day < (own[0] ?? day))];
    }),
  );

  const points = [...days]
    .filter((day) => day >= start)
    .toSorted()
    .map((day): HistoryPoint => {
      const on = drawn.flatMap((each) => {
        const first = each.history.points[0]?.day ?? day;
        const point = day < first ? contributedOnly(each, day) : pointOn(each.history.points, day);

        return point === undefined ? [] : [point];
      });

      return {
        day,
        valueMinor: on.reduce((sum, each) => sum + each.valueMinor, 0),
        contributedMinor: on.reduce((sum, each) => sum + each.contributedMinor, 0),
        read: on.every((each) => each.read),
      };
    });

  return { currency, points };
}
