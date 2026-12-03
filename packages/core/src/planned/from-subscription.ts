import { addDays } from "../balances";
import type { Cadence, Subscription } from "../subscriptions/detection";
import type { PlannedDeclaration } from "./declaration";
import { WINDOW_DAYS } from "./occurrences";

// A detected subscription made planned (#280; docs/data-model.md, "v0.7: Planned payments"): what
// its series prefills, pure. The user checks it before it is kept.

/** What a series gives a planned payment. */
export type SeriesToPlan = Pick<
  Subscription,
  "merchantId" | "merchant" | "cadence" | "charges" | "usualMinor" | "priceRise" | "nextOn"
>;

const pad = (value: number) => String(value).padStart(2, "0");

/** `nextOn` moved back `steps` steps of `cadence`, or null when that month has not its day. */
function stepsBefore(nextOn: string, cadence: Cadence, steps: number): string | null {
  if (cadence === "weekly") {
    return addDays(nextOn, -7 * steps);
  }

  const [year = 0, month = 1, day = 1] = nextOn.split("-").map(Number);
  const months = year * 12 + month - 1 - steps * (cadence === "monthly" ? 1 : 12);
  const [targetYear, targetMonth] = [Math.floor(months / 12), (months % 12) + 1];
  const days = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();

  return day > days ? null : `${targetYear}-${pad(targetMonth)}-${pad(day)}`;
}

/**
 * The first day of a planned payment made from a series: a day of its rhythm that holds the next
 * expected day's date (its weekday, its day of the month, or its day of the year), the earliest
 * that is not more than the matching window before the series' first payment (`WINDOW_DAYS`), so
 * that the first occurrence is the first payment's. A month that has not the date is stepped over
 * (no 30 February): its occurrence's day would be held to the month's last, and the planned
 * payment's every day with it.
 */
export function startOfSeries(firstOn: string, nextOn: string, cadence: Cadence): string {
  const earliest = addDays(firstOn, -WINDOW_DAYS[cadence]);
  let start = nextOn;

  for (let steps = 1; ; steps += 1) {
    const day = stepsBefore(nextOn, cadence, steps);

    // A day stepped over is still before the one before it: the earliest is checked on its month.
    const reached = day ?? stepsBefore(nextOn, cadence, steps + 1);

    if (reached === null || reached < earliest) {
      return start;
    }

    if (day !== null) {
      start = day;
    }
  }
}

/**
 * The planned payment a detected subscription prefills, on the account its newest payment came
 * from: the merchant's name and the merchant, an expense of its price (the new one after a rise,
 * else the usual one), monthly, weekly or yearly as it recurs, on the next expected day's date from
 * its first payment, with no end. Its price is exact when every payment of the series was the same;
 * else approximate, within the largest gap between a payment and that price, so that each past
 * payment pays its occurrence.
 */
export function plannedOfSeries(series: SeriesToPlan, accountId: string): PlannedDeclaration {
  const price = series.priceRise?.toMinor ?? series.usualMinor;

  const spread = Math.max(0, ...series.charges.map((each) => Math.abs(each.amountMinor - price)));

  return {
    name: series.merchant,
    accountId,
    kind: "expense",
    amountMinor: price,
    tolerance: spread === 0 ? { kind: "exact" } : { kind: "amount", minor: spread },
    categoryId: null,
    merchantId: series.merchantId,
    labelPattern: null,
    rhythm: series.cadence,
    every: 1,
    dayRule: "start_day",
    shift: "none",
    startsOn: startOfSeries(series.charges[0]?.day ?? series.nextOn, series.nextOn, series.cadence),
    endsOn: null,
    count: null,
  };
}
