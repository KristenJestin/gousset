import { isKnownCurrency } from "@gousset/currency";
import { Schema } from "effect";

import { issuerKey } from "./expenses/top-up-match";

// The accounts' values the interface sends and checks, without the logic: the browser may import
// this file (`@gousset/core/account-values`) without bringing the database along.

/**
 * What the user picks when creating an account (issue #15), each stored as a kind and an envelope
 * (docs/data-model.md, "Kind and envelope are two columns"). A Livret A is a choice of its own,
 * savings with its envelope, so that one list of choices says it all.
 */
export const ACCOUNT_CHOICES = [
  "current",
  "savings",
  "livret_a",
  "card",
  "securities",
  "pea",
  "life_insurance",
  "per",
  "loan",
  "benefit",
] as const;

export const AccountChoice = Schema.Literals(ACCOUNT_CHOICES);

export type AccountChoice = typeof AccountChoice.Type;

/** How an account behaves: the database's `account_kind`. */
export type AccountKind = "current" | "savings" | "card" | "investment" | "loan" | "benefit";

/**
 * The kinds of account whose noted balances' movements are neither income nor expense but a change
 * in value (#270, #285, #411). Here, not with the queries that read it (`./value-entries`), so
 * that the browser's forms read the same list.
 */
export const KEPT_APART = ["investment", "loan"] as const;

/**
 * Whether an account of this choice sends its balance's movements to a category of its own: a
 * savings account's is interest, an income, and a benefit card's a spending; an investment
 * account's or a loan's is a change in value, which has none (#411).
 */
export const hasMovementCategory = (choice: AccountChoice) =>
  !KEPT_APART.some((kept) => kept === storedAs(choice).kind);

/** Which tax rules an account is under: the database's `account_envelope`. */
export type AccountEnvelope = "pea" | "life_insurance" | "livret_a" | "other" | "per";

/** `lines`: every line imported or entered; `balance`: a balance noted each month. */
export const AccountMode = Schema.Literals(["lines", "balance"]);

export type AccountMode = typeof AccountMode.Type;

/**
 * In which order a benefit account's credits are used up: `oldest_first`, by the day credited, or
 * `expiring_first`, by expiry date, as some issuers do (docs/data-model.md, "Accounts").
 */
export const CreditOrder = Schema.Literals(["oldest_first", "expiring_first"]);

export type CreditOrder = typeof CreditOrder.Type;

type Stored = { readonly kind: AccountKind; readonly envelope: AccountEnvelope | null };

const STORED = {
  current: { kind: "current", envelope: null },
  savings: { kind: "savings", envelope: null },
  livret_a: { kind: "savings", envelope: "livret_a" },
  card: { kind: "card", envelope: null },
  securities: { kind: "investment", envelope: null },
  pea: { kind: "investment", envelope: "pea" },
  life_insurance: { kind: "investment", envelope: "life_insurance" },
  per: { kind: "investment", envelope: "per" },
  loan: { kind: "loan", envelope: null },
  benefit: { kind: "benefit", envelope: null },
} as const satisfies { readonly [Choice in AccountChoice]: Stored };

/** The kind and envelope a choice is stored as. */
export function storedAs(choice: AccountChoice): Stored {
  return STORED[choice];
}

/**
 * The choice an account was made from. An envelope no choice gives (`other`, set by a later
 * milestone) reads as the plain choice of its kind.
 */
export function choiceOf(kind: AccountKind, envelope: AccountEnvelope | null): AccountChoice {
  switch (kind) {
    case "current":
    case "card":
    case "loan":
    case "benefit": {
      return kind;
    }

    case "savings": {
      return envelope === "livret_a" ? "livret_a" : "savings";
    }

    case "investment": {
      if (envelope === "pea" || envelope === "life_insurance" || envelope === "per") {
        return envelope;
      }

      return "securities";
    }
  }
}

/**
 * The groups of the accounts page, in their order (docs/data-model.md, "Accounts"). `invested` is
 * shown as "Savings and investments".
 */
export const ACCOUNT_GROUPS = ["available", "restricted", "invested", "owed"] as const;

