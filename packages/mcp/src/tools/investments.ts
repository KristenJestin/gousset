import {
  Month,
  STALE_AFTER_DAYS,
  accountNamed,
  accountTotal,
  correctInvestmentOperation,
  deleteHandPrice,
  deleteInvestmentOperation,
  enterHandPrice,
  enterInvestmentOperation,
  investmentAccounts,
  investmentHistories,
  investmentOperationOn,
  investmentOperations,
  investmentPosition,
  investmentPositionByIsin,
  investmentsOverview,
  lastDayOf,
  parseIsin,
  periodBetween,
  today,
} from "@gousset/core";
import type {
  AccountRecord,
  AccountStore,
  Annualised,
  Flow,
  Gain,
  HandPriceRefused,
  HistoryPoint,
  HandPrices,
  InvalidIsin,
  InvalidQuantity,
  InvestmentAccount,
  Investments,
  InvestmentsOverview,
  Money,
  NoAccountGain,
  NoPositionGain,
  NoRate,
  NoValue,
  NotAnInvestmentAccount,
  OperationInput,
  OperationMonth,
  OperationPage,
  OperationRead,
  OperationRefused,
  OverallReturns,
  Period,
  PositionDetail,
  PositionRead,
  SecurityRead,
  TotalMissing,
  ValueHistory,
} from "@gousset/core";
import { Day, choiceOf } from "@gousset/core/account-values";
import { readAmount } from "@gousset/import";
import { Effect, Result, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import { CHOICE_NAMES, amount, envelopeText, named } from "./accounts";

// The investments family (#250; docs/mcp.md, "Tools"): an investment account's positions and
// operations, read and written through `@gousset/core` as the investments page does; each
// position's value at its latest price, and the prices entered by hand (#251); the net
// contributions, gain and annualised return of each account and position, and over all accounts of
// a currency (#252), as the core computes them; each account's value over time with what was
// put in beneath it, and those of all accounts of a currency (#399), as its chart draws them.

/** The operations `show` gives a page when none are asked for, and the most it gives. */
const DEFAULT_OPERATIONS = 20;
const MAX_OPERATIONS = 100;

/** The days `history` gives a page when none are asked for: as many as the most. */
const DEFAULT_DAYS = MAX_OPERATIONS;

const KINDS = ["deposit", "withdrawal", "purchase", "sale", "dividend", "fee"] as const;

/** What each field's description said before it shrank to what a call needs (#547): the help has it, word for word. */
const FIELD_HELP = {
  account: "An investment account's name, as list writes it (any case).",
  isin: "show: one position. add_operation, edit_operation: the security of a purchase, a sale, a dividend (a fee may name one). enter_price, delete_price: the security priced.",
  limit: `show: operations a page, ${DEFAULT_OPERATIONS} by default; history: days a page, ${DEFAULT_DAYS} by default. 1 to ${MAX_OPERATIONS}.`,
  amount: "The cash moved, signed, fees included, a decimal in the account's currency.",
  paid_by:
    'deposit: "employer" for what an employer paid in (a PER), an income, never a transfer; "user" by default.',
  quantity: 'purchase, sale: units, a decimal ("2.9791").',
  unit_price:
    "purchase, sale: one unit's price, a decimal. enter_price: in the security's currency.",
};

const InvestmentsInput = Schema.Struct({
  action: Schema.Literals([
    "list",
    "show",
    "history",
    "add_operation",
    "edit_operation",
    "delete_operation",
    "enter_price",
    "delete_price",
  ]).annotate({ description: "See the description." }),
  account: Schema.optional(
    Schema.String.annotate({
      description: "As list writes it.",
    }),
  ),
  institution: Schema.optional(
    Schema.String.annotate({ description: "Its bank, when two accounts share the name." }),
  ),
  isin: Schema.optional(
    Schema.String.annotate({
      description: "The security.",
    }),
  ),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_OPERATIONS })).annotate({
      description: `show, history: a page's size, 1 to ${MAX_OPERATIONS}.`,
    }),
  ),
  after: Schema.optional(
    Schema.String.annotate({
      description: "show, history: only as the result's next call gives it.",
    }),
  ),
  month: Schema.optional(Month.annotate({ description: "show: YYYY-MM." })),
  operation: Schema.optional(
    Schema.String.annotate({
      description: "edit_operation, delete_operation: its handle, as show gives it.",
    }),
  ),
  kind: Schema.optional(Schema.Literals(KINDS)),
  day: Schema.optional(
    Day.annotate({ description: "The trade's or the price's day, YYYY-MM-DD." }),
  ),
  amount: Schema.optional(
    Schema.String.annotate({
      description: "The cash moved, signed, fees included.",
    }),
  ),
  fees: Schema.optional(
    Schema.String.annotate({ description: 'Fees, or a dividend\'s tax withheld; "0" by default.' }),
  ),
  paid_by: Schema.optional(
    Schema.Literals(["user", "employer"]).annotate({
      description: 'deposit: "employer" for what an employer paid in (a PER).',
    }),
  ),
  quantity: Schema.optional(Schema.String.annotate({ description: "purchase, sale: units." })),
  unit_price: Schema.optional(
    Schema.String.annotate({
      description: "purchase, sale, enter_price: one unit's price.",
    }),
  ),
  security_name: Schema.optional(
    Schema.String.annotate({ description: "A security not known yet: its name." }),
  ),
});

type InvestmentsInput = typeof InvestmentsInput.Type;

type Encoded = typeof InvestmentsInput.Encoded;

/** A valid purchase: 2.9791 units at 112.4519 EUR are 335.00 EUR, and 0.99 EUR of fees. */
const PURCHASE_EXAMPLE: Encoded = {
  action: "add_operation",
  account: "Northbank PEA",
  kind: "purchase",
  day: "2026-10-14",
  isin: "XX0000000002",
  quantity: "2.9791",
  unit_price: "112.4519",
  fees: "0.99",
  amount: "-335.99",
};

/** A valid price entered by hand: one unit's, in the security's currency, on a day up to today. */
const PRICE_EXAMPLE: Encoded = {
  action: "enter_price",
  isin: "XX0000000002",
  day: "2026-11-27",
  unit_price: "116.40",
};

/** The sentences of the description that moved to the help (#547), each word for word. */
const INTRO_HELP =
  "The user's investments: each investment account (PEA, life insurance, securities account), its positions by ISIN, at cost and at value, and their operations.";

const VALUE_HELP = `At cost is what was paid, fees included. The value is the units at the latest price, in the security's currency, with the price's day, fetched daily or entered by hand, stale past ${STALE_AFTER_DAYS} days; without a price, the result says why.`;

const RETURNS_HELP =
  "Net contributions (what came from the user's pocket, less what went back), gain (value less what the user and the employer put in, realised and latent apart, with its percent) and annualised money-weighted return, per account, per position and over all accounts of a currency; an account kept by a noted balance is worth its latest one, its figures as of that day, its gain not split; a figure that cannot be sure is left out and the result says why (no price, another currency, earlier operations missing, no balance noted yet, under a year of history for the return).";

const LIST_HELP =
  "`list`: every investment account with its envelope (its cap, the room left under it, its key date and how far off) and cash, its open positions (security, ISIN, units, average cost, cost, value, returns; incomplete when more was sold than held), its total when every position is valued in its currency, its net contributions by year, gain and return.";

