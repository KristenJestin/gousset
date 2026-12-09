import { account, loanInstalment, statementLine } from "@gousset/db/schema/ledger";
import {
  plannedPayment,
  plannedPaymentMatch,
  plannedPaymentSkip,
} from "@gousset/db/schema/planned";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed } from "@gousset/db/user-data";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";

import type { AccountKind } from "../account-values";
import { listAccounts } from "../accounts";
import { addDays } from "../balances";
import { lastDayOf } from "../benchmarks";
import type { EntryKind } from "../category-store";
import { MATCH_DAYS } from "../loans/matching";
import type { MonthFlag, Money } from "../month";
import { checkedToday } from "../subscriptions/subscriptions";
import { addMonths } from "../values";
import type { OccurrenceState } from "./occurrences";
import { holidaysOf } from "./holidays";
import { countryOf, matchesIn, occurrencesOf, paymentOf, rowsOf } from "./planned";
import type { MatchRow, PaidLine, PlannedOccurrence, PlannedPayment } from "./planned";

// The planned payments in the monthly review (#281; docs/data-model.md, "v0.7: Planned payments",
// "In the monthly review"): the month's occurrences with their state, beside the detected
// subscriptions on the calendar; what is still to come, and each account's expected end of month;
// the late ones and those paid of another amount, flagged. A loan with a schedule is no planned
// payment: its instalments are read from its schedule as occurrences of their own (#277, the lead's
// note). Computed on read, nothing stored.

/** An occurrence the month reads: a planned payment's, or a loan's instalment. */
export type MonthOccurrence = {
  /** `planned:<payment>:<own day>`, or `loan:<instalment>`: unique, the same from read to read. */
  readonly id: string;
  readonly source: "planned" | "loan";
  /** The planned payment's id; null for a loan's instalment. */
  readonly plannedPaymentId: string | null;
  /** The planned payment's name, or the loan's. */
  readonly name: string;
  /** A loan's instalment is an expense. */
  readonly kind: EntryKind;
  /**
   * The account it is paid from or into; null for a loan's instalment, which its schedule does not
   * say who pays.
   */
  readonly account: {
    readonly id: string;
    readonly name: string;
    readonly kind: AccountKind;
  } | null;
  /** Its own day; a loan's instalment's is its due day. */
  readonly occursOn: string;
  readonly dueOn: string;
  /** What is planned, positive, in its account's currency (the loan's for an instalment). */
  readonly amount: Money;
  /**
   * Of `amount`, what is set aside rather than spent (#508): a loan's instalment's capital, which
   * the month counts as set aside (#286); nothing for a planned payment.
   */
  readonly setAside: Money;
  readonly state: OccurrenceState;
  readonly paidBy: PaidLine | null;
};

/** An account's end of month: its balance today, and what is still to come on it. */
export type AccountToCome = {
  readonly accountId: string;
  readonly account: string;
  /** At the end of today. */
  readonly balance: Money;
  /** Signed: incomes less expenses still to come on it. */
  readonly toCome: Money;
  /** The balance plus what is still to come. */
  readonly expected: Money;
};

/** What is still to come in a month: only the occurrences `to_come`. */
export type MonthToCome = {
  /** In the user's currency. */
  readonly incomes: Money;
  readonly expenses: Money;
  /** The other currencies, never converted. */
  readonly elsewhere: ReadonlyArray<{
    readonly currency: string;
    readonly incomes: Money;
    readonly expenses: Money;
  }>;
  /**
   * Each available account (current or card), and any other open account with something to come,
   * by name; in today's month only, empty in a past one: a past month's end is no expectation.
   */
  readonly accounts: ReadonlyArray<AccountToCome>;
};

/** The month's planned payments as the review reads them. */
export type PlannedInMonth = {
  readonly month: string;
  readonly today: string;
  /** Due from the month's first day to the next month's last, the calendar's days, by due day. */
  readonly occurrences: ReadonlyArray<MonthOccurrence>;
  /** Of the occurrences due in the month. */
  readonly toCome: MonthToCome;
  /** The month's late occurrences, then those paid of another amount, by due day. */
  readonly flags: ReadonlyArray<MonthFlag>;
};