export type AccountGroup = (typeof ACCOUNT_GROUPS)[number];

/** The group an account's kind puts it in. */
export function groupOf(kind: AccountKind): AccountGroup {
  switch (kind) {
    case "current":
    case "card": {
      return "available";
    }

    case "benefit": {
      return "restricted";
    }

    case "savings":
    case "investment": {
      return "invested";
    }

    case "loan": {
      return "owed";
    }
  }
}

/** A day that exists in the calendar. */
function isCalendarDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** `YYYY-MM-DD`, a day of the calendar: a bank's day, with no time and no time zone. */
export const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, {
    message: "A day is written YYYY-MM-DD, as 2026-10-31.",
  }),
  Schema.makeFilter((day: string) => isCalendarDay(day), {
    message: "This day is not in the calendar: write an existing day, as 2026-10-31.",
  }),
);

/** An ISO 4217 code, upper case: `EUR`. */
export const Currency = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}$/, {
    message: "A currency is its ISO 4217 code, three capital letters, as EUR.",
  }),
);

/**
 * A currency someone picks for an account: one of the ISO 4217 codes an account is opened in
 * (`CURRENCY_CODES`), the list the web form offers, so that the MCP door refuses what the form
 * never offers. Only a currency being chosen is held to it: `AccountInput` takes any code, so that an
 * account stored with a code off the list can still be renamed.
 */
export const AccountCurrency = Currency.check(
  Schema.makeFilter((currency: string) => isKnownCurrency(currency), {
    message:
      "This is not a currency an account is opened in: give its ISO 4217 code, as EUR, USD or JPY.",
  }),
);

/** An account's id, as the database makes them. */
export const AccountId = Schema.String.check(
  Schema.isUUID(undefined, { message: "An account is named by its id, a UUID." }),
);

/** A category's id, as the database makes them. */
export const CategoryId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A category is named by its id, a UUID." }),
);

/** An amount in minor units (cents for the euro): an integer, never a float. */
export const MinorAmount = Schema.Int;

/** The days a benefit card's issuer may take to book a top-up on the bank card (#28). */
export const DEFAULT_TOP_UP_DAYS = 3;
export const MAX_TOP_UP_DAYS = 7;

export const TopUpDays = Schema.Int.check(
  Schema.isBetween(
    { minimum: 0, maximum: MAX_TOP_UP_DAYS },
    { message: `A top-up's delay is a whole number of days, 0 to ${MAX_TOP_UP_DAYS}.` },
  ),
);

/** A benefit card's daily cap, in minor units: more than nothing. */
export const TopUpCap = Schema.Int.check(
  Schema.isGreaterThan(0, { message: "A daily cap is more than nothing." }),
);

/** An envelope's cap on what may be paid in, in minor units: more than nothing. */
export const ContributionCap = Schema.Int.check(
  Schema.isGreaterThan(0, { message: "A cap is more than nothing." }),
);

/** What a loan borrowed, as the user enters it (#396), in minor units: more than nothing. */
export const Borrowed = Schema.Int.check(
  Schema.isGreaterThan(0, { message: "What was borrowed is more than nothing." }),
);

/** The name of an envelope of the user's (`other`), as a savings or securities account names it. */
export const OwnEnvelopeName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "An envelope of your own needs a name." }),
  Schema.isMaxLength(100, { message: "An envelope's name is 100 characters at most." }),
);

/** The most other names a benefit account's issuer takes (#215), and the longest of them. */
export const MAX_ISSUER_ALIASES = 10;
export const MAX_ISSUER_ALIAS = 100;

/**
 * Another name a benefit account's issuer goes by on bank lines (#215): long enough to name it
 * surely, as the institution must be to be looked for. No comma: the account's form separates the
 * names with commas.
 */
export const IssuerAlias = Schema.Trim.check(
  Schema.makeFilter(
    (alias: string) =>
      alias.length <= MAX_ISSUER_ALIAS && !alias.includes(",") && issuerKey(alias) !== null,
    {
      message: `An issuer's other name has at least 3 letters or digits, no comma, and ${MAX_ISSUER_ALIAS} characters at most, as "MealPass"; give each name apart.`,
    },
  ),
);

