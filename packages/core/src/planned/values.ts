// What the planned payments' screens read without the server: the limits a declaration keeps to, and
// how a list of payments is shown (#282). No import beyond types and pure logic, so the browser can
// load it.
import { periodOn } from "./amounts";
import type { PlannedPayment } from "./planned";

/** The most occurrences a count declares: a century of monthly payments. */
export const MAX_COUNT = 1200;

/** The most weeks, months or years between two occurrences. */
export const MAX_EVERY = 12;

/** What state a planned payment is in: running, paused, or ended (by the user, a day or a count). */
export type PlannedStatus = "active" | "paused" | "ended";

/** A row of the planned list, as far as showing it goes. */
type Listed = {
  readonly payment: { readonly account: { readonly id: string } };
  readonly status: PlannedStatus;
  readonly next: { readonly dueOn: string } | null;
};

/**
 * The rows of one state, on one account when it is given, by the next occurrence; those with none
 * come last, in the order they were given (by name).
 */
export function listedBy<Row extends Listed>(
  rows: ReadonlyArray<Row>,
  shown: { readonly status: PlannedStatus; readonly accountId: string | undefined },
): ReadonlyArray<Row> {
  return rows
    .filter(
      (row) =>
        row.status === shown.status &&
        (shown.accountId === undefined || row.payment.account.id === shown.accountId),
    )
    .toSorted((a, b) => (a.next?.dueOn ?? "9999").localeCompare(b.next?.dueOn ?? "9999"));
}

/**
 * What a payment's row says it expects (#449): the amount and tolerance of its next occurrence,
 * which a change from a later day does not touch yet; the latest ones with nothing to come.
 */
export function termsShown(
  payment: Pick<PlannedPayment, "amount" | "tolerance" | "amounts">,
  next: { readonly occursOn: string } | null,
): Pick<PlannedPayment, "amount" | "tolerance"> {
  const { amount, tolerance } = next === null ? payment : periodOn(payment.amounts, next.occursOn);

  return { amount, tolerance };
}