const SHOW_HELP = `\`show\` with \`account\`: its envelope and returns, then its operations, newest first, ${DEFAULT_OPERATIONS} a page (\`limit\`; the result writes the next call); with \`isin\`, alone or with \`account\`, one position, its returns and its operations.`;

const HISTORY_HELP = `\`history\` with \`account\`: its value over time and what was put in beneath it, newest first, ${DEFAULT_DAYS} days a page; without, over all accounts of each currency, the days of a page shared among them.`;

const USE_HELP =
  "Use it for \"what do I hold, what did it cost, what is it worth, what did I put in and gain?\"; `accounts` for every account's balance, `lines` for other accounts' lines, `imports` to bring in a broker's operations file.";

const WRITES_HELP = "Writes need a connection allowed to write.";

const ADD_HELP =
  "`add_operation` enters one by hand on an investment account kept by its lines; not idempotent: a repeat adds a second.";

const EDIT_HELP =
  "`edit_operation` corrects one, by its `operation` handle from `show` and its `account`, given whole as for add.";

const DELETE_HELP = "`delete_operation` deletes one and its cash line.";

const PAIRED_HELP = "A deposit or a withdrawal is paired at once with its only transfer candidate.";

const ENTER_PRICE_HELP =
  "`enter_price` enters a price by hand: `isin`, a `day` up to today, `unit_price` in the security's currency; it replaces that day's and values the position whatever it lacked.";

const DELETE_PRICE_HELP = "`delete_price` deletes one, by `isin` and `day`.";

const AMOUNT_HELP =
  "`amount` is the cash the operation moved, signed, fees included: negative for a purchase, a fee or a withdrawal, positive for a sale, a dividend or a deposit. A purchase and a sale need `isin`, `quantity` and `unit_price` (decimal strings, a point for decimals), a dividend `isin`; a dividend's `fees` is its tax withheld.";

const REFUSED_HELP =
  "Refused, saying what to do: a wrong sign, an ISIN whose check digit fails, a quantity of zero, an account that is no investment or is kept by a noted balance, a price of zero or a day after today.";

const EXAMPLES_HELP = `Example, a purchase of 2.9791 units at 112.4519 with 0.99 of fees: ${JSON.stringify(PURCHASE_EXAMPLE)}; a price entered by hand: ${JSON.stringify(PRICE_EXAMPLE)}`;

/** The fields' old descriptions, as help reads them for an action. */
const fieldsHelp = (names: ReadonlyArray<keyof typeof FIELD_HELP>) =>
  names.map((name) => `${name}: ${FIELD_HELP[name]}`).join("\n");

const DESCRIPTION = `The user's investments: each investment account (PEA, life insurance, PER, securities account), its positions by ISIN at cost and at value, its operations and returns. \`list\`: every account with its open positions, net contributions, gain and return. \`show\` with \`account\`: its operations, newest first; with \`isin\`, one position. \`history\`: its value over time, or all accounts' by currency.

Use it for "what do I hold, what is it worth, what did I put in and gain?"; \`accounts\` for balances, \`lines\` for other accounts' lines, \`imports\` for a broker's file.

Writes need the write scope: \`add_operation\` (not idempotent: a repeat adds a second), \`edit_operation\` (its \`operation\` handle from \`show\`, given whole), \`delete_operation\`, \`enter_price\` (\`isin\`, \`day\`, \`unit_price\`), \`delete_price\` (\`isin\`, \`day\`). \`amount\` is the cash moved, signed, fees included: negative for a purchase, a fee or a withdrawal, positive otherwise. A purchase or a sale needs \`isin\`, \`quantity\`, \`unit_price\`. Refused, saying what to do: a wrong sign, an ISIN whose check digit fails, an account that is no investment or is kept by a noted balance.

A purchase: ${JSON.stringify(PURCHASE_EXAMPLE)}. Detail and fields: {"action":"help","about":"add_operation"}.`;

const call = (input: Encoded) => `investments ${JSON.stringify(input)}`;

const LIST: Encoded = { action: "list" };

const refuse = (message: string, example: Encoded) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

type Named = { readonly name: string; readonly institution: string | null };

/** The name and institution a call names an account by. */
const namedBy = (account: Named) => ({
  account: account.name,
  institution: account.institution ?? undefined,
});

/** A security as results name it: `World Index ETF (XX0000000002)`. */
const securityText = (security: SecurityRead) =>
  security.isin === null ? security.name : `${security.name} (${security.isin})`;

/** `3.9791 units, average cost 112.0857 EUR, cost 445.99 EUR`, and why it may be incomplete. */
function costText(position: PositionRead): string {
  const average =
    position.averageCost === null
      ? ""
      : `, average cost ${position.averageCost.value} ${position.averageCost.currency}`;

  const incomplete = position.incomplete
    ? "; incomplete: more was sold than held, earlier operations are missing"
    : "";

  return `${position.quantity} units${average}, cost ${amount(position.cost)}${incomplete}`;
}

/** Why a position has no value, as the core says it (docs/data-model.md, "A position's value"). */
function noValueText(missing: NoValue, security: SecurityRead): string {
  switch (missing.none) {
    case "fetchingOff": {
      return "prices are not fetched on this installation";
    }

    case "noSymbol": {
      return "the price source has no symbol for its ISIN";
    }

    case "otherCurrency": {
      return `the source quotes it in ${missing.currency}, not ${security.currency}`;
    }

    case "fetchFailed": {
      return "its last price fetch failed";
    }

    case "noPriceYet": {
      return "no price fetched yet";
    }
  }
}

/** `Value 463.17 EUR at 116.4 EUR on 2026-11-20, fetched`, or why it has none and the way to one. */
function valueText(position: PositionRead): string {
  const { value } = position;

  if ("none" in value) {
    return `No value: ${noValueText(value, position.security)}; a price entered by hand (enter_price) values it`;
  }

  const origin = value.origin === "entered" ? "entered by hand" : "fetched";
  const stale = value.stale ? `, stale: over ${STALE_AFTER_DAYS} days old` : "";

  return `Value ${amount(value.value)} at ${value.price.value} ${value.price.currency} on ${value.day}, ${origin}${stale}`;
}

/** A fraction as a percent with two decimals: `9.87%`. */
const percentText = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

/** `gain 17.18 EUR (3.85%): realised 0.00 EUR, latent 17.18 EUR` (#252). */
function gainText(gain: Gain): string {
  const percent =
    gain.percent === null ? ", nothing net put in" : ` (${percentText(gain.percent)})`;

  const parts =
    gain.realised === null || gain.latent === null
      ? ", not split into realised and latent"
      : `: realised ${amount(gain.realised)}, latent ${amount(gain.latent)}`;

  return `gain ${amount(gain.total)}${percent}${parts}`;
}

/** Why no annualised return is told (docs/data-model.md, "Gain and return"). */
function noRateText(why: NoRate): string {
  switch (why.none) {
    case "nothingPaidIn": {
      return "nothing paid in";
    }

    case "tooShort": {
      return `under a year, from ${why.from} to ${why.to}`;
    }

    case "noSingleRate": {
      return "no single rate fits the money put in and taken back";
    }
  }
}