/** An account as the end of month reads it: open, and whether it is an available one. */
export type OpenAccount = {
  readonly id: string;
  readonly name: string;
  readonly available: boolean;
  readonly balance: Money;
};

/** A loan's instalment as its schedule keeps it. */
export type ScheduledDue = {
  readonly id: string;
  readonly loanAccountId: string;
  /** The loan's name. */
  readonly loan: string;
  readonly dueOn: string;
  /** Interest, insurance and capital: what the bank takes, positive. */
  readonly amount: Money;
  /** Of `amount`, the capital it repays. */
  readonly capital: Money;
  readonly paidBy: PaidLine | null;
};

/** A planned payment's occurrence, as the month reads it. */
export function plannedOccurrenceOf(
  payment: PlannedPayment,
  occurrence: PlannedOccurrence,
): MonthOccurrence {
  return {
    id: `planned:${payment.id}:${occurrence.occursOn}`,
    source: "planned",
    plannedPaymentId: payment.id,
    name: payment.name,
    kind: payment.kind,
    account: { id: payment.account.id, name: payment.account.name, kind: payment.account.kind },
    occursOn: occurrence.occursOn,
    dueOn: occurrence.dueOn,
    amount: occurrence.amount,
    setAside: { minor: 0, currency: occurrence.amount.currency },
    state: occurrence.state,
    paidBy: occurrence.paidBy,
  };
}

/**
 * A loan's instalment as an occurrence (#277): paid by the line its schedule matched, else to come
 * until its matching's days have passed (`MATCH_DAYS`), late after. Exact, so never changed.
 */
export function instalmentOccurrenceOf(instalment: ScheduledDue, day: string): MonthOccurrence {
  const state: OccurrenceState =
    instalment.paidBy !== null
      ? "paid"
      : addDays(instalment.dueOn, MATCH_DAYS) >= day
        ? "to_come"
        : "late";

  return {
    id: `loan:${instalment.id}`,
    source: "loan",
    plannedPaymentId: null,
    name: instalment.loan,
    kind: "expense",
    account: null,
    occursOn: instalment.dueOn,
    dueOn: instalment.dueOn,
    amount: instalment.amount,
    setAside: instalment.capital,
    state,
    paidBy: instalment.paidBy,
  };
}

/** What an occurrence brings to its account: positive in, negative out. */
const signedOf = (occurrence: MonthOccurrence) =>
  occurrence.kind === "income" ? occurrence.amount.minor : -occurrence.amount.minor;

/**
 * What is still to come of `occurrences` (the month's): incomes and expenses apart, in `currency`
 * and in the others apart; and, given today's balances, each account's expected end of month. A
 * loan's instalment counts in the expenses but on no account, since nothing says which one pays it.
 */
export function toComeOf(
  occurrences: ReadonlyArray<MonthOccurrence>,
  currency: string,
  balances: ReadonlyArray<OpenAccount> | null,
): MonthToCome {
  const coming = occurrences.filter((each) => each.state === "to_come");
  const totals = new Map<string, { incomes: number; expenses: number }>();
  const onAccount = new Map<string, number>();

  for (const each of coming) {
    const total = totals.get(each.amount.currency) ?? { incomes: 0, expenses: 0 };

    if (each.kind === "income") {
      total.incomes += each.amount.minor;
    } else {
      total.expenses += each.amount.minor;
    }

    totals.set(each.amount.currency, total);

    if (each.account !== null) {
      onAccount.set(each.account.id, (onAccount.get(each.account.id) ?? 0) + signedOf(each));
    }
  }

  const own = totals.get(currency) ?? { incomes: 0, expenses: 0 };

  const elsewhere = [...totals]
    .filter(([other]) => other !== currency)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([other, total]) => ({
      currency: other,
      incomes: { minor: total.incomes, currency: other },
      expenses: { minor: total.expenses, currency: other },
    }));

  const accounts = (balances ?? [])
    .filter((each) => each.available || onAccount.has(each.id))
    .map((each): AccountToCome => {
      const toCome = onAccount.get(each.id) ?? 0;

      return {
        accountId: each.id,
        account: each.name,
        balance: each.balance,
        toCome: { minor: toCome, currency: each.balance.currency },
        expected: { minor: each.balance.minor + toCome, currency: each.balance.currency },
      };
    })
    .toSorted(
      (a, b) => a.account.localeCompare(b.account) || a.accountId.localeCompare(b.accountId),
    );

  return {
    incomes: { minor: own.incomes, currency },
    expenses: { minor: own.expenses, currency },
    elsewhere,
    accounts,
  };
}

