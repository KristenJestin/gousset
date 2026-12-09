import {
  MAX_COUNT,
  MAX_EVERY,
  MAX_NAME,
  Month,
  createPlannedPayment,
  currentMonth,
  deletePlannedPayment,
  editPlannedPayment,
  endPlannedPayment,
  holidayCountries,
  holidayCountry,
  linkOccurrence,
  makeSubscriptionPlanned,
  pausePlannedPayment,
  plannedInMonth,
  plannedPaymentNamed,
  plannedPayments,
  resumePlannedPayment,
  setHolidayCountry,
  showPlannedPayment,
  skipOccurrence,
  termsShown,
  subscriptionToPlan,
  unlinkOccurrence,
} from "@gousset/core";
import type {
  AccountStore,
  CategoryStore,
  Merchants,
  FutureMonthRefused,
  PlannedChange,
  PlannedFacts,
  PlannedList,
  PlannedOccurrence,
  PlannedPayment,
  PlannedPaymentRefused,
  Schedule,
  SubscriptionSeriesNotFound,
  Subscriptions,
  Tolerance,
} from "@gousset/core";
import { Day } from "@gousset/core/account-values";
import type { UserData } from "@gousset/db/user-data";
import { readAmount } from "@gousset/import";
import { Effect, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import { accountToWrite, amount, named } from "./accounts";
import { benchmarkCurrency, namedCategory, pathText } from "./categories";
import { merchantNamed } from "./merchants";
import { plannedMonthText } from "./planned-month";

// The planned family (docs/mcp.md, "Tools"; #278, gathered by #283): the payments the user declares
// in advance and their occurrences, computed on read, moved off weekends and the public holidays of
// the user's country, and the lines that paid them (#279); a month's occurrences, with the loans'
// instalments, what is still to come and each account's expected end of month (#281).

/** The occurrences `show` gives still to come, at most. */
const NEXT_SHOWN = 6;

/** The longest span `show` reads, in days: two years. */
const MAX_SPAN_DAYS = 732;

const ACTIONS = [
  "list",
  "show",
  "month",
  "create",
  "edit",
  "pause",
  "resume",
  "end",
  "skip",
  "unskip",
  "link",
  "unlink",
  "delete",
  "country",
  "set_country",
] as const;

const PlannedInput = Schema.Struct({
  action: Schema.Literals(ACTIONS).annotate({ description: "See the description." }),
  name: Schema.optional(
    Schema.String.annotate({
      description: "The planned payment, by its name (any case); create: its name.",
    }),
  ),
  rename: Schema.optional(Schema.String.annotate({ description: "edit: its new name." })),
  account: Schema.optional(
    Schema.String.annotate({ description: "create, edit: the account, by name." }),
  ),
  institution: Schema.optional(
    Schema.String.annotate({ description: "With account, when two accounts share its name." }),
  ),
  kind: Schema.optional(
    Schema.Literals(["expense", "income"]).annotate({
      description: "expense or income.",
    }),
  ),
  amount: Schema.optional(
    Schema.String.annotate({
      description: 'A positive decimal ("9.99").',
    }),
  ),
  approx: Schema.optional(
    Schema.String.annotate({
      description: 'create, edit: "exact" (default), "5%" or "20.00".',
    }),
  ),
  category: Schema.optional(
    Schema.String.annotate({
      description: 'create, edit: "Parent > Child"; edit: "none" clears it.',
    }),
  ),
  merchant: Schema.optional(
    Schema.String.annotate({
      description: 'create, edit: a merchant\'s name; edit: "none" clears it.',
    }),
  ),
  label: Schema.optional(
    Schema.String.annotate({
      description: 'create, edit: a text the line\'s label contains; edit: "none" clears it.',
    }),
  ),
  rhythm: Schema.optional(
    Schema.Literals(["weekly", "monthly", "yearly"]).annotate({
      description: "create, edit: how often.",
    }),
  ),
  every: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_EVERY })).annotate({
      description: `1 to ${MAX_EVERY}; 1 if left out.`,
    }),
  ),
  day_rule: Schema.optional(
    Schema.Literals(["start_day", "last_day", "last_business_day"]).annotate({
      description: "start_day (default), last_day or last_business_day.",
    }),
  ),
  shift: Schema.optional(
    Schema.Literals(["none", "before", "after"]).annotate({
      description: "none (default), or the business day before or after.",
    }),
  ),
  starts_on: Schema.optional(
    Day.annotate({ description: "create, edit: its first day, YYYY-MM-DD." }),
  ),
  amount_from: Schema.optional(
    Day.annotate({ description: "edit: amount and approx from that day only (help about it)." }),
  ),
  ends_on: Schema.optional(
    Schema.String.annotate({
      description: 'create, edit: its last day, YYYY-MM-DD; edit: "none" makes it go on.',
    }),
  ),
  count: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_COUNT })).annotate({
      description: `create, edit: or how many times, 1 to ${MAX_COUNT}.`,
    }),
  ),
  on: Schema.optional(
    Day.annotate({
      description:
        "pause: from that day; end: on that day (both today if left out); skip, unskip, link, unlink: the occurrence's day; from_subscription: a day the series was paid.",
    }),
  ),
  from_subscription: Schema.optional(
    Schema.String.annotate({
      description: "create: a merchant of month subscriptions (help about it).",
    }),
  ),
  line: Schema.optional(Schema.String.annotate({ description: "link: the line's handle." })),
  month: Schema.optional(
    Month.annotate({ description: "month: YYYY-MM; the current month if left out." }),
  ),
  from: Schema.optional(Day.annotate({ description: "show: the first day read." })),
  to: Schema.optional(Day.annotate({ description: "show: the last day read." })),
  country: Schema.optional(
    Schema.String.annotate({
      description: "set_country: an ISO 3166-1 alpha-2 code (FR, BE, DE…).",
    }),
  ),
});

type PlannedInput = typeof PlannedInput.Type;

type Encoded = typeof PlannedInput.Encoded;

/** `day` moved by that many days. */
const shiftedBy = (day: string, days: number) =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The span `show` reads: none when neither end is given, else the one given and a year on the side
 * left out (after `from` alone, before `to` alone).
 */