/** `annualised return 2.79% a year`, or why none is told. */
function annualisedText(annualised: Annualised): string {
  if ("rate" in annualised) {
    return `annualised return ${percentText(annualised.rate)} a year`;
  }

  return `no annualised return: ${noRateText(annualised)}`;
}

/** Why a position's gain is not told, in an account of `currency`. */
function noPositionGainText(why: NoPositionGain, currency: string): string {
  switch (why.none) {
    case "incomplete": {
      return "its earlier operations are missing";
    }

    case "noPrice": {
      return "it has no price";
    }

    case "otherCurrency": {
      return `it is valued in ${why.currency}, not in the account's ${currency}`;
    }
  }
}

/** `Net invested 445.99 EUR; gain …; annualised …`, or why its gain is not told. */
function positionReturnsText(position: PositionRead): string {
  const { invested, figures } = position.returns;

  if ("none" in figures) {
    return `Net invested ${amount(invested)}; no gain nor return: ${noPositionGainText(figures, invested.currency)}`;
  }

  return `Net invested ${amount(invested)}; ${gainText(figures.gain)}; ${annualisedText(figures.annualised)}`;
}

/**
 * A position's row: its security, at cost, at value with its share of the account's value once
 * that is known (#511, as the page's bar says it), and its returns.
 */
function positionLine(position: PositionRead, worth?: Money): string {
  const { value } = position;

  const share =
    worth === undefined || worth.minor <= 0 || "none" in value
      ? ""
      : `, ${percentText(value.value.minor / worth.minor)} of the account's value`;

  return `- ${securityText(position.security)}: ${costText(position)}. ${valueText(position)}${share}. ${positionReturnsText(position)}.`;
}

/** What keeps one position out of the account's total value. */
function missingText(missing: TotalMissing<PositionRead>): string {
  const { name } = missing.position.security;

  return missing.reason === "noPrice"
    ? `no price for ${name}`
    : `${name} valued in ${missing.currency}`;
}

/**
 * The account's positions at value, and with its cash, when every one is valued in the account's
 * currency; otherwise what keeps it from a total.
 */
function totalText(account: InvestmentAccount): string {
  const total = accountTotal(account);

  if ("missing" in total) {
    return `No total value: ${total.missing.map(missingText).join("; ")}.`;
  }

  return `Positions' value ${amount(total.positions)}; with cash, ${amount(total.withCash)}.`;
}

/** Why an account's gain is not told. */
function noAccountGainText(why: NoAccountGain<PositionRead>): string {
  switch (why.none) {
    case "noBalance": {
      return 'it is kept by a noted balance and none is noted yet: accounts {"action":"note_balance","name":"…","balance":"…"} notes one';
    }

    case "incomplete": {
      const names = why.positions.map((each) => each.security.name);

      return `the earlier operations of ${names.join(", ")} are missing`;
    }

    case "noValue": {
      return `its value is not known (${why.missing.map(missingText).join("; ")})`;
    }
  }
}

/** The first day money moved, which an annualised return is measured from. */
const firstFlowDay = (flows: ReadonlyArray<Flow>): string | undefined =>
  flows
    .flatMap((each) => (each.minor === 0 ? [] : [each.day]))
    .toSorted()
    .at(0);

/** `1 year and 11 months`, `2 years`, `8 months`. */
function periodWords(period: Period): string {
  const years = `${period.years} ${period.years === 1 ? "year" : "years"}`;
  const months = `${period.months} ${period.months === 1 ? "month" : "months"}`;

  if (period.years === 0) {
    return months;
  }

  return period.months === 0 ? years : `${years} and ${months}`;
}

/**
 * What the employer paid in (#530), apart from the user's own; the gain is measured against both.
 * Nothing when it paid nothing.
 */
const employerText = (employer: Money): string =>
  employer.minor === 0
    ? ""
    : ` of the user's own; employer's contributions ${amount(employer)} (the gain is over both)`;

/** `Net contributions 1,000.00 EUR (2026: 1,000.00 EUR); gain …; annualised …`, or why not. */
function accountReturnsText(account: InvestmentAccount): string {
  const { contributed, employer, byYear, figures } = account.returns;
  const years = byYear.map((each) => `${each.year}: ${amount(each.amount)}`).join("; ");
  const own = `Net contributions ${amount(contributed)}${years === "" ? "" : ` (${years})`}`;
  const contributions = `${own}${employerText(employer)}`;

  if ("none" in figures) {
    return `${contributions}; no gain nor return: ${noAccountGainText(figures)}.`;
  }

  // Kept by its balance: worth its latest noted balance, every figure as of that day (#370).
  const asOf =
    account.mode === "balance" ? `; all as of the balance noted on ${figures.valuedOn}` : "";

  // The period the return is measured over, as the page says it (#511).
  const first = firstFlowDay(figures.flows);

  const over =
    "rate" in figures.annualised && first !== undefined
      ? `, over ${periodWords(periodBetween(first, figures.valuedOn))} since ${first}`
      : "";

  return `${contributions}; ${gainText(figures.gain)}; ${annualisedText(figures.annualised)}${over}${asOf}.`;
}

/** The returns over every investment account of one currency, and the accounts left out. */
function overallText(overall: OverallReturns<InvestmentAccount>): string {
  const leftOut = overall.leftOut.map((account) => {
    const { figures } = account.returns;

    if ("none" in figures) {
      return `${named(account)}: ${noAccountGainText(figures)}`;
    }

    return named(account);
  });

  const tail = leftOut.length === 0 ? "" : ` Left out: ${leftOut.join("; ")}.`;

  return `Over all investment accounts in ${overall.currency}: net contributions ${amount(overall.contributed)}${employerText(overall.employer)}; ${gainText(overall.gain)}; ${annualisedText(overall.annualised)}.${tail}`;
}

/** What an operation was, in Gousset's words. */
function whatText(operation: OperationRead): string {
  const security = operation.security === null ? null : securityText(operation.security);

  switch (operation.kind) {
    case "purchase":
    case "sale": {
      const price =
        operation.unitPrice === null
          ? ""
          : ` at ${operation.unitPrice.value} ${operation.unitPrice.currency}`;

      return `${operation.kind} of ${operation.quantity ?? ""} ${security ?? ""}${price}`;
    }

    case "dividend":
    case "fee": {
      return security === null ? operation.kind : `${operation.kind} of ${security}`;
    }

    case "deposit": {
      return operation.paidByEmployer ? "deposit paid by the employer" : operation.kind;
    }

    case "withdrawal": {
      return operation.kind;
    }
  }
}

/** One operation's row, with its handle. */
function operationLine(operation: OperationRead): string {
  const fees =
    operation.fees.minor === 0
      ? ""
      : `, ${operation.kind === "dividend" ? "tax withheld" : "fees"} ${amount(operation.fees)}`;

  const label =
    operation.label === "" || operation.label === operation.security?.name
      ? ""
      : `, ${JSON.stringify(operation.label)}`;

  const notes = [
    operation.source === "manual" ? ", entered by hand" : "",
    operation.paired ? ", paired as a transfer" : "",
    operation.state === "held" ? ", held as a near duplicate, not counted" : "",
  ].join("");

  return `- ${operation.bookedOn}, ${whatText(operation)}${fees}: ${amount(operation.amount)}${label}${notes}; operation: ${operation.id}`;
}