/** The flags of `occurrences` (the month's): the late ones, then those paid of another amount. */
export function plannedFlagsOf(
  occurrences: ReadonlyArray<MonthOccurrence>,
): ReadonlyArray<MonthFlag> {
  const late = occurrences.flatMap((each): ReadonlyArray<MonthFlag> =>
    each.state === "late"
      ? [
          {
            kind: "late",
            occurrenceId: each.id,
            name: each.name,
            account: each.account?.name ?? null,
            dueOn: each.dueOn,
            amount: each.amount,
          },
        ]
      : [],
  );

  const changed = occurrences.flatMap((each): ReadonlyArray<MonthFlag> =>
    each.state === "changed" && each.paidBy !== null
      ? [
          {
            kind: "changed",
            occurrenceId: each.id,
            name: each.name,
            dueOn: each.dueOn,
            paidOn: each.paidBy.bookedOn,
            planned: each.amount,
            paid: each.paidBy.amount,
            difference: each.paidBy.difference,
          },
        ]
      : [],
  );

  return [...late, ...changed];
}

const byDueDay = (a: MonthOccurrence, b: MonthOccurrence) =>
  a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** What the month reads of the user's planned payments and loans' schedules, for a span of days. */
export type PlannedRows = {
  /** The user's holidays' country, which moves the occurrences' days. */
  readonly country: string;
  /** Every planned payment of the user's, by name. */
  readonly payments: ReadonlyArray<PlannedPayment>;
  /** Every skipped occurrence: its payment and own day. */
  readonly skips: ReadonlyArray<{ readonly id: string; readonly occursOn: string }>;
  /** The matches of the occurrences whose own day is near the span. */
  readonly matches: ReadonlyArray<MatchRow>;
  /** The instalments of the loans' schedules due in the span. */
  readonly instalments: ReadonlyArray<ScheduledDue>;
};

/** Where the month's planned rows are read. The live layer (`plannedFactsLayer`) goes through `UserData`. */
export class PlannedFacts extends Context.Service<
  PlannedFacts,
  {
    readonly read: (
      owner: string,
      span: { readonly from: string; readonly to: string },
    ) => Effect.Effect<PlannedRows, QueryFailed>;
  }
>()("@gousset/core/PlannedFacts") {}