export function spanOf(
  from: string | undefined,
  to: string | undefined,
): { readonly from: string; readonly to: string } | undefined {
  if (from === undefined) {
    return to === undefined ? undefined : { from: shiftedBy(to, -365), to };
  }

  return { from, to: to ?? shiftedBy(from, 365) };
}

const call = (input: Encoded) => `planned ${JSON.stringify(input)}`;

const LIST: Encoded = { action: "list" };

const CREATE_EXAMPLE: Encoded = {
  action: "create",
  name: "Phone - Mobileco",
  account: "Everyday account",
  kind: "expense",
  amount: "9.99",
  rhythm: "monthly",
  starts_on: "2026-01-01",
};

/** What each field's description said before it shrank to what a call needs (#546): the help has it, word for word. */
const FIELD_TEXT = {
  kind: "create, edit: expense (money out) or income (money in).",
  amount: 'create, edit: what is expected, a positive decimal in the account\'s currency ("9.99").',
  approx: 'create, edit: "exact" (default), a percentage ("5%") or an amount ("20.00").',
  category: 'create, edit: its category ("Parent > Child"); edit: "none" clears it.',
  merchant: 'create, edit: who is paid or pays, a merchant\'s name; edit: "none" clears it.',
  label:
    'create, edit: a text the line\'s label contains to pay it, read when no merchant is set; edit: "none" clears it.',
  every: `create, edit: every that many weeks, months or years, 1 to ${MAX_EVERY}; 1 if left out.`,
  day_rule:
    "create, edit: the day of starts_on (default), the month's last day, or its last business day.",
  shift:
    "create, edit: a day that is a weekend or a public holiday stays (none, default) or moves to the business day before or after.",
  count: `create, edit: or how many times it comes, 1 to ${MAX_COUNT}.`,
  line: "link: the line, by its handle as lines gives it.",
} as const;

/** The fields of an action, each with the text it had in the listing. */
const fieldsHelp = (names: ReadonlyArray<keyof typeof FIELD_TEXT>) =>
  names.map((name) => `${name}: ${FIELD_TEXT[name]}`).join("\n");

const DESCRIPTION = `The payments the user knows in advance (a salary, a bill, a yearly insurance, an instalment), declared once, and their occurrences, computed from the declaration: never lines, which only imports make. Use it for "what is due this month?", "when is my salary expected?", or to declare, change, pause or end one. A detected subscription is \`month\`'s; a loan with an amortization schedule is \`accounts\`', not declared here.

- \`list\`: every planned payment, its amount, rhythm and next occurrence. \`show\`: one, and its occurrences with their state. \`month\`: a month's occurrences with their state, what is still to come, and each available account's expected end of month.
- \`create\` needs name, account, kind, amount, rhythm, starts_on (or from_subscription); \`edit\` changes the fields given (rename for the name).
- \`pause\`, \`resume\`, \`end\`; \`skip\`, \`unskip\` an occurrence. \`link\` a line by hand (on, line), \`unlink\` it (on). \`country\` reads the holidays' country, \`set_country\` changes it.

Writes need the write scope. Refusals name the field to fix and give a valid call. \`delete\`, only on the user's word, removes one for good.

Example: ${call(CREATE_EXAMPLE)}. Detail and examples: {"action":"help","about":"create"}.`;

const refused = (message: string, example: Encoded = LIST) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

const DAY_WORDS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const ordinal = (day: number) => {
  const tens = day % 100;

  if (tens >= 11 && tens <= 13) {
    return `${day}th`;
  }

  return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
};

const UNITS = { weekly: "week", monthly: "month", yearly: "year" } as const;

/** "every month on the 10th", "every 3 months on the last business day", "every week on Monday". */
function rhythmText(schedule: Schedule): string {
  const unit = UNITS[schedule.rhythm];
  const every = schedule.every === 1 ? `every ${unit}` : `every ${schedule.every} ${unit}s`;
  const startDay = Number(schedule.startsOn.slice(8));

  const day =
    schedule.rhythm === "weekly"
      ? `on ${DAY_WORDS[new Date(`${schedule.startsOn}T00:00:00Z`).getUTCDay()] ?? ""}`
      : schedule.dayRule === "last_business_day"
        ? "on the last business day"
        : schedule.dayRule === "last_day"
          ? "on the last day"
          : `on the ${ordinal(startDay)}`;

  const month =
    schedule.rhythm === "yearly"
      ? ` of ${new Date(`${schedule.startsOn}T00:00:00Z`).toLocaleString("en", { month: "long", timeZone: "UTC" })}`
      : "";

  const shift =
    schedule.shift === "none"
      ? ""
      : `, moved to the business day ${schedule.shift} a weekend or a holiday`;

  const end =
    schedule.endsOn === null
      ? schedule.count === null
        ? ""
        : `, ${schedule.count} time(s)`
      : `, until ${schedule.endsOn}`;

  return `${every} ${day}${month}${shift}, from ${schedule.startsOn}${end}`;
}

function toleranceText(tolerance: Tolerance, currency: string): string {
  switch (tolerance.kind) {
    case "exact": {
      return "exact";
    }

    case "percent": {
      return `about, ±${tolerance.percent}%`;
    }

    case "amount": {
      return `about, ±${amount({ minor: tolerance.minor, currency })}`;
    }
  }
}

const STATE_WORDS = {
  to_come: "to come",
  late: "late (its window passed with no line)",
  paid: "paid",
  changed: "paid, amount changed",
  skipped: "skipped",
  paused: "paused",
} as const;

/** A difference of amounts, signed: "+12.10 EUR". */
const signed = (money: { readonly minor: number; readonly currency: string }) =>
  `${money.minor > 0 ? "+" : "-"}${amount({ ...money, minor: Math.abs(money.minor) })}`;