export const IssuerAliases = Schema.Array(IssuerAlias).check(
  Schema.makeFilter((aliases: ReadonlyArray<string>) => aliases.length <= MAX_ISSUER_ALIASES, {
    message: `An issuer takes ${MAX_ISSUER_ALIASES} other names at most.`,
  }),
);

/** An IBAN as it is kept and compared (docs/data-model.md, `account.iban`): no space, upper case. */
export const compactIban = (written: string) => written.replaceAll(/\s/g, "").toUpperCase();

/** Whether a compact IBAN has its shape and its check digits hold (ISO 13616, mod 97). */
export function isIban(compact: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/.test(compact)) {
    return false;
  }

  let remainder = 0;

  // The country and the check digits go to the end; a letter counts as 10 to 35.
  for (const character of `${compact.slice(4)}${compact.slice(0, 4)}`) {
    const value = Number.parseInt(character, 36);

    remainder = (remainder * (value < 10 ? 10 : 100) + value) % 97;
  }

  return remainder === 1;
}

/** An IBAN someone writes, in any case, with or without spaces; kept compact. */
export const Iban = Schema.String.check(
  Schema.makeFilter((written: string) => isIban(compactIban(written)), {
    message:
      "This is not an IBAN: its check digits do not hold. Copy it whole, as the bank writes it.",
  }),
);

/** The longest account number someone writes; an OFX `ACCTID` is 22 characters at most. */
export const MAX_ACCOUNT_NUMBER = 100;

/** An account number, as the bank's files write it (an OFX `ACCTID`). */
export const AccountNumber = Schema.Trim.check(
  Schema.isNonEmpty({ message: "An account number is not blank." }),
  Schema.isMaxLength(MAX_ACCOUNT_NUMBER, {
    message: `An account number is ${MAX_ACCOUNT_NUMBER} characters at most.`,
  }),
);

/**
 * An account's settings, as the create and edit forms send them. `settlesIntoAccountId` is a card's
 * only, and a card needs it: the current account the card is debited from each month.
 */
export const AccountInput = Schema.Struct({
  name: Schema.Trim.check(Schema.isNonEmpty({ message: "An account needs a name." })),
  choice: AccountChoice,
  /**
   * The bank, by name (#209): the user's institution of that very name, made when they have none.
   * Blank or left out: none. Only a bank made is held to `MAX_INSTITUTION_NAME` characters, which
   * the logic checks (`./accounts`): one the user has keeps the name the migration copied, however
   * long it was typed before banks had a limit.
   */
  institution: Schema.optional(Schema.Trim),
  currency: Currency,
  mode: AccountMode,
  openingBalanceMinor: MinorAmount,
  openedOn: Schema.optional(Day),
  settlesIntoAccountId: Schema.optional(AccountId),
  /** Read for a benefit account only. Left out: `oldest_first` on create, unchanged on edit. */
  creditOrder: Schema.optional(CreditOrder),
  /**
   * Read for an account kept by its balance only: the category its movement goes to (#31); `null`
   * for none, each movement then going to its kind's fallback. Left out: none on create, unchanged
   * on edit, so that an edit of other settings never clears it.
   */
  balanceCategoryId: Schema.optional(Schema.NullOr(CategoryId)),
  /**
   * Read for a benefit account only (#28): the days its issuer may take to book a top-up on the
   * bank card. Left out: 3 on create, unchanged on edit.
   */
  topUpDays: Schema.optional(TopUpDays),
  /**
   * Read for a benefit account only: the most the card pays a day, in minor units; `null` when
   * unknown. Left out: none on create, unchanged on edit.
   */
  topUpCapMinor: Schema.optional(Schema.NullOr(TopUpCap)),
  /**
   * A savings or securities account under an envelope of the user's (#253, `other`): its name;
   * `null` for none. Left out: none on create, unchanged on edit while the choice allows one.
   */
  ownEnvelope: Schema.optional(Schema.NullOr(OwnEnvelopeName)),
  /**
   * Under an envelope: the most that may be paid in, in minor units; `null` for none. Left out:
   * the envelope's rule when the envelope is chosen (`./envelopes`), unchanged otherwise.
   */
  contributionCapMinor: Schema.optional(Schema.NullOr(ContributionCap)),
  /**
   * Under an envelope: its key date; `null` for none. Left out: the rule's years after the opening
   * when the envelope is chosen, or while the date kept is the rule's (it follows a new opening
   * day), unchanged otherwise.
   */
  envelopeKeyDate: Schema.optional(Schema.NullOr(Day)),
  /**
   * Read for a benefit account only (#215): the other names its issuer goes by on bank lines, each
   * looked for as the institution is; `[]` for none. Left out: none on create, unchanged on edit.
   */
  issuerAliases: Schema.optional(IssuerAliases),
  /**
   * Read for a loan only (#396): what was borrowed, in minor units, as the user enters it; `null`
   * when unknown. Never counted from a schedule that starts mid-loan. Left out: none on create,
   * unchanged on edit.
   */
  borrowedMinor: Schema.optional(Schema.NullOr(Borrowed)),
  /**
   * Read by an edit only (#458): the IBAN and the number an imported file recognises the account
   * by; `null` clears one. Left out: unchanged. A new account has none until it learns one.
   */
  iban: Schema.optional(Schema.NullOr(Iban)),
  number: Schema.optional(Schema.NullOr(AccountNumber)),
});