/** The way back to an account's operations. */
const showCall = (account: Named) => call({ action: "show", ...namedBy(account) });

function accountText(account: InvestmentAccount): string {
  const kept = account.mode === "balance" ? ", kept by a noted balance" : "";
  const closed = account.closedOn === null ? "" : `, closed on ${account.closedOn}`;

  const total = accountTotal(account);
  const worth = "missing" in total ? undefined : total.withCash;

  const positions =
    account.positions.length === 0
      ? ["No open position."]
      : [...account.positions.map((each) => positionLine(each, worth)), totalText(account)];

  const envelope =
    account.envelopeFigures === null
      ? []
      : [envelopeText(account.envelopeFigures, account.currency)];

  return [
    `${named(account)}, ${CHOICE_NAMES[account.choice]} in ${account.currency}${kept}${closed}: cash ${amount(account.cash)}.`,
    ...envelope,
    ...positions,
    accountReturnsText(account),
    `Its operations: ${showCall(account)}`,
  ].join("\n");
}

function listText(overview: InvestmentsOverview): string {
  const { accounts } = overview;

  if (accounts.length === 0) {
    return 'The user has no investment account in Gousset yet: create one with accounts {"action":"create","name":"…","kind":"pea"} (or life_insurance, securities).';
  }

  // Over all accounts of a currency, once it has more than one.
  const overall = overview.overall.flatMap((each) =>
    each.accounts.length + each.leftOut.length > 1 ? [overallText(each)] : [],
  );

  return [
    "The user's investment accounts and their open positions, at cost: what was paid, fees included; and at value: the units at their latest price, in the security's currency. Each account's net contributions (what came from the user's pocket, less what went back), its gain (value less what the user and the employer put in, realised and latent apart but on an account kept by a noted balance) and its annualised return (money-weighted); each position's net invested, gain and annualised return.",
    ...overall,
    ...accounts.map(accountText),
  ].join("\n\n");
}

/** `By month, newest first: 2026-11: 4 operations; 2026-09: 5 operations, 1 dividend.` (#511) */
function monthsText(months: ReadonlyArray<OperationMonth>): string {
  const counted = months.map((each) => {
    const operations = `${each.operations} ${each.operations === 1 ? "operation" : "operations"}`;

    const dividends =
      each.dividends === 0
        ? ""
        : `, ${each.dividends} ${each.dividends === 1 ? "dividend" : "dividends"}`;

    return `${each.month}: ${operations}${dividends}`;
  });

  return `By month, newest first: ${counted.join("; ")}.`;
}

function pageText(
  account: AccountRecord,
  page: OperationPage,
  input: InvestmentsInput,
  limit: number,
): string {
  if (page.months.length === 0) {
    return `${named(account)} has no operation yet. Enter one with add_operation, or import the broker's file with imports.`;
  }

  const { month } = input;

  if (page.total === 0) {
    return `${monthsText(page.months)}\nNo operation of ${named(account)} in ${month}.`;
  }

  const within = month === undefined ? "" : ` in ${month}`;
  const after = input.after === undefined ? "" : ", after the page before";

  const more =
    page.next === null
      ? []
      : [
          `More operations remain. Read them with: ${call({ action: "show", ...namedBy(account), month, limit, after: page.next })}`,
        ];

  return [
    monthsText(page.months),
    `Operations of ${named(account)}${within}, newest first${after}: ${page.operations.length} of ${page.total}.`,
    ...page.operations.map(operationLine),
    ...more,
  ].join("\n");
}

function positionText(detail: PositionDetail): string {
  const held =
    detail.position === null || !detail.position.open
      ? ["Nothing held now: its position is closed, or none of its operations is booked yet."]
      : [`At cost: ${costText(detail.position)}.`, `${valueText(detail.position)}.`];

  // A closed position's gain is what it realised.
  const returns = detail.position === null ? [] : [`${positionReturnsText(detail.position)}.`];

  return [
    `${securityText(detail.security)} on ${named(detail.account)}, quoted in ${detail.security.currency}.`,
    ...held,
    ...returns,
    "Its operations there, newest first:",
    ...detail.operations.map(operationLine),
  ].join("\n");
}

/**
 * The investment account a call names, by name and institution; a name that names none or several,
 * or an account that is no investment, is refused with what to do.
 */
const investmentAccountOf = (
  owner: string,
  name: string,
  institution: string | undefined,
  retry: (account: Named) => Encoded,
) =>
  accountNamed(owner, name, institution).pipe(
    Effect.catchTags({
      AccountNameUnknown: (unknown) =>
        refuse(
          `No account of the user's is named "${unknown.name}"${institution === undefined ? "" : ` at "${institution}"`}. Name one of the investment accounts list gives.`,
          LIST,
        ),
      AccountNameAmbiguous: (ambiguous) => {
        const [first] = ambiguous.matches;

        return refuse(
          `Several accounts of the user's are named "${ambiguous.name}": ${ambiguous.matches.map(named).join(", ")}. Add institution to tell them apart.`,
          retry(first ?? { name: ambiguous.name, institution: null }),
        );
      },
      // A failure of the database is Gousset's, not the caller's: the door says so.
      QueryFailed: Effect.die,
    }),
    Effect.flatMap((found) =>
      found.kind === "investment"
        ? Effect.succeed(found)
        : refuse(
            `${named(found)} is not an investment account but a ${CHOICE_NAMES[choiceOf(found.kind, found.envelope)]}: positions and operations are on a PEA, a life insurance or a securities account.`,
            LIST,
          ),
    ),
  );

/** An ISIN as the core writes it, or the refusal of one whose check digit fails. */
function isinOf(given: string, retry: Encoded): Effect.Effect<string, ToolRefusal> {
  const parsed = parseIsin(given);

  return Result.isSuccess(parsed)
    ? Effect.succeed(parsed.success)
    : Effect.fail(invalidIsin(parsed.failure, retry));
}

const invalidIsin = (invalid: InvalidIsin, retry: Encoded) =>
  new ToolRefusal({
    message: `"${invalid.isin}" is not an ISIN: two letters, nine letters or digits, and a check digit (ISO 6166) that holds. Copy it again from the broker's statement; a typo makes the check digit fail.`,
    example: call({ ...retry, isin: "XX0000000002" }),
  });

/** Read a moment before: an account or a security gone in between, or a failure, is Gousset's. */
const positionOf = (owner: string, accountId: string, securityId: string) =>
  investmentPosition(owner, accountId, securityId).pipe(
    Effect.catchTags({
      AccountNotFound: Effect.die,
      SecurityNotFound: Effect.die,
      QueryFailed: Effect.die,
    }),
  );

const gone = (name: string) =>
  refuse(`The account "${name}" is gone. List the investment accounts again.`, LIST);