/** One occurrence of `show`: its due day, its state, and the line that paid it, by its label. */
export function occurrenceText(occurrence: PlannedOccurrence): string {
  const own =
    occurrence.occursOn === occurrence.dueOn ? "" : ` (its own day ${occurrence.occursOn})`;

  const line = occurrence.paidBy;
  const state = STATE_WORDS[occurrence.state];

  if (line === null) {
    return `- ${occurrence.dueOn}${own}: ${state}`;
  }

  const changed = line.difference.minor === 0 ? "" : ` by ${signed(line.difference)}`;
  const hand = line.byUser ? ", linked by hand" : "";

  return `- ${occurrence.dueOn}${own}: ${state}${changed}, by ${amount(line.amount)} on ${line.bookedOn}, ${JSON.stringify(line.label)}${hand} (line: ${line.id})`;
}

function statusText(payment: PlannedPayment): string {
  if (payment.endedOn !== null) {
    return ` Ended on ${payment.endedOn}.`;
  }

  return payment.pausedSince === null ? "" : ` Paused since ${payment.pausedSince}.`;
}

/** Its amounts with the day each took effect (#449), when it has more than one. */
function amountsText(payment: PlannedPayment): string {
  if (payment.amounts.length < 2) {
    return "";
  }

  const each = payment.amounts.map(
    (one) =>
      `${amount(one.amount)} ${toleranceText(one.tolerance, one.amount.currency)} from ${one.from}`,
  );

  return ` Amounts: ${each.join(", ")}.`;
}

/** What a planned payment is, in one paragraph, expecting `terms`: its latest, or a list's next. */
function paymentText(
  payment: PlannedPayment,
  terms: Pick<PlannedPayment, "amount" | "tolerance"> = payment,
): string {
  const direction = payment.kind === "expense" ? "expense from" : "income into";
  const category = payment.category === null ? "" : `, ${pathText(payment.category)}`;

  const merchant =
    payment.merchant === null
      ? payment.labelPattern === null
        ? ""
        : `, label holding ${JSON.stringify(payment.labelPattern)}`
      : `, ${payment.merchant.name}`;

  return `${payment.name}: ${direction} ${named(payment.account)}, ${amount(terms.amount)} ${toleranceText(terms.tolerance, terms.amount.currency)}${category}${merchant}; ${rhythmText(payment.schedule)}.${statusText(payment)}${amountsText(payment)}`;
}

/** The payment a call names, or the refusal with the user's names. */
const foundNamed = (owner: string, input: PlannedInput, action: (typeof ACTIONS)[number]) =>
  Effect.gen(function* () {
    const name = input.name?.trim() ?? "";

    if (name === "") {
      return yield* refused(`${action} needs name: the planned payment, as list gives it.`);
    }

    const { found, names } = yield* plannedPaymentNamed(owner, name);

    if (found === null) {
      const [first] = names;

      return yield* first === undefined
        ? refused("The user has no planned payment yet: create one first.", CREATE_EXAMPLE)
        : refused(
            `No planned payment of the user's is named "${name.slice(0, 80)}". Theirs: ${names.join(", ")}.`,
            { action: "show", name: first },
          );
    }

    return found;
  });

/** An amount the caller writes, in minor units of `currency`, more than nothing. */
const minorOf = (field: string, written: string, currency: string) =>
  readAmount({ field, text: written.trim(), line: 0 }, currency, "decimal-point").pipe(
    Effect.catchTag("InvalidField", () => Effect.succeed(Number.NaN)),
    Effect.flatMap((minor) =>
      Number.isFinite(minor) && minor > 0
        ? Effect.succeed(minor)
        : refused(
            `${field} must be a positive decimal in ${currency}, with a point for decimals ("9.99"), without sign: kind says which way it goes.`,
            CREATE_EXAMPLE,
          ),
    ),
  );

/** "exact", "5%" or an amount. */
function toleranceOf(written: string, currency: string) {
  const text = written.trim();

  if (text.toLowerCase() === "exact") {
    return Effect.succeed<Tolerance>({ kind: "exact" });
  }

  const percent = /^(\d{1,3})\s*%$/.exec(text);

  if (percent?.[1] !== undefined) {
    return Effect.succeed<Tolerance>({ kind: "percent", percent: Number(percent[1]) });
  }

  return minorOf("approx", text, currency).pipe(
    Effect.map((minor): Tolerance => ({ kind: "amount", minor })),
  );
}

/** A day the caller writes, or "none" when `clearable`. */
function endOf(written: string) {
  const text = written.trim();

  if (text.toLowerCase() === "none") {
    return Effect.succeed(null);
  }

  return Schema.is(Day)(text)
    ? Effect.succeed(text)
    : refused(`ends_on is a day, YYYY-MM-DD ("2045-06-10"), or "none" to make it go on.`, {
        action: "edit",
        name: "Home loan",
        ends_on: "2045-06-10",
      });
}

/** The fields a call gives, read into a change of the declaration. */
const changeOf = (
  owner: string,
  input: PlannedInput,
  currency: string,
  kind: "expense" | "income",
) =>
  Effect.gen(function* () {
    const change: { -readonly [K in keyof PlannedChange]: PlannedChange[K] } = {};

    if (input.kind !== undefined) {
      change.kind = input.kind;
    }

    if (input.amount !== undefined) {
      change.amountMinor = yield* minorOf("amount", input.amount, currency);
    }

    if (input.approx !== undefined) {
      change.tolerance = yield* toleranceOf(input.approx, currency);
    }

    if (input.category !== undefined) {
      const written = input.category.trim();

      change.categoryId =
        written.toLowerCase() === "none"
          ? null
          : (yield* namedCategory(owner, written, kind, (other) =>
              call({ action: input.action === "create" ? "create" : "edit", category: other }),
            )).id;
    }

    if (input.merchant !== undefined) {
      const written = input.merchant.trim();

      change.merchantId =
        written.toLowerCase() === "none" ? null : (yield* merchantNamed(owner, written)).id;
    }

    if (input.label !== undefined) {
      const written = input.label.trim();

      change.labelPattern = written.toLowerCase() === "none" ? null : written;
    }

    if (input.rhythm !== undefined) {
      change.rhythm = input.rhythm;
    }

    if (input.every !== undefined) {
      change.every = input.every;
    }

    if (input.day_rule !== undefined) {
      change.dayRule = input.day_rule;
    }

    if (input.shift !== undefined) {
      change.shift = input.shift;
    }

    if (input.starts_on !== undefined) {
      change.startsOn = input.starts_on;
    }

    // One end at most: a day given clears the count, a count clears the day.
    if (input.ends_on !== undefined) {
      change.endsOn = yield* endOf(input.ends_on);
      change.count = null;
    }

    if (input.count !== undefined) {
      change.count = input.count;
      change.endsOn = input.ends_on === undefined ? null : change.endsOn;
    }

    return change;
  });