export type AccountInput = typeof AccountInput.Type;

/** A line's id, as the database makes them. */
export const LineId = Schema.String.check(
  Schema.isUUID(undefined, { message: "A line is named by its id, a UUID." }),
);

/** The expiry of a benefit account's credit: a day, or null to take it away. */
export const CreditExpiryInput = Schema.Struct({
  lineId: LineId,
  expiresOn: Schema.NullOr(Day),
});

export type CreditExpiryInput = typeof CreditExpiryInput.Type;

/** A balance noted by hand on a balance-mode account: the balance at the end of `day`. */
export const NotedBalanceInput = Schema.Struct({
  accountId: AccountId,
  day: Day,
  balanceMinor: MinorAmount,
});

export type NotedBalanceInput = typeof NotedBalanceInput.Type;

/** The most days a chart of an account's balance covers at once. */
export const MAX_CHART_DAYS = 366;

/** The days a chart covers when none are asked for: the last 12 months, today included (#509). */
export const DEFAULT_CHART_DAYS = 365;

const counted = <const Kind extends string>(kind: Kind) =>
  Schema.Struct({ kind: Schema.Literal(kind), count: Schema.Int });

const named = <const Kind extends string>(kind: Kind) =>
  Schema.Struct({ kind: Schema.Literal(kind), names: Schema.Array(Schema.String) });

/**
 * One thing an account holds that keeps it from being deleted (#287): its lines of any source and
 * state, its balances (noted or a statement's), its imports done or under way, an opening balance
 * other than zero, the cards debited from it, the subjects that name it. A later kind of holding
 * (v0.6's positions) is one more case here, which every reader's `switch` must then say.
 */
export const AccountHolding = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("lines"),
    count: Schema.Int,
    /** Read from a statement: they go with their import, undone. */
    imported: Schema.Int,
    /** A transfer's side Gousset made: it goes when the transfer is unpaired. */
    transferSides: Schema.Int,
    /** A noted balance's movement: it goes with its balance. */
    balanceMovements: Schema.Int,
    /** Entered by hand: nothing removes it. */
    entered: Schema.Int,
  }),
  counted("balances"),
  counted("imports"),
  Schema.Struct({
    kind: Schema.Literal("opening_balance"),
    minor: MinorAmount,
    currency: Currency,
  }),
  named("cards"),
  named("subjects"),
]);

export type AccountHolding = typeof AccountHolding.Type;

/** The lines an account's page reads at once, newest first, unless asked for fewer or more. */
export const DEFAULT_LINES = 50;

/** The most lines read at once. */
export const MAX_LINES = 200;