/** One position named by ISIN on the account the call names. */
const positionOnAccount = (owner: string, input: InvestmentsInput, name: string, isin: string) =>
  Effect.gen(function* () {
    const found = yield* investmentAccountOf(owner, name, input.institution, (account) => ({
      ...input,
      ...namedBy(account),
      isin,
    }));

    const detail = yield* investmentPositionByIsin(owner, found.id, isin).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(name),
        SecurityNotOnAccount: () =>
          refuse(
            `${named(found)} has no operation of ${isin}. Read its operations, or the positions of every account with list.`,
            { action: "show", ...namedBy(found) },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return detail;
  });

/** One open position named by ISIN alone: the account that holds it. */
const positionByIsin = (owner: string, isin: string) =>
  Effect.gen(function* () {
    const accounts = yield* investmentAccounts(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const holding = accounts.flatMap((account) =>
      account.positions.flatMap((position) =>
        position.security.isin === isin ? [{ account, position }] : [],
      ),
    );

    const [only, ...others] = holding;

    if (only === undefined) {
      const [first] = accounts;

      return yield* refuse(
        `No open position of the user's has the ISIN ${isin}. list gives the open ones; for a sold-out one, name its account too.`,
        first === undefined ? LIST : { action: "show", ...namedBy(first), isin },
      );
    }

    if (others.length > 0) {
      return yield* refuse(
        `Several accounts hold ${isin}: ${holding.map((each) => named(each.account)).join(", ")}. Name the account too.`,
        { action: "show", ...namedBy(only.account), isin },
      );
    }

    return positionText(yield* positionOf(owner, only.account.id, only.position.security.id));
  });

const show = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { account: name } = input;
    const retry: Encoded = { action: "show", account: name ?? "Northbank PEA" };

    if (input.isin !== undefined) {
      const isin = yield* isinOf(input.isin, retry);

      return name === undefined
        ? yield* positionByIsin(owner, isin)
        : positionText(yield* positionOnAccount(owner, input, name, isin));
    }

    if (name === undefined) {
      return yield* refuse(
        "show needs account, isin or both: an account's operations, or one position.",
        retry,
      );
    }

    const found = yield* investmentAccountOf(owner, name, input.institution, (account) => ({
      ...input,
      ...namedBy(account),
    }));

    const limit = input.limit ?? DEFAULT_OPERATIONS;

    const { month } = input;

    const page = yield* investmentOperations(owner, found.id, {
      after: input.after ?? null,
      limit,
      from: month === undefined ? null : `${month}-01`,
      to: month === undefined ? null : lastDayOf(month),
    }).pipe(Effect.catchTags({ AccountNotFound: () => gone(name), QueryFailed: Effect.die }));

    const overview = yield* investmentsOverview(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    // Its tax envelope (#253: its cap, the room left, its key date) and its returns (#252) head
    // its operations.
    const shown = overview.accounts.find((each) => each.id === found.id);
    const figures = shown?.envelopeFigures ?? null;
    const envelope = figures === null ? [] : [envelopeText(figures, found.currency)];
    const returns = shown === undefined ? [] : [accountReturnsText(shown)];

    return [...envelope, ...returns, pageText(found, page, input, limit)].join("\n");
  });

/**
 * `- 2026-11-20: value 812.30 EUR, put in 750.00 EUR`, and an account's value not read
 * that day; over all accounts, the result says once how their values are drawn.
 */
function historyLine(point: HistoryPoint, currency: string, overall: boolean): string {
  const money = (minor: number) => amount({ minor, currency });
  const drawn = point.read || overall ? "" : " (value drawn between the days around it)";

  return `- ${point.day}: value ${money(point.valueMinor)}, put in ${money(point.contributedMinor)}${drawn}`;
}

/**
 * What `put in` is made of, once, when the employer paid anything (#530): the user's own and the
 * employer's, apart as `list` gives them. Nothing when it paid nothing.
 */
const putInText = (own: Money, employer: Money): string =>
  employer.minor === 0
    ? ""
    : `the user's own ${amount(own)} and the employer's ${amount(employer)}, in all`;

/** One history's page, newest first, before `after`; and the call that reads on, if any. */
function historyPage(
  history: ValueHistory,
  after: string | undefined,
  limit: number,
  overall: boolean,
) {
  const before = history.points.filter((each) => after === undefined || each.day < after);
  const shown = before.toReversed().slice(0, limit);
  const last = shown.at(-1);

  return {
    lines: shown.map((each) => historyLine(each, history.currency, overall)),
    next: before.length > shown.length && last !== undefined ? last.day : null,
  };
}

const HISTORY: Encoded = { action: "history", account: "Northbank PEA" };

/**
 * Where a page over all accounts starts: every currency before a day, or each currency named before
 * its own day (`EUR:2026-03-02,USD:2026-09-01`, as a next call writes it), the others read through.
 */
type OverallCursor = { readonly every: string } | { readonly each: ReadonlyMap<string, string> };

/** Whether `text` is a day, YYYY-MM-DD, without narrowing it: a cursor is a string all the same. */
const isDay = (text: string): boolean => Schema.is(Day)(text);

/** The cursor `after` writes, or undefined when it is none. */
function overallCursor(after: string): OverallCursor | undefined {
  if (isDay(after)) {
    return { every: after };
  }

  const each = new Map<string, string>();

  for (const part of after.split(",")) {
    const [, currency, day] = /^([A-Z]{3}):(.+)$/.exec(part) ?? [];

    if (currency === undefined || day === undefined || !isDay(day)) {
      return undefined;
    }

    each.set(currency, day);
  }

  return { each };
}

/**
 * `limit` days a page shared among the currencies, each at least one: one with fewer days left
 * gives the rest to the others, so a page stays about `limit` lines whatever their number.
 */
function shares(left: ReadonlyArray<number>, limit: number): ReadonlyArray<number> {
  const given = left.map(() => 0);

  const order = left
    .map((count, index) => ({ count, index }))
    .toSorted((a, b) => a.count - b.count);

  let budget = limit;

  for (const [rank, { count, index }] of order.entries()) {
    const share = Math.min(count, Math.max(1, Math.floor(budget / (left.length - rank))));

    given[index] = share;
    budget -= share;
  }

  return given;
}

const historyRead = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { account: name, after } = input;
    const limit = input.limit ?? DEFAULT_DAYS;
    const cursor = after === undefined || name !== undefined ? undefined : overallCursor(after);

    if (after !== undefined && name !== undefined && !Schema.is(Day)(after)) {
      return yield* refuse("history's after is a day, YYYY-MM-DD, as its next call gives it.", {
        ...HISTORY,
        account: name,
      });
    }

    if (after !== undefined && name === undefined && cursor === undefined) {
      return yield* refuse(
        "history's after, over all accounts, is a day (YYYY-MM-DD) or a day per currency (EUR:2026-11-20,USD:2026-10-31), as its next call gives it.",
        { action: "history" },
      );
    }

    const histories = yield* investmentHistories(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const overview = yield* investmentsOverview(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const intro =
      "Value over time and what was put in beneath it (the user's own money, less what went back, with what the employer paid in), newest first; the gap between them is the gain.";

    if (name === undefined) {
      if (histories.overall.length === 0) {
        return "No investment account of the user's has a value told on any day yet: an account kept by a noted balance needs one noted (accounts note_balance), one kept by its lines a price for each position.";
      }

      // Each currency read on from its own day, so that none is shown twice nor skipped.
      const left = histories.overall.flatMap((history) => {
        const before =
          cursor === undefined
            ? undefined
            : "every" in cursor
              ? cursor.every
              : cursor.each.get(history.currency);

        if (cursor !== undefined && before === undefined) {
          return [];
        }

        const days = history.points
          .filter((each) => before === undefined || each.day < before)
          .toReversed();

        return days.length === 0 ? [] : [{ history, days }];
      });

      const given = shares(
        left.map((each) => each.days.length),
        limit,
      );

      const putInIn = (currency: string) => {
        const same = overview.overall.find((each) => each.currency === currency);
        const text = same === undefined ? "" : putInText(same.contributed, same.employer);

        return text === "" ? "" : ` (put in is ${text})`;
      };

      const pages = left.map(({ history, days }, index) => {
        const shown = days.slice(0, given[index]);
        const last = shown.at(-1);

        return {
          lines: [
            `In ${history.currency}${putInIn(history.currency)}:`,
            ...shown.map((each) => historyLine(each, history.currency, true)),
          ],
          next:
            days.length > shown.length && last !== undefined
              ? [`${history.currency}:${last.day}`]
              : [],
        };
      });

      const next = pages.flatMap((each) => each.next).join(",");

      return [
        `${intro} Over all investment accounts of each currency, each account's value drawn between its days and carried past its last, and worth what was put in before its first.`,
        ...(pages.length === 0 ? ["No day before the one asked."] : []),
        ...pages.flatMap((each) => each.lines),
        ...(next === ""
          ? []
          : [
              `Earlier days remain. Read them with: ${call({ action: "history", limit, after: next })}`,
            ]),
      ].join("\n");
    }

    const found = yield* investmentAccountOf(owner, name, input.institution, (account) => ({
      ...input,
      ...namedBy(account),
    }));

    const history = histories.accounts.find((each) => each.accountId === found.id)?.history;

    if (history === undefined || history.points.length === 0) {
      return found.mode === "balance"
        ? `${named(found)} is kept by a noted balance and has none noted yet: note one with accounts ${JSON.stringify({ action: "note_balance", name: found.name, institution: found.institution ?? undefined, day: "2026-11-20", balance: "812.30" })}.`
        : `${named(found)} has no value told on any day yet: one of its positions has no price in ${found.currency}. Enter one with enter_price.`;
    }

    const page = historyPage(history, after, limit, false);

    const shownAccount = overview.accounts.find((each) => each.id === found.id);

    const putIn =
      shownAccount === undefined
        ? ""
        : putInText(shownAccount.returns.contributed, shownAccount.returns.employer);

    const kept =
      found.mode === "balance"
        ? " Kept by a noted balance: its value is read on each day one was noted."
        : " Kept by its lines: its value is its cash and its positions at their price of the day.";

    return [
      `${intro}${kept}${putIn === "" ? "" : ` Put in is ${putIn}.`} ${named(found)}:`,
      ...page.lines,
      ...(page.next === null
        ? []
        : [
            `Earlier days remain. Read them with: ${call({ action: "history", ...namedBy(found), limit, after: page.next })}`,
          ]),
    ].join("\n");
  });

/** The kinds that take money out of the account; the others bring it in. */
const OUT: ReadonlySet<string> = new Set(["purchase", "fee", "withdrawal"]);

/** The same amount the other way, for the call that fixes a wrong sign. */
const flipped = (written: string) =>
  written.trim().startsWith("-") ? written.trim().slice(1) : `-${written.trim()}`;

/** What each reason an operation is refused for tells the caller, and the call that fixes it. */
type Refusal = (retry: Encoded) => { readonly message: string; readonly example: Encoded };

const REFUSED = {
  sign: (retry) => ({
    message: `A ${retry.kind ?? "purchase"} ${OUT.has(retry.kind ?? "") ? "takes money out of the account: its amount is negative" : "brings money into the account: its amount is positive"}. A purchase, a fee and a withdrawal are negative, a sale, a dividend and a deposit positive.`,
    example: { ...retry, amount: flipped(retry.amount ?? "") },
  }),
  amount: (retry) => ({
    message: "amount is the cash the operation moved: never zero.",
    example: { ...retry, amount: OUT.has(retry.kind ?? "") ? "-100.00" : "100.00" },
  }),
  fees: (retry) => ({
    message: "fees are an amount from 0, in the account's currency.",
    example: { ...retry, fees: "0.99" },
  }),
  day: (retry) => ({
    message: "day is the trade's day, YYYY-MM-DD.",
    example: { ...retry, day: "2026-10-14" },
  }),
  quantity_required: (retry) => ({
    message:
      "A purchase or a sale needs quantity and unit_price, decimal strings with a point for decimals.",
    example: { ...retry, quantity: "2.9791", unit_price: "112.4519" },
  }),
  quantity_not_allowed: (retry) => ({
    message: `Only a purchase and a sale have a quantity and a unit price: leave them out for a ${retry.kind ?? "deposit"}.`,
    example: { ...retry, quantity: undefined, unit_price: undefined },
  }),
  security_required: (retry) => ({
    message: "A purchase, a sale and a dividend name their security by isin.",
    example: { ...retry, isin: "XX0000000002" },
  }),
  security_not_allowed: (retry) => ({
    message: "A deposit or a withdrawal names no security: leave isin out.",
    example: { ...retry, isin: undefined, security_name: undefined },
  }),
  currency: (retry) => ({
    message: "The security's currency is no ISO 4217 code.",
    example: retry,
  }),
  employer_not_deposit: (retry) => ({
    message: 'Only a deposit is paid by the employer: leave paid_by out, or make it "user".',
    example: { ...retry, paid_by: undefined },
  }),
} satisfies { readonly [Reason in OperationRefused["reason"]]: Refusal };

/** What a write is refused for, from the errors of `@gousset/core`. */
const writeRefusals = (found: AccountRecord, retry: Encoded) => ({
  OperationRefused: (refused: OperationRefused) => {
    const { message, example } = REFUSED[refused.reason](retry);

    return refuse(message, example);
  },
  InvalidQuantity: (invalid: InvalidQuantity) =>
    refuse(
      `"${invalid.text}" is no quantity or unit price Gousset keeps: a decimal above zero, with at most 10 decimals and no sign.`,
      { ...retry, quantity: "2.9791", unit_price: retry.unit_price ?? "112.4519" },
    ),
  InvalidIsin: (invalid: InvalidIsin) => Effect.fail(invalidIsin(invalid, retry)),
  NotAnInvestmentAccount: (refused: NotAnInvestmentAccount) =>
    refused.reason === "balance"
      ? Effect.fail(
          new ToolRefusal({
            message: `${named(found)} is kept by a noted balance: its noted balances make its movements, so it takes no operation. To follow its operations, edit it to mode lines first.`,
            example: `accounts ${JSON.stringify({ action: "edit", name: found.name, institution: found.institution ?? undefined, mode: "lines" })}`,
          }),
        )
      : refuse(`${named(found)} is not an investment account.`, LIST),
  QueryFailed: Effect.die,
});

/** An amount written by the caller, in minor units of `currency`. */
const minorOf = (field: string, written: string, currency: string, example: Encoded) =>
  readAmount({ field, text: written, line: 0 }, currency, "decimal-point").pipe(
    Effect.catchTag("InvalidField", (invalid) =>
      refuse(
        `${field} must be ${invalid.expected}, a decimal in ${currency} with a point for decimals; "${invalid.text}" is not.`,
        example,
      ),
    ),
  );

/** The operation a write gives, whole, its amounts in minor units of the account's currency. */
const operationInputOf = (input: InvestmentsInput, found: AccountRecord, retry: Encoded) =>
  Effect.gen(function* () {
    const { kind, day, amount: written } = input;

    if (kind === undefined || day === undefined || written === undefined) {
      return yield* refuse(
        `${input.action} needs kind, day and amount, and for a purchase or a sale isin, quantity and unit_price.`,
        { ...PURCHASE_EXAMPLE, ...retry },
      );
    }

    const operation: OperationInput = {
      kind,
      bookedOn: day,
      valueOn: null,
      amountMinor: yield* minorOf("amount", written, found.currency, {
        ...retry,
        amount: "-335.99",
      }),
      isin: input.isin ?? null,
      securityName: input.security_name ?? null,
      securityCurrency: null,
      quantity: input.quantity ?? null,
      unitPrice: input.unit_price ?? null,
      feesMinor:
        input.fees === undefined
          ? 0
          : yield* minorOf("fees", input.fees, found.currency, { ...retry, fees: "0.99" }),
      label: null,
      paidByEmployer: input.paid_by === "employer",
    };

    return operation;
  });

/** A security's position on an account after a write; null for none held. */
const heldAfter = (owner: string, accountId: string, securityId: string) =>
  investmentPosition(owner, accountId, securityId).pipe(
    Effect.map((detail) => (detail.position?.open === true ? detail.position : null)),
    Effect.catchTags({
      // No operation of the security is left on the account: nothing held.
      SecurityNotFound: () => Effect.succeed(null),
      AccountNotFound: Effect.die,
      QueryFailed: Effect.die,
    }),
  );

/** What a write answers: what it did, the operation, its position now, and how to read on. */
const writtenText = (owner: string, done: string, operation: OperationRead, account: Named) =>
  Effect.gen(function* () {
    const { security } = operation;

    const held =
      security === null ? null : yield* heldAfter(owner, operation.accountId, security.id);

    const position =
      security === null
        ? []
        : [
            held === null
              ? `${security.name}: nothing held now.`
              : `${security.name} now, at cost: ${costText(held)}.`,
          ];

    return [
      `${done} ${named(account)}:`,
      operationLine(operation),
      ...position,
      `Its operations: ${showCall(account)}`,
    ].join("\n");
  });

/** The fields a write passes on, for the call a refusal gives back. */
const retryOf = (input: InvestmentsInput, account: Named): Encoded => ({
  ...input,
  ...namedBy(account),
});

const add = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { account: name } = input;

    if (name === undefined) {
      return yield* refuse(
        "add_operation needs account, kind, day and amount, and for a purchase or a sale isin, quantity and unit_price.",
        PURCHASE_EXAMPLE,
      );
    }

    const found = yield* investmentAccountOf(owner, name, input.institution, (account) =>
      retryOf(input, account),
    );

    const retry = retryOf(input, found);
    const written = yield* operationInputOf(input, found, retry);

    const entered = yield* enterInvestmentOperation(owner, found.id, written).pipe(
      Effect.catchTags({ ...writeRefusals(found, retry), AccountNotFound: () => gone(name) }),
    );

    return yield* writtenText(owner, "Added to", entered, found);
  });