const REFUSALS = {
  name: `name is 1 to ${MAX_NAME} characters.`,
  name_taken:
    "Another planned payment of the user's has this name: choose another, or edit that one.",
  amount: "amount is a positive decimal.",
  tolerance:
    'approx is "exact", a percentage from 1 to 100 ("5%"), or a positive amount ("20.00").',
  every: `every is 1 to ${MAX_EVERY}.`,
  day_rule: "A weekly one comes on starts_on's weekday: day_rule is start_day.",
  shift: "last_business_day is a business day already: shift is none with it.",
  end: `ends_on is from starts_on on, count from 1 to ${MAX_COUNT}, never both.`,
  account: "The account is gone: list the accounts again.",
  category:
    "The category is not of the payment's kind: choose an expense category for an expense, an income one for an income.",
  ended:
    "This planned payment is ended: it cannot be paused, resumed or ended again. Create another for what comes now.",
  paused: "This planned payment is paused already: resume it first.",
  not_paused: "This planned payment is not paused.",
  day: "That day is before the planned payment starts.",
  no_occurrence:
    "No occurrence of this planned payment falls on that day: show it to see its days, then give one of them.",
  country: "Gousset knows no public holidays for that code: it is an ISO 3166-1 alpha-2 code.",
  currency:
    "That account is in another currency than the planned payment's: the amount (and approx, when it is an amount) are in the account's currency, so give them again in the new one.",
  start:
    "starts_on is after the day this planned payment was paused or ended: choose an earlier day, or create another planned payment.",
  label_pattern: `label is ${MAX_NAME} characters at most.`,
  line: "That line cannot pay this planned payment: it is the user's counted line on the payment's account, money out for an expense, in for an income. Find it with lines.",
  line_taken:
    "That line pays another planned occurrence (unlink it there first) or a loan's instalment (the loan's schedule frees it: accounts schedule).",
  occurrence_paid: "A line paid that occurrence already: unlink it first, then link the other.",
  not_paid: "No line paid that occurrence: there is nothing to unlink.",
  amount_from:
    "amount_from cannot come with a move to an account of another currency: the earlier amounts are in the old one. Move it first (with the new amount), then change the amount from a day.",
  amount_from_unchanged:
    'Nothing would change from amount_from: it is the day a new amount or tolerance takes effect. Send the new amount (or approx) with it, as amount "29.99" with amount_from "2026-04-05", or leave amount_from out.',
} as const;

/** A planned payment found by name a moment before, then gone. */
const NOT_FOUND = {
  PlannedPaymentNotFound: () => refused("This planned payment is gone: list them again."),
  QueryFailed: Effect.die,
};

/** The core's refusals of a write, each with a valid call. */
const refusedWith = (example: Encoded) => ({
  PlannedPaymentRefused: (refusal: PlannedPaymentRefused) =>
    refused(REFUSALS[refusal.reason], example),
  QueryFailed: Effect.die,
});

/** The user's planned payments as the list tells them; the framework pages what is long. */
export function listText(list: PlannedList): string {
  if (list.payments.length === 0) {
    return `The user has no planned payment yet. Declare one with ${call(CREATE_EXAMPLE)}.`;
  }

  return [
    `${list.payments.length} planned payment(s), as of ${list.today}; public holidays of ${list.country}:`,
    ...list.payments.map(({ payment, next }) => {
      const nextText = next === null ? " Nothing to come." : ` Next: ${next.dueOn}.`;

      return `- ${paymentText(payment, termsShown(payment, next))}${nextText}`;
    }),
    `Its occurrences: ${call({ action: "show", name: list.payments[0]?.payment.name ?? "" })}`,
  ].join("\n");
}

function listRun(
  owner: string,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  return plannedPayments(owner).pipe(
    Effect.map(listText),
    Effect.catchTags({ QueryFailed: Effect.die }),
  );
}

function showRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  return Effect.gen(function* () {
    const id = yield* foundNamed(owner, input, "show");

    if (input.from !== undefined && input.to !== undefined) {
      const span = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;

      if (span < 0 || span > MAX_SPAN_DAYS) {
        return yield* refused(
          `from comes before to, and they are ${MAX_SPAN_DAYS} days apart at most.`,
          {
            action: "show",
            name: input.name,
            from: "2026-03-01",
            to: "2026-03-31",
          },
        );
      }
    }

    const span = spanOf(input.from, input.to);

    const shown = yield* showPlannedPayment(owner, id, span);
    const past = shown.occurrences.filter((each) => each.dueOn < shown.today);
    const coming = shown.occurrences.filter((each) => each.dueOn >= shown.today);

    const listed =
      span === undefined ? [...past, ...coming.slice(0, NEXT_SHOWN)] : shown.occurrences;

    const [first] = listed;

    return [
      paymentText(shown.payment),
      `Occurrences from ${shown.from} to ${shown.to}, as of ${shown.today}, public holidays of ${shown.country} (due day: state):`,
      ...(listed.length === 0 ? ["- none"] : listed.map(occurrenceText)),
      first === undefined
        ? `No occurrence here to skip: read another span with ${call({ action: "show", name: shown.payment.name, from: "2026-01-01", to: "2026-12-31" })}.`
        : `Skip one with ${call({ action: "skip", name: shown.payment.name, on: first.dueOn })}.`,
    ].join("\n");
  }).pipe(Effect.catchTags(NOT_FOUND));
}

