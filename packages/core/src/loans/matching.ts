import { addDays } from "../balances";

// Which line paid which instalment of a loan's schedule (#286; docs/data-model.md, "A loan's
// schedule"). Pure: `./loans.ts` reads the instalments still unmatched and the lines that may pay
// one, and writes what this decides.

/**
 * How many days before or after its day a line may pay an instalment: a bank books it on its day,
 * or the next working day after a weekend or a holiday, and a few a day or two early.
 */
export const MATCH_DAYS = 5;

/** An instalment of a loan's schedule no line paid yet. */
export type DueInstalment = {
  readonly id: string;
  /** The loan account. */
  readonly accountId: string;
  readonly currency: string;
  readonly dueOn: string;
  /** What the bank takes: interest, insurance and capital, positive. */
  readonly totalMinor: number;
};

/** A line that may pay an instalment: money out of an account that is no loan. */
export type PayingLine = {
  readonly id: string;
  readonly accountId: string;
  readonly currency: string;
  readonly bookedOn: string;
  /** Negative: money leaving its account. */
  readonly amountMinor: number;
};

/** A line found to pay an instalment. */
export type InstalmentMatch = { readonly instalmentId: string; readonly lineId: string };

/** Whether the line may pay the instalment: its currency, its whole amount, near its day. */
function mayPay(line: PayingLine, instalment: DueInstalment): boolean {
  return (
    instalment.totalMinor > 0 &&
    line.currency === instalment.currency &&
    line.accountId !== instalment.accountId &&
    line.amountMinor === -instalment.totalMinor &&
    line.bookedOn >= addDays(instalment.dueOn, -MATCH_DAYS) &&
    line.bookedOn <= addDays(instalment.dueOn, MATCH_DAYS)
  );
}

/**
 * The lines that paid the instalments: a line and an instalment are matched when each is the other's
 * only candidate, so that two instalments of one amount a few days apart, or two lines of it, are
 * never matched by a guess, and left as they are.
 */
export function matchInstalments(
  instalments: ReadonlyArray<DueInstalment>,
  lines: ReadonlyArray<PayingLine>,
): ReadonlyArray<InstalmentMatch> {
  const candidatesOf = new Map(
    instalments.map((instalment) => [
      instalment.id,
      lines.filter((line) => mayPay(line, instalment)),
    ]),
  );

  const instalmentsPaidBy = new Map<string, number>();

  for (const candidates of candidatesOf.values()) {
    for (const line of candidates) {
      instalmentsPaidBy.set(line.id, (instalmentsPaidBy.get(line.id) ?? 0) + 1);
    }
  }

  return instalments.flatMap((instalment): ReadonlyArray<InstalmentMatch> => {
    const [only, ...more] = candidatesOf.get(instalment.id) ?? [];

    if (only === undefined || more.length > 0 || instalmentsPaidBy.get(only.id) !== 1) {
      return [];
    }

    return [{ instalmentId: instalment.id, lineId: only.id }];
  });
}