const NO_OPERATION =
  "No operation of the user's has this handle. Read the handles with show, which gives each operation's.";

const edit = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { account: name, operation: handle } = input;

    if (name === undefined || handle === undefined) {
      return yield* refuse(
        "edit_operation needs operation, its handle as show gives it, and account, the account it is on; then the operation whole, as add_operation takes it.",
        { action: "show", account: name ?? "Northbank PEA" },
      );
    }

    const found = yield* investmentAccountOf(owner, name, input.institution, (account) =>
      retryOf(input, account),
    );

    const retry = retryOf(input, found);

    yield* investmentOperationOn(owner, found.id, handle).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(name),
        OperationNotFound: () =>
          refuse(
            `${named(found)} has no operation with this handle. Read its operations, which give each one's handle.`,
            { action: "show", ...namedBy(found) },
          ),
        QueryFailed: Effect.die,
      }),
    );

    const written = yield* operationInputOf(input, found, retry);

    const corrected = yield* correctInvestmentOperation(owner, handle, written).pipe(
      Effect.catchTags({
        ...writeRefusals(found, retry),
        OperationNotFound: () => refuse(NO_OPERATION, { action: "show", ...namedBy(found) }),
      }),
    );

    return yield* writtenText(owner, "Corrected on", corrected, found);
  });