/** A month's occurrences, what is still to come and each account's end of month (#281). */
function monthRun(
  owner: string,
  input: PlannedInput,
  currency: string,
): Effect.Effect<string, ToolRefusal, AccountStore | PlannedFacts> {
  return Effect.gen(function* () {
    const month = input.month ?? (yield* currentMonth);

    return plannedMonthText(yield* plannedInMonth(owner, month, currency));
  }).pipe(
    Effect.catchTags({
      FutureMonthRefused: (refusal: FutureMonthRefused) =>
        refused(
          `${refusal.month} is to come: month reads up to today's month, ${refusal.current}. A payment's days ahead: show.`,
          { action: "month", month: refusal.current },
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/** The refusal of a merchant's subscription that is not detected, or not the one named. */
function seriesRefused(refusal: SubscriptionSeriesNotFound, merchant: string) {
  const [newest] = refusal.days;

  if (newest === undefined) {
    return Effect.fail(
      new ToolRefusal({
        message: `No subscription of ${merchant.slice(0, 80)}'s is detected today: month subscriptions lists those that can be made planned.`,
        example: `month ${JSON.stringify({ action: "subscriptions" })}`,
      }),
    );
  }

  const which =
    refusal.day === null
      ? `${merchant.slice(0, 80)} has ${refusal.days.length} subscriptions`
      : `No subscription of ${merchant.slice(0, 80)}'s was paid on ${refusal.day}`;

  return refused(
    `${which}: give on, a day one was paid, as month subscriptions writes it (the newest of each: ${refusal.days.join(", ")}).`,
    { action: "create", from_subscription: merchant, on: newest },
  );
}

/**
 * Makes a detected subscription planned (#280): what its series prefills, the fields given over
 * it; the account and the kind are the series'.
 */
function fromSubscriptionRun(
  owner: string,
  input: PlannedInput,
  written: string,
): Effect.Effect<
  string,
  ToolRefusal,
  AccountStore | CategoryStore | Merchants | Subscriptions | UserData
> {
  const example: Encoded = { action: "create", from_subscription: written.trim().slice(0, 80) };

  return Effect.gen(function* () {
    if (input.account !== undefined || input.kind !== undefined) {
      return yield* refused(
        "from_subscription takes the account and the kind from the series: leave them out, and edit the planned payment afterwards to change them.",
        example,
      );
    }

    const merchant = yield* merchantNamed(owner, written);
    const day = input.on ?? null;

    const toPlan = yield* subscriptionToPlan(owner, merchant.id, day).pipe(
      Effect.catchTags({
        SubscriptionSeriesNotFound: (refusal) => seriesRefused(refusal, merchant.name),
      }),
    );

    const change = yield* changeOf(owner, input, toPlan.account.currency, "expense");
    const name = input.name?.trim() ?? toPlan.declaration.name;

    const planned = yield* makeSubscriptionPlanned(owner, merchant.id, day, {
      ...change,
      name,
    }).pipe(
      Effect.catchTags({
        SubscriptionSeriesNotFound: (refusal) => seriesRefused(refusal, merchant.name),
      }),
    );

    const past = call({ action: "show", name, from: planned.declaration.startsOn });

    return yield* shownAfter(
      owner,
      name,
      `is declared from ${merchant.name}'s subscription: the series' past lines pay its occurrences, and month subscriptions no longer lists it. Its past occurrences: ${past}`,
    );
  }).pipe(
    Effect.catchTags(refusedWith({ ...example, name: `${written.trim().slice(0, 60)} - planned` })),
  );
}

function createRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<
  string,
  ToolRefusal,
  AccountStore | CategoryStore | Merchants | Subscriptions | UserData
> {
  if (input.from_subscription !== undefined) {
    return fromSubscriptionRun(owner, input, input.from_subscription);
  }

  return Effect.gen(function* () {
    const missing = (["name", "account", "kind", "amount", "rhythm", "starts_on"] as const).filter(
      (field) => input[field] === undefined,
    );

    if (missing.length > 0 || input.kind === undefined || input.starts_on === undefined) {
      return yield* refused(
        `create needs ${missing.join(", ")}: name, account, kind, amount, rhythm and starts_on.`,
        CREATE_EXAMPLE,
      );
    }

    const found = yield* accountToWrite(owner, input.account ?? "", input.institution, (one) =>
      call({ ...CREATE_EXAMPLE, account: one.name, institution: one.institution ?? undefined }),
    );

    const change = yield* changeOf(owner, input, found.currency, input.kind);

    yield* createPlannedPayment(owner, {
      name: input.name ?? "",
      accountId: found.id,
      kind: input.kind,
      amountMinor: change.amountMinor ?? 0,
      tolerance: change.tolerance ?? { kind: "exact" },
      categoryId: change.categoryId ?? null,
      merchantId: change.merchantId ?? null,
      labelPattern: change.labelPattern ?? null,
      rhythm: change.rhythm ?? "monthly",
      every: change.every ?? 1,
      dayRule: change.dayRule ?? "start_day",
      shift: change.shift ?? "none",
      startsOn: input.starts_on,
      endsOn: change.endsOn ?? null,
      count: change.count ?? null,
    });

    return yield* shownAfter(owner, input.name?.trim() ?? "", "is declared");
  }).pipe(Effect.catchTags(refusedWith(CREATE_EXAMPLE)));
}

/** What a write answers: what it did, and the payment's occurrences now. */
const shownAfter = (owner: string, name: string, done: string) =>
  Effect.gen(function* () {
    const shown = yield* showRun(owner, { action: "show", name });

    return `"${name}" ${done}.\n${shown}`;
  });

function editRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  // With the account the call names, so that a move to another currency is shown with its amount.
  const retry: Encoded =
    input.account === undefined
      ? { action: "edit", name: input.name ?? "", amount: "9.99", amount_from: input.amount_from }
      : { action: "edit", name: input.name ?? "", account: input.account, amount: "9.99" };

  return Effect.gen(function* () {
    const id = yield* foundNamed(owner, input, "edit");
    const current = yield* showPlannedPayment(owner, id);

    const account =
      input.account === undefined
        ? current.payment.account
        : yield* accountToWrite(owner, input.account, input.institution, (one) =>
            call({ ...retry, account: one.name, institution: one.institution ?? undefined }),
          );

    const kind = input.kind ?? current.payment.kind;
    const change = yield* changeOf(owner, input, account.currency, kind);
    const name = input.rename?.trim() ?? current.payment.name;

    yield* editPlannedPayment(
      owner,
      id,
      { ...change, accountId: account.id, name },
      input.amount_from,
    );

    return yield* shownAfter(owner, name, "is changed");
  }).pipe(Effect.catchTags({ ...NOT_FOUND, ...refusedWith(retry) }));
}

function stateRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  const name = input.name ?? "";

  return Effect.gen(function* () {
    const id = yield* foundNamed(owner, input, input.action);

    switch (input.action) {
      case "pause": {
        const since = yield* pausePlannedPayment(owner, id, input.on);

        return yield* shownAfter(
          owner,
          name,
          `is paused from ${since}: nothing is expected until it is resumed`,
        );
      }

      case "resume": {
        const skipped = yield* resumePlannedPayment(owner, id);

        const covered =
          skipped.length === 0
            ? ""
            : `; the occurrences of the pause are skipped: ${skipped.join(", ")}`;

        return yield* shownAfter(owner, name, `is resumed${covered}`);
      }

      case "end": {
        const { on, skipped } = yield* endPlannedPayment(owner, id, input.on);

        const covered =
          skipped.length === 0
            ? ""
            : `; the occurrences of its pause are skipped: ${skipped.join(", ")}`;

        return yield* shownAfter(
          owner,
          name,
          `is ended on ${on}: nothing after it, its past occurrences kept${covered}`,
        );
      }

      default: {
        if (input.on === undefined) {
          return yield* refused(
            `${input.action} needs on: the occurrence's day, as show gives it.`,
            {
              action: "show",
              name,
            },
          );
        }

        const skip = input.action === "skip";
        const occurrence = yield* skipOccurrence(owner, id, input.on, skip);

        return yield* shownAfter(
          owner,
          name,
          skip
            ? `will not be expected on ${occurrence.dueOn}`
            : `is expected again on ${occurrence.dueOn}`,
        );
      }
    }
  }).pipe(Effect.catchTags({ ...NOT_FOUND, ...refusedWith({ action: "show", name }) }));
}

/** The lines a deletion frees named in the result, at most. */
const FREED_SHOWN = 20;

/** A planned payment deleted, and the lines it paid, freed (#531). */
function deleteRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  const name = input.name ?? "";

  return Effect.gen(function* () {
    const id = yield* foundNamed(owner, input, "delete");
    const deleted = yield* deletePlannedPayment(owner, id);
    const { lines } = deleted;

    if (lines.length === 0) {
      return `Deleted the planned payment ${deleted.name}: no line was linked to it.`;
    }

    const shown = lines
      .slice(0, FREED_SHOWN)
      .map(
        (line) =>
          `- ${line.bookedOn}, ${amount(line.amount)}, ${JSON.stringify(line.label)} (line: ${line.id})`,
      );

    const more = lines.length > FREED_SHOWN ? [`- and ${lines.length - FREED_SHOWN} more`] : [];

    return [
      `Deleted the planned payment ${deleted.name}. ${lines.length} line(s) it paid are freed: they stay as they are, no longer marked as paying it, and a payment declared on them takes them at its next import, create or edit:`,
      ...shown,
      ...more,
    ].join("\n");
  }).pipe(Effect.catchTags({ ...NOT_FOUND, ...refusedWith({ action: "show", name }) }));
}

/** A line's handle in the form `lines` gives it, invented, for the calls the errors suggest. */
const LINE_HANDLE_EXAMPLE = "0b0c1f1e-5d0a-4c3e-9a47-2f6f8f3c9d11";

function linkRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  // A call that can be made as it stands: the user's own words where they gave some.
  const name = input.name ?? "Phone - Mobileco";
  const on = input.on ?? "2026-03-01";
  const link: Encoded = { action: "link", name, on, line: input.line ?? LINE_HANDLE_EXAMPLE };
  const example: Encoded = input.action === "link" ? link : { action: "unlink", name, on };

  return Effect.gen(function* () {
    const missing = [
      input.on === undefined ? "on (the occurrence's day, as show gives it)" : null,
      input.action === "link" && input.line === undefined
        ? "line (the line's handle, as lines gives it)"
        : null,
    ].filter((field) => field !== null);

    if (input.on === undefined || missing.length > 0) {
      return yield* refused(`${input.action} needs ${missing.join(" and ")}.`, example);
    }

    const id = yield* foundNamed(owner, input, input.action);

    if (input.action === "link") {
      const linked = yield* linkOccurrence(owner, id, input.on, input.line?.trim() ?? "");

      return yield* shownAfter(
        owner,
        name,
        `is paid on ${linked.occurrence.dueOn} by the line linked`,
      );
    }

    const unlinked = yield* unlinkOccurrence(owner, id, input.on);

    return yield* shownAfter(
      owner,
      name,
      `is no longer paid on ${unlinked.occurrence.dueOn}: the line ${unlinked.lineId} is unlinked and never linked to it again by itself`,
    );
  }).pipe(Effect.catchTags({ ...NOT_FOUND, ...refusedWith(example) }));
}

function countryRun(
  owner: string,
  input: PlannedInput,
): Effect.Effect<string, ToolRefusal, AccountStore | CategoryStore | Merchants | UserData> {
  if (input.action === "country") {
    return holidayCountry(owner).pipe(
      Effect.map(
        (country) =>
          `Planned payments move off the public holidays of ${country}. Change it with ${call({ action: "set_country", country: "BE" })}.`,
      ),
      Effect.catchTags({ QueryFailed: Effect.die }),
    );
  }

  const country = input.country?.trim().toUpperCase() ?? "";

  return setHolidayCountry(owner, country).pipe(
    Effect.map((kept) => `Planned payments now move off the public holidays of ${kept}.`),
    Effect.catchTags({
      // Its only refusal: a code unknown, answered with every code known.
      PlannedPaymentRefused: () =>
        Effect.flatMap(holidayCountries, (known) =>
          refused(`${REFUSALS.country} One of: ${known.join(", ")}.`, {
            action: "set_country",
            country: "FR",
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * The planned family (docs/mcp.md, "Tools"; #278): the payments the user declares in advance, and
 * their occurrences computed on read.
 */
export const plannedTool = defineTool<
  PlannedInput,
  Encoded,
  AccountStore | CategoryStore | Merchants | PlannedFacts | Subscriptions | UserData
>({
  name: "planned",
  title: "Planned payments",
  description: DESCRIPTION,
  // A repeat of a write finds it done (paused, ended, skipped) or refused: nothing more changes.
  idempotent: false,
  input: PlannedInput,
  example: LIST,
  access: {
    list: "read",
    show: "read",
    month: "read",
    create: "write",
    edit: "write",
    pause: "write",
    resume: "write",
    end: "write",
    skip: "write",
    unskip: "write",
    link: "write",
    unlink: "write",
    delete: "write",
    country: "read",
    set_country: "write",
  },
  help: {
    actions: {
      list: {
        line: "every planned payment, its amount, rhythm and next occurrence (reads).",
        example: LIST,
      },
      show: {
        line: "one planned payment and its occurrences with their state (reads).",
        detail: `\`show\`: one, and its occurrences from the month's start (or \`from\` to \`to\`) with their state: to come, paid (the line that paid it), paid with the amount changed, late (its window passed with no line), skipped, paused.

From the first day of the current month, the past ones and the next ${NEXT_SHOWN} to come; with from and to (${MAX_SPAN_DAYS} days apart at most), every occurrence due between them; with from alone, the year after it, with to alone, a year before to. A due day is the occurrence's own day moved off a weekend or a holiday as the payment declares; both are given when they differ. States: to come (until its window has passed: 2 days around its due day weekly, 7 monthly, 15 yearly), paid (the line that paid it: its amount, day, label and handle), paid, amount changed (an approximate amount matched, or a line linked by hand, of another amount: the difference), late (its window passed with no line), skipped, paused. A line paid wins over a skip or a pause.

Examples: {"action":"show","name":"Phone - Mobileco"}`,
        example: { action: "show", name: "Phone - Mobileco", from: "2026-03-01", to: "2026-03-31" },
      },
      month: {
        line: "a month's occurrences with their state, what is still to come, each account's end of month (reads).",
        detail:
          "`month` (month, the current one if left out): every occurrence due in it with its state, and the loans' instalments from their schedule; what is still to come, and each available account's expected end of month.\n\nEvery occurrence due in the month (the current one if month is left out; a month to come is refused: show reads a payment's days ahead), by due day, with its state as show gives it, and the instalments of loans with an amortization schedule (accounts schedule), read from it: paid by the line it matched, to come until 5 days after its day, late after. Still to come: the occurrences to come only, incomes and expenses apart, other currencies apart, never converted; a late one is flagged by month summary, never counted, since it may never come. In today's month, each available account (current or card), and any other with something to come, gives its balance today and its expected end of month: that balance plus what is still to come on it. A loan's instalment counts in the expenses but on no account: its schedule does not say which pays it. A subscription made planned (create with from_subscription) is month subscriptions' no more: it shows here alone.",
        example: { action: "month", month: "2026-03" },
      },
      create: {
        line: "declares a planned payment (writes).",
        detail: `\`create\` needs name, account, kind, amount, rhythm, starts_on (or from_subscription, a merchant of \`month\` subscriptions); optional approx (exact, "5%", "20.00"), category, merchant (or label, a text the line's label contains), every, day_rule, shift, and ends_on or count (neither: it goes on).

A day: day_rule start_day is starts_on's day of the month, held to a shorter month's last (a 31st is 30 April, 02-29 is 02-28 in a common year), or its weekday weekly; last_day; last_business_day. shift moves a weekend or a public holiday to the business day before or after.

Needs name (unique), account, kind, amount, rhythm, starts_on. approx: "exact" (default), "5%" or "20.00". every: 1 to ${MAX_EVERY} (every 3 months: rhythm monthly, every 3). day_rule start_day takes starts_on's day of the month, held to a shorter month's last day, or its weekday when weekly; last_day; last_business_day (never weekly, never with a shift). Yearly comes in starts_on's month. End: ends_on, or count (1 to ${MAX_COUNT}), or neither.

Example: {"action":"create","name":"Salary - Example Corp","account":"Everyday account","kind":"income","amount":"2150","approx":"5%","rhythm":"monthly","day_rule":"last_business_day","starts_on":"2026-01-31"}

${fieldsHelp(["kind", "amount", "approx", "category", "merchant", "label", "every", "day_rule", "shift", "count"])}`,
        example: {
          action: "create",
          name: "Car insurance",
          account: "Everyday account",
          kind: "expense",
          amount: "640.00",
          approx: "5%",
          rhythm: "yearly",
          starts_on: "2024-03-15",
          shift: "after",
        },
      },
      edit: {
        line: "changes the fields given of a planned payment (writes).",
        detail:
          '`edit` changes the fields given (rename for the name); amount_from: a new price from a day.\n\nrename changes its name; category and merchant take "none" to clear; ends_on "none" makes it go on; a count clears ends_on, an ends_on clears the count. Its occurrences follow at once: they are computed, never stored. Moving it to an account of another currency needs the new amount (and approx when it is an amount), which are in that currency: a call without them is refused. Changing the first day, the rhythm, every or day_rule drops the skips that fall on no occurrence of the new days (a skip that still does stays); an end or a shift drops none. starts_on cannot come after the day it was paused or ended. amount and approx change every occurrence\'s of the latest amount, the earlier amounts kept; with amount_from, from that day only (help about amount_from).\n\n' +
          fieldsHelp([
            "kind",
            "amount",
            "approx",
            "category",
            "merchant",
            "label",
            "every",
            "day_rule",
            "shift",
            "count",
          ]),
        example: { action: "edit", name: "Home loan", ends_on: "2045-06-10" },
      },
      pause: {
        line: "stops expecting it from on, today by default (writes).",
        detail: "`pause` (from on, today by default) stops expecting it",
        example: { action: "pause", name: "Phone - Mobileco" },
      },
      resume: {
        line: "expects it again from today; the occurrences of the pause are skipped (writes).",
        detail: "`resume` expects it again from today, the occurrences of the pause skipped.",
        example: { action: "resume", name: "Phone - Mobileco" },
      },
      end: {
        line: "ends it on on, today by default; its past occurrences stay (writes).",
        detail:
          "`end` (on, today by default) keeps its past occurrences, ends it for good.\n\nA pause ends with it: the occurrences it covered, up to on, are skipped (the result lists them), so that they never come back late. Nothing after on is expected.",
        example: { action: "end", name: "Phone - Mobileco", on: "2026-06-30" },
      },
      skip: {
        line: "says an occurrence will not come, by its day (writes).",
        detail: "`skip` and `unskip`: an occurrence, by its day.",
        example: { action: "skip", name: "Phone - Mobileco", on: "2026-08-01" },
      },
      unskip: {
        line: "expects a skipped occurrence again (writes).",
        detail: "`skip` and `unskip`: an occurrence, by its day.",
        example: { action: "unskip", name: "Phone - Mobileco", on: "2026-08-01" },
      },
      link: {
        line: "links a line to an occurrence by hand: it is paid (writes).",
        detail:
          "Each import, a create and an edit link the lines that pay an occurrence: its account, amount, merchant or label, near its day. `link` a line by hand (on, line), `unlink` it (on): never linked again by itself.\n\non: the occurrence's day, as show gives it; line: the line's handle, as lines gives it (lines {\"action\":\"list\"}). The line is a counted line of the payment's account, money out for an expense, in for an income, paying no other occurrence nor a loan's instalment; any amount or day: the user knows. An occurrence paid already is refused: unlink it first. The line takes the payment's category unless the user or a rule classified it. Lines are matched by themselves at each import, at a create and at an edit: on the payment's account, of its amount within approx (exact: to the cent), its merchant's (with no merchant, a label holding label), within the window around the due day; of two lines, the nearest day, then the nearest amount, and no guess on a tie.\n\n" +
          fieldsHelp(["line"]),
        example: {
          action: "link",
          name: "Phone - Mobileco",
          on: "2026-03-01",
          line: "0190a7f0-0000-7000-8000-000000000001",
        },
      },
      unlink: {
        line: "unlinks the line that paid an occurrence; never matched to it again (writes).",
        detail:
          "Each import, a create and an edit link the lines that pay an occurrence: its account, amount, merchant or label, near its day. `link` a line by hand (on, line), `unlink` it (on): never linked again by itself.\n\nThe occurrence is to come again, or late once its window has passed; the line goes back to the category its defaults give it, and no import or edit links it to this payment again (link it by hand to take that back).",
        example: { action: "unlink", name: "Phone - Mobileco", on: "2026-03-01" },
      },
      delete: {
        line: "deletes a planned payment for good, only on the user's word (writes).",
        detail:
          "`delete`, only on the user's word, removes one for good, any state; the lines that paid it stay, paid by none.\n\nAny state: active, paused or ended. Its skips, earlier amounts and refused lines go with it; no line, entry or category changes, and the lines that paid it are paid by none (never matched again to it, free for another payment). The result names them. To keep its past occurrences, end it instead.",
        example: { action: "delete", name: "Phone - Mobileco" },
      },
      country: {
        line: "the country whose public holidays move the days (reads).",
        detail:
          "Public holidays are those of the user's country (France by default): `country` reads it, `set_country` changes it.",
        example: { action: "country" },
      },
      set_country: {
        line: "changes that country, an ISO 3166-1 alpha-2 code (writes).",
        detail:
          "Public holidays are those of the user's country (France by default): `country` reads it, `set_country` changes it.\n\nAs FR, BE, DE or GB: a code whose holidays Gousset does not know is refused with every code it knows.",
        example: { action: "set_country", country: "BE" },
      },
    },
    fields: {
      ...FIELD_TEXT,
      amount_from: `edit: the day amount and approx take effect, YYYY-MM-DD; the occurrences whose own day is before it keep the amount they had, and the lines that paid them stay theirs; from it on, the new amount is expected and matched (a late occurrence of the new price is paid at once). Without it, amount and approx correct the latest amount: its occurrences' lines that no longer fit are unlinked, those of earlier amounts stay. A day an occurrence is due (moved off a weekend or a holiday) names that occurrence; any other day that is no occurrence's own: from the first own day after it. On or before starts_on: every occurrence. A second change on the same day replaces the first; a change before a later one replaces it too: the new amount holds from the day given on. show and list give each amount with its day ("Amounts: 24.99 EUR exact from 2023-01-05, 29.99 EUR exact from 2026-04-05"). Send amount or approx with it: without them, or with those already expected from that day, it is refused. Refused with a move to an account of another currency. Example: ${call({ action: "edit", name: "Internet - Netco", amount: "29.99", amount_from: "2026-04-05" })}`,
      from_subscription: `create: a merchant whose subscription month subscriptions detects today, made a planned payment from its series: named after the merchant (or name), an expense on the account its newest payment came from, of its price (the new one after a rise), exact when every payment was the same, else approx within the largest gap between a payment and that price; its rhythm, from its first payment on the next expected day's date, with no end. account and kind are refused with it (edit afterwards); the other fields of create, given, replace what it prefills. The series' past lines pay its occurrences at once, and month subscriptions no longer lists it: it shows once, in planned. A merchant with several subscriptions needs on, a day one was paid. Example: ${call({ action: "create", from_subscription: "Mobileco", name: "Phone - Mobileco" })}`,
    },
  },
  run: (input, caller) => {
    switch (input.action) {
      case "list": {
        return listRun(caller.userId);
      }

      case "show": {
        return showRun(caller.userId, input);
      }

      case "month": {
        return monthRun(caller.userId, input, benchmarkCurrency(caller));
      }

      case "create": {
        return createRun(caller.userId, input);
      }

      case "edit": {
        return editRun(caller.userId, input);
      }

      case "pause":
      case "resume":
      case "end":
      case "skip":
      case "unskip": {
        return stateRun(caller.userId, input);
      }

      case "link":
      case "unlink": {
        return linkRun(caller.userId, input);
      }

      case "delete": {
        return deleteRun(caller.userId, input);
      }

      case "country":
      case "set_country": {
        return countryRun(caller.userId, input);
      }
    }
  },
});