/** `PlannedFacts` on the database: the country, then one transaction of the user's. */
export const plannedFactsLayer = Layer.effect(
  PlannedFacts,
  Effect.gen(function* () {
    const userData = yield* UserData;

    return {
      read: (owner, span) =>
        Effect.gen(function* () {
          const country = yield* countryOf(owner).pipe(Effect.provideService(UserData, userData));

          const read = yield* userData.transaction(owner, async (transaction) => ({
            rows: await rowsOf(transaction).orderBy(
              asc(plannedPayment.name),
              asc(plannedPayment.id),
            ),
            skips: await transaction
              .select({
                id: plannedPaymentSkip.plannedPaymentId,
                occursOn: plannedPaymentSkip.occursOn,
              })
              .from(plannedPaymentSkip),
            // An occurrence's own day is never a month from its due day.
            matches: await matchesIn(
              transaction,
              and(
                gte(plannedPaymentMatch.occursOn, addDays(span.from, -31)),
                lte(plannedPaymentMatch.occursOn, addDays(span.to, 31)),
              ),
            ),
            instalments: await transaction
              .select({
                id: loanInstalment.id,
                loanAccountId: loanInstalment.accountId,
                loan: account.name,
                currency: account.currency,
                dueOn: loanInstalment.dueOn,
                interestMinor: loanInstalment.interestMinor,
                insuranceMinor: loanInstalment.insuranceMinor,
                capitalMinor: loanInstalment.capitalMinor,
                lineId: statementLine.id,
                label: statementLine.label,
                bookedOn: statementLine.bookedOn,
                lineMinor: statementLine.amountMinor,
              })
              .from(loanInstalment)
              .innerJoin(account, eq(account.id, loanInstalment.accountId))
              .leftJoin(statementLine, eq(statementLine.id, loanInstalment.lineId))
              .where(and(gte(loanInstalment.dueOn, span.from), lte(loanInstalment.dueOn, span.to)))
              .orderBy(asc(loanInstalment.dueOn), asc(loanInstalment.id)),
          }));

          const rows: PlannedRows = {
            country,
            payments: read.rows.map(paymentOf),
            skips: read.skips,
            matches: read.matches,
            instalments: read.instalments.map((row): ScheduledDue => {
              const total = row.interestMinor + row.insuranceMinor + row.capitalMinor;

              return {
                id: row.id,
                loanAccountId: row.loanAccountId,
                loan: row.loan,
                dueOn: row.dueOn,
                amount: { minor: total, currency: row.currency },
                capital: { minor: row.capitalMinor, currency: row.currency },
                paidBy:
                  row.lineId === null ||
                  row.label === null ||
                  row.bookedOn === null ||
                  row.lineMinor === null
                    ? null
                    : {
                        id: row.lineId,
                        label: row.label,
                        bookedOn: row.bookedOn,
                        amount: { minor: Math.abs(row.lineMinor), currency: row.currency },
                        difference: {
                          minor: Math.abs(row.lineMinor) - total,
                          currency: row.currency,
                        },
                        byUser: false,
                      },
              };
            }),
          };

          return rows;
        }),
    };
  }),
);

/** The user's open accounts and their balances today, the available ones marked. */
const openAccounts = (owner: string) =>
  Effect.map(listAccounts(owner), (list) =>
    list.groups.flatMap((group) =>
      group.accounts.map((each): OpenAccount => ({
        id: each.id,
        name: each.name,
        available: group.group === "available",
        balance: each.balance,
      })),
    ),
  );

/**
 * The planned payments of `month` (`YYYY-MM`) in the review, in the user's `currency`: their
 * occurrences due from its first day to the next month's last, each with its state today, and the
 * instalments of loans with a schedule; what is still to come in the month, with each account's
 * expected end of month in today's month; the month's late and changed occurrences. A month to come
 * is refused (`FutureMonthRefused`).
 */
export const plannedInMonth = (owner: string, month: string, currency: string) =>
  Effect.gen(function* () {
    const day = yield* checkedToday(month);
    const facts = yield* PlannedFacts;
    const from = `${month}-01`;
    const to = lastDayOf(addMonths(month, 1));
    const rows = yield* facts.read(owner, { from, to });
    const isHoliday = yield* holidaysOf(rows.country);

    const planned = rows.payments.flatMap((payment) => {
      const skipped = new Set(
        rows.skips.filter((skip) => skip.id === payment.id).map((each) => each.occursOn),
      );

      return occurrencesOf(payment, skipped, rows.matches, { from, to }, isHoliday, day).map(
        (occurrence) => plannedOccurrenceOf(payment, occurrence),
      );
    });

    const loans = rows.instalments.map((each) => instalmentOccurrenceOf(each, day));
    const occurrences = [...planned, ...loans].toSorted(byDueDay);
    const inMonth = occurrences.filter((each) => each.dueOn.startsWith(`${month}-`));
    const balances = month === day.slice(0, 7) ? yield* openAccounts(owner) : null;

    const shown: PlannedInMonth = {
      month,
      today: day,
      occurrences,
      toCome: toComeOf(inMonth, currency, balances),
      flags: plannedFlagsOf(inMonth),
    };

    return shown;
  });