const remove = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { operation: handle } = input;

    if (handle === undefined) {
      return yield* refuse("delete_operation needs operation, its handle as show gives it.", {
        action: "show",
        account: "Northbank PEA",
      });
    }

    const deleted = yield* deleteInvestmentOperation(owner, handle).pipe(
      Effect.catchTags({
        OperationNotFound: () => refuse(NO_OPERATION, LIST),
        QueryFailed: Effect.die,
      }),
    );

    const accounts = yield* investmentAccounts(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const account: Named = accounts.find((each) => each.id === deleted.accountId) ?? {
      name: "its account",
      institution: null,
    };

    return yield* writtenText(owner, "Deleted, with its cash line, from", deleted, account);
  });

/** The user's security a price names: by ISIN among the open positions, or on the account named. */
const pricedSecurity = (owner: string, input: InvestmentsInput, isin: string) =>
  Effect.gen(function* () {
    if (input.account !== undefined) {
      return (yield* positionOnAccount(owner, input, input.account, isin)).security;
    }

    const accounts = yield* investmentAccounts(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const positions = accounts.flatMap((account) => account.positions);
    const held = positions.find((position) => position.security.isin === isin);

    return held === undefined
      ? yield* refuse(
          `No open position of the user's has the ISIN ${isin}. list gives the open ones; for a sold-out one, name its account too.`,
          LIST,
        )
      : held.security;
  });

/** What a price entered or deleted values now: each open position of its security. */
const valuedText = (owner: string, securityId: string) =>
  Effect.gen(function* () {
    const accounts = yield* investmentAccounts(owner).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const rows = accounts.flatMap((account) =>
      account.positions.flatMap((position) =>
        position.security.id === securityId
          ? [`- ${named(account)}: ${costText(position)}. ${valueText(position)}.`]
          : [],
      ),
    );

    return rows.length === 0 ? ["Nothing held now: it values no open position."] : rows;
  });

const securityGone = (isin: string) =>
  refuse(`${isin} is no longer one of the user's securities. List the positions again.`, LIST);

/** A price's day refused: not a day, or after today, with the call that enters it today. */
const dayRefused = (refused: HandPriceRefused, day: string, retry: Encoded) =>
  Effect.flatMap(today, (now) =>
    refuse(
      refused.reason === "future"
        ? `${day} is after today: a price is entered for today or a day before.`
        : "day is the price's day, YYYY-MM-DD.",
      { ...retry, day: now },
    ),
  );

const enterPrice = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { isin: given, day, unit_price: price } = input;

    if (given === undefined || day === undefined || price === undefined) {
      return yield* refuse(
        "enter_price needs isin, day and unit_price: one unit's price, a decimal in the security's currency.",
        { ...PRICE_EXAMPLE, ...input },
      );
    }

    const isin = yield* isinOf(given, input);
    const retry: Encoded = { ...input, isin };
    const security = yield* pricedSecurity(owner, input, isin);

    const entered = yield* enterHandPrice(owner, security.id, { day, price }).pipe(
      Effect.catchTags({
        HandPriceRefused: (refused) => dayRefused(refused, day, retry),
        InvalidQuantity: (invalid) =>
          refuse(
            `"${invalid.text}" is no price Gousset keeps: a decimal above zero, with at most 10 decimals and no sign, a point for decimals.`,
            { ...retry, unit_price: "116.40" },
          ),
        SecurityNotFound: () => securityGone(isin),
        QueryFailed: Effect.die,
      }),
    );

    return [
      `Entered by hand: ${securityText(security)} at ${entered.price.value} ${entered.price.currency} on ${entered.day}.`,
      ...(yield* valuedText(owner, security.id)),
    ].join("\n");
  });

