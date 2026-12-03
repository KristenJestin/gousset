import type { Money, MonthOccurrence, PlannedInMonth } from "@gousset/core";

import { amount } from "./accounts";

// The month's planned payments as `planned` `month` (#283) and `month` `summary` (#281) say them:
// the occurrences due in the month with their state, what is still to come and each account's
// expected end of month.

/** The most occurrences `planned` `month` lists; `show` reads one payment's whole span. */
export const MONTH_OCCURRENCES_LISTED = 100;

const STATE_WORDS = {
  to_come: "to come",
  late: "late (its window passed with no line)",
  paid: "paid",
  changed: "paid, amount changed",
  skipped: "skipped",
  paused: "paused",
} as const;

/** A difference of amounts, signed: "+12.10 EUR". */
const signed = (money: Money) =>
  `${money.minor > 0 ? "+" : "-"}${amount({ ...money, minor: Math.abs(money.minor) })}`;

/** What an occurrence is: its payment and account, or a loan's instalment. */
function whatOf(each: MonthOccurrence): string {
  if (each.account === null) {
    return `${each.name}, a loan's instalment (accounts schedule)`;
  }

  return `${each.name}, ${each.kind === "expense" ? "expense from" : "income into"} ${each.account.name}`;
}

/** One occurrence of the month: its due day, what it is, its amount, its state and its line. */
export function monthOccurrenceText(each: MonthOccurrence): string {
  const own = each.occursOn === each.dueOn ? "" : ` (its own day ${each.occursOn})`;
  const line = each.paidBy;
  const state = `${whatOf(each)}, ${amount(each.amount)}: ${STATE_WORDS[each.state]}`;

  if (line === null) {
    return `- ${each.dueOn}${own}: ${state}`;
  }

  const changed = line.difference.minor === 0 ? "" : ` by ${signed(line.difference)}`;
  const hand = line.byUser ? ", linked by hand" : "";

  return `- ${each.dueOn}${own}: ${state}${changed}, by ${amount(line.amount)} on ${line.bookedOn}, ${JSON.stringify(line.label)}${hand} (line: ${line.id})`;
}

/**
 * What is still to come in the month, each occurrence to come, and each account's expected end of
 * month; a sentence when nothing is.
 */
export function toComeText(planned: PlannedInMonth): string {
  const { toCome, month } = planned;

  const coming = planned.occurrences.filter(
    (each) => each.state === "to_come" && each.dueOn.startsWith(`${month}-`),
  );

  if (coming.length === 0) {
    return `Nothing planned is still to come in ${month}.`;
  }

  const elsewhere = toCome.elsewhere
    .map(
      (each) =>
        `; in ${each.currency}, never converted: incomes ${amount(each.incomes)}, expenses ${amount(each.expenses)}`,
    )
    .join("");

  const accounts =
    toCome.accounts.length === 0
      ? []
      : [
          "Expected at the month's end, today's balance plus what is still to come on it:",
          ...toCome.accounts.map(
            (each) =>
              `- ${each.account}: ${amount(each.balance)} today, ${amount(each.expected)} expected at the month's end`,
          ),
        ];

  return [
    `Still to come in ${month}, planned and not paid yet (a late one is flagged, not counted): incomes ${amount(toCome.incomes)}, expenses ${amount(toCome.expenses)}${elsewhere}.`,
    ...coming.map(
      (each) =>
        `- ${each.dueOn}: ${each.name}, ${each.kind === "income" ? "+" : "-"}${amount(each.amount)} (${each.account?.name ?? "a loan's instalment, on no account: its schedule does not say which pays it"})`,
    ),
    ...accounts,
  ].join("\n");
}

/** `planned` `month`: the month's occurrences by due day, then what is still to come. */
export function plannedMonthText(planned: PlannedInMonth): string {
  const inMonth = planned.occurrences.filter((each) => each.dueOn.startsWith(`${planned.month}-`));

  if (inMonth.length === 0) {
    return `No planned payment nor loan's instalment is due in ${planned.month}. Declare one with planned {"action":"create"} (help says what it needs).`;
  }

  const listed = inMonth.slice(0, MONTH_OCCURRENCES_LISTED);

  const more =
    inMonth.length > listed.length
      ? [`… and ${inMonth.length - listed.length} more: show one payment with planned show.`]
      : [];

  return [
    `Planned payments of ${planned.month}, read on ${planned.today}: ${inMonth.length} occurrence(s) due in the month, and loans' instalments from their schedule (due day: what, amount: state):`,
    ...listed.map(monthOccurrenceText),
    ...more,
    toComeText(planned),
  ].join("\n");
}