const deletePrice = (owner: string, input: InvestmentsInput) =>
  Effect.gen(function* () {
    const { isin: given, day } = input;

    if (given === undefined || day === undefined) {
      return yield* refuse("delete_price needs isin and day, the price's, as show gives it.", {
        action: "delete_price",
        isin: given ?? "XX0000000002",
        day: day ?? "2026-11-27",
      });
    }

    const isin = yield* isinOf(given, input);
    const security = yield* pricedSecurity(owner, input, isin);

    const deleted = yield* deleteHandPrice(owner, security.id, day).pipe(
      Effect.catchTags({
        HandPriceNotFound: () =>
          refuse(
            `No price of ${securityText(security)} was entered by hand on ${day}. show gives the price its position is valued at, and whether it was entered by hand.`,
            { action: "show", isin },
          ),
        SecurityNotFound: () => securityGone(isin),
        QueryFailed: Effect.die,
      }),
    );

    return [
      `Deleted the price entered by hand of ${securityText(security)} on ${deleted.day}: ${deleted.price.value} ${deleted.price.currency}.`,
      ...(yield* valuedText(owner, security.id)),
    ].join("\n");
  });

/** The investments family (docs/mcp.md, "Tools"): positions, operations and prices. */
export const investmentsTool = defineTool<
  InvestmentsInput,
  Encoded,
  AccountStore | Investments | HandPrices
>({
  name: "investments",
  title: "Investments",
  description: DESCRIPTION,
  // A repeated add_operation enters a second operation.
  idempotent: false,
  input: InvestmentsInput,
  example: PURCHASE_EXAMPLE,
  access: {
    list: "read",
    show: "read",
    history: "read",
    add_operation: "write",
    edit_operation: "write",
    delete_operation: "write",
    enter_price: "write",
    delete_price: "write",
  },
  help: {
    actions: {
      list: {
        line: "the investment accounts, each with its envelope, cash, open positions at cost and at value, net contributions, gain and return (reads).",
        detail: [
          INTRO_HELP,
          VALUE_HELP,
          RETURNS_HELP,
          LIST_HELP,
          USE_HELP,
          'An account\'s annualised return says the period it is measured over, from the first day money moved to the day its value is read, in years and months to the nearest month ("over 1 year and 11 months since 2025-01-12"), as the investments page says it. Once the account\'s value is known, each position says its share of it ("96.10% of the account\'s value"), the bar the page draws in its row.',
        ].join("\n\n"),
        example: LIST,
      },
      show: {
        line: "an account's operations, newest first, with its envelope and returns; or, with isin, one position, its returns and its operations (reads).",
        detail: [
          VALUE_HELP,
          RETURNS_HELP,
          SHOW_HELP,
          USE_HELP,
          'Before its operations, a line counts them by month, newest first, every month that has one, dividends apart ("By month, newest first: 2026-11: 4 operations; 2026-09: 5 operations, 1 dividend."): the months the investments page folds them by. The operations then page as before, newest first. With account, month reads one of those months alone (month: "2026-09"), its next call keeping it; a position (isin) ignores it.',
          fieldsHelp(["account", "isin", "limit"]),
        ].join("\n\n"),
        example: { action: "show", account: "Northbank PEA" },
      },
      history: {
        line: "an account's value over time and what was put in beneath it, newest first; without account, over all accounts of each currency (reads).",
        detail: [HISTORY_HELP, RETURNS_HELP, USE_HELP, fieldsHelp(["account", "limit"])].join(
          "\n\n",
        ),
        example: HISTORY,
      },
      add_operation: {
        line: "enters one operation by hand on an investment account kept by its lines; a repeat adds a second (writes).",
        detail: [
          WRITES_HELP,
          ADD_HELP,
          PAIRED_HELP,
          AMOUNT_HELP,
          REFUSED_HELP,
          EXAMPLES_HELP,
          "A deposit the employer paid into a PER (paid_by \"employer\"), with no line leaving the user's accounts: an income of the month, which the user files in a category of theirs (lines), never paired as a transfer. The account counts it apart: the user's own net contributions leave it out, the employer's contributions count it, and the gain and the return are measured against both.",
          fieldsHelp(["account", "isin", "amount", "paid_by", "quantity", "unit_price"]),
        ].join("\n\n"),
        example: PURCHASE_EXAMPLE,
      },
      edit_operation: {
        line: "corrects one operation, by its operation handle from show and its account, given whole as for add_operation (writes).",
        detail: [
          WRITES_HELP,
          EDIT_HELP,
          PAIRED_HELP,
          AMOUNT_HELP,
          REFUSED_HELP,
          fieldsHelp(["account", "isin", "amount", "paid_by", "quantity", "unit_price"]),
        ].join("\n\n"),
      },
      delete_operation: {
        line: "deletes one operation and its cash line (writes).",
        detail: [WRITES_HELP, DELETE_HELP].join("\n\n"),
      },
      enter_price: {
        line: "enters a security's price by hand on a day up to today, in its currency, in place of that day's (writes).",
        detail: [
          WRITES_HELP,
          ENTER_PRICE_HELP,
          REFUSED_HELP,
          EXAMPLES_HELP,
          fieldsHelp(["isin", "unit_price"]),
        ].join("\n\n"),
        example: PRICE_EXAMPLE,
      },
      delete_price: {
        line: "deletes a price entered by hand, by isin and day (writes).",
        detail: [WRITES_HELP, DELETE_PRICE_HELP, fieldsHelp(["isin"])].join("\n\n"),
        example: { action: "delete_price", isin: "XX0000000002", day: "2026-11-27" },
      },
    },
    fields: FIELD_HELP,
  },
  run: (input, caller) => {
    switch (input.action) {
      case "list": {
        return investmentsOverview(caller.userId).pipe(
          Effect.map(listText),
          Effect.catchTag("QueryFailed", Effect.die),
        );
      }

      case "show": {
        return show(caller.userId, input);
      }

      case "history": {
        return historyRead(caller.userId, input);
      }

      case "add_operation": {
        return add(caller.userId, input);
      }

      case "edit_operation": {
        return edit(caller.userId, input);
      }

      case "delete_operation": {
        return remove(caller.userId, input);
      }

      case "enter_price": {
        return enterPrice(caller.userId, input);
      }

      case "delete_price": {
        return deletePrice(caller.userId, input);
      }
    }
  },
});
