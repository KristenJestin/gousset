import {
  LOGO_MAX_BYTES,
  LOOK_COLORS,
  MATCH_DAYS,
  MAX_INSTITUTION_NAME,
  MAX_SCHEDULE_ROWS,
  MAX_SCHEDULE_TEXT,
  MAX_WRITTEN_OFF_MINOR,
  accountDeletion,
  accountNamed,
  checkLogo,
  closeAccount,
  createAccount,
  deleteAccount,
  deleteInstitution,
  editAccount,
  editInstitution,
  listAccounts,
  listInstitutions,
  loanSchedule,
  mergeInstitutions,
  noteBalance,
  notedBefore,
  removeBalance,
  removeInstitutionLogo,
  reopenAccount,
  searchLines,
  setCreditExpiry,
  setInstitutionLogo,
  setLoanSchedule,
  showAccount,
  showAccountAtValue,
  today,
  valuedAccounts,
} from "@gousset/core";
import type {
  AccountClosing,
  AccountCredit,
  AccountCredits,
  AccountDeletion,
  AccountDetail,
  AccountList,
  AccountNameAmbiguous,
  AccountNameUnknown,
  AccountRecord,
  AccountStore,
  BalanceCategory,
  CategoryStore,
  EnvelopeFigures,
  FreedLine,
  InstitutionSummary,
  Institutions,
  Investments,
  LineRow,
  LineStore,
  LoanSchedule,
  LogoRefusal,
  Look,
  LookColor,
  Money,
  MovementHoldsReceipts,
  MovementReceipt,
  NamingRule,
  ScheduleColumn,
  ScheduleRefused,
  ScheduledInstalment,
  StatementCheck,
  StatementsUntil,
  TimeLeft,
  ValuedAccount,
  ValuedAccountList,
} from "@gousset/core";
import {
  ACCOUNT_CHOICES,
  AccountChoice,
  AccountCurrency,
  AccountInput,
  AccountMode,
  CreditOrder,
  DEFAULT_TOP_UP_DAYS,
  Day,
  LineId,
  MAX_TOP_UP_DAYS,
  Iban,
  choiceOf,
} from "@gousset/core/account-values";
import { KEPT_APART, hasMovementCategory } from "@gousset/core/account-values";
import type { AccountGroup, AccountHolding } from "@gousset/core/account-values";
import type { UserData } from "@gousset/db/user-data";
import { minorDigits, readAmount } from "@gousset/import";
import { Cause, Effect, Exit, Result, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import { namedCategory, pathText } from "./categories";

/** The lines `show` gives when none are asked for, and the most it gives. */
const DEFAULT_LINES = 20;
const MAX_LINES = 100;

/** The credits of a benefit account `show` lists before saying how many more remain. */
const MAX_CREDITS = 30;

/** The instalments of a loan's schedule `show` gives at a time with `instalments_from` (#286). */
const INSTALMENTS_PAGE = 24;

/** What each field's description said before it shrank to what a call needs (#387): the help has it, word for word. */
const FIELD_HELP = {
  name: "The account's name, as list writes it (any case). create: the new account's name.",
  institution:
    "The account's bank or issuer, when two accounts share the name. create: the new account's, the user's bank of that exact name, made when none has it. institution_edit, institution_merge, institution_delete: the bank, as institutions lists it.",
  lines: `show: how many of the last lines to give, 1 to ${MAX_LINES}; ${DEFAULT_LINES} if left out.`,
  before:
    "show: an opaque handle to read lines older than the last page, exactly as the result gives it. Never made up.",
  instalments_from: `show, a loan with a schedule: its instalments due on or after this day, YYYY-MM-DD, oldest first, ${INSTALMENTS_PAGE} at a time, each with its capital left and the line that paid it, in place of the account's lines; the result writes the call that reads the next ones. Left out, show gives the instalments around today and the call that reads them all from the first.`,
  kind: "create, edit: card is a deferred debit card; benefit holds restricted money (meal vouchers, gift cards); per is a retirement savings plan, locked until envelope_key_date.",
  currency:
    "create, edit: an ISO 4217 code; EUR when left out on create. Fixed once the account has a line or a balance.",
  mode: "create, edit: lines, kept by its imported lines (the default), or balance, a balance noted by hand (a loan, say). From balance to lines deletes its movements: refused while one holds a receipt.",
  opening_balance:
    'create, edit: the balance before its first line, a decimal in its currency with a point for decimals ("-1,234.56"); 0 when left out on create.',
  opened_on: "create, edit: the day it was opened, YYYY-MM-DD.",
  settles_into:
    "create, edit, a card only, which needs it: the name of the open current account it is debited from each month.",
  settles_into_institution: "The bank of settles_into, when two accounts share its name.",
  credit_order:
    "create, edit, a benefit account: which credits are used first; oldest_first unless the issuer uses the soonest to expire first.",
  top_up_days: `create, edit, a benefit account: the days, 0 to ${MAX_TOP_UP_DAYS}, its issuer takes to charge a purchase's rest to a bank card: a bank line naming the issuer that soon after a card line that used up the card or its cap joins that purchase as one expense, the lines already there too; ${DEFAULT_TOP_UP_DAYS} by default.`,
  top_up_cap:
    'create, edit, a benefit account: the most it pays a day, a decimal; "" when unknown.',
  envelope:
    'create, edit, a savings or securities account: the name of a tax envelope of the user\'s own ("LDDS"); "" for none. livret_a, pea, life_insurance and per are kinds, each with its envelope.',
  contribution_cap:
    'create, edit, an account under an envelope: the most that may be paid in, a decimal; "" for the legal cap (PEA 150,000, Livret A 22,950; none otherwise). Left out: unchanged, the legal one for a new envelope.',
  envelope_key_date:
    'create, edit, under an envelope: its key date, YYYY-MM-DD; "" for its rule (5 years after opened_on for a PEA, 8 for life insurance; for a PER the retirement day; none otherwise). Left out: unchanged, its rule for a new envelope.',
  issuer_aliases:
    'create, edit, a benefit account: other names its issuer goes by on bank lines, as a brand of it (["MealPass"]), each looked for as the institution is to match its top-ups; no comma; [] removes them, left out keeps them.',
  borrowed:
    'create, edit, a loan: what was borrowed, a decimal in its currency ("150000.00"), as the loan\'s offer says; "" when unknown. Its schedule names it; one that starts mid-loan never counts it.',
  category:
    'create, edit, an account kept by its balance: the category its movements go to, as categories list writes it ("Parent > Child" for a child); "" for none. Refused for an investment account or a loan: their movements are changes in value, with no category.',
  category_kind:
    "create, edit: the category's kind, when an expense and an income one share its name.",
  new_name: "edit: the account's new name. institution_edit: the bank's.",
  new_institution: 'edit: its new bank or issuer; "" removes it.',
  iban: 'edit: the IBAN imported files recognise it by; "" clears it. See help.',
  number: 'edit: the account number OFX files give (ACCTID); "" clears it.',
  color: "institution_edit: the bank's avatar colour; automatic: chosen from its name.",
  logo: `institution_edit: its logo in base64, PNG, JPEG or WebP, ${LOGO_MAX_BYTES / 1024} KiB at most; "" removes it.`,
  into: "institution_merge: the bank kept, by name.",
  closed_on: "close: the day it was closed, YYYY-MM-DD; today when left out.",
  day: "note_balance: the day the balance is at the end of; today when left out.",
  balance:
    'note_balance: the balance, a decimal in the account\'s currency ("-149,500.00"); on a day already noted it corrects that balance. "" removes the balance noted on day, with its movement; refused while that movement holds a receipt. On an investment account kept by its lines, its cash\'s value alone (a life insurance\'s euro fund), whose movement is its interest.',
  line: "set_expiry: the credit's line handle, as lines search gives it.",
  expires_on: 'set_expiry: the day the credit expires, YYYY-MM-DD, or "" to take its expiry away.',
  schedule: `schedule: the loan's amortization schedule, the bank's table as text: a header line naming its columns, then one line per instalment, oldest first, fields apart by ; or , or tabs (pasted from a spreadsheet). Columns by name, in English or French: a day (date, date d'échéance), interest (intérêts), capital (amortissement) and capital left (capital restant dû); instalment (mensualité) and insurance (assurance) when it has them; an instalment's number (N°, no, numéro), which tells a table that starts mid-loan (see mid_loan); others are read past. Days 2026-03-10 or 10/03/2026; amounts in the loan's currency, signs read past. Each row adds up: instalment = interest + insurance + capital; capital left = the row before's less this capital (the first row's capital and capital left make what was owed before it), but the last row may say 0 with a rounding gap of ${MAX_WRITTEN_OFF_MINOR} minor units at most (1.00 in a two-decimal currency), which the result names. At most ${MAX_SCHEDULE_ROWS} rows. The text holds at most ${MAX_SCHEDULE_TEXT.toLocaleString("en-US")} characters. It replaces the loan's schedule: a line that paid an instalment of the same day and amount keeps it, as the user left it (its category too); every other line that paid one is freed, a whole expense again, and the result names it. Then each line paying an instalment is found and split: its interest and insurance stay its expense, its capital is the debt going down, set aside. Refused, nothing kept: a header without those columns, a row that does not add up or chain, a text past these sizes, an account that is no loan, a loan whose kind or currency changed meanwhile (send it again). Example: "date;instalment;interest;insurance;capital;capital left\\n2026-02-10;640.00;208.00;25.00;407.00;119593.00\\n2026-03-10;640.00;207.00;25.00;408.00;119185.00"`,
  mid_loan:
    "schedule: true when the table starts mid-loan, its first row not the loan's first instalment, and has no number column saying so (a first row numbered past 1 says it alone). Its first row's capital and capital left are then the capital left on the instalment before, never what was borrowed. Left out: a table without numbers is the whole loan.",
};

const AccountsInput = Schema.Struct({
  action: Schema.Literals([
    "list",
    "show",
    "create",
    "edit",
    "close",
    "reopen",
    "note_balance",
    "set_expiry",
    "schedule",
    "delete",
    "institutions",
    "institution_edit",
    "institution_merge",
    "institution_delete",
  ]).annotate({
    description: "See the description.",
  }),
  name: Schema.optional(
    Schema.String.annotate({
      description: "As list writes it; create: its name.",
    }),
  ),
  institution: Schema.optional(
    Schema.String.annotate({
      description: "When two accounts share the name; institution_*: the bank.",
    }),
  ),
  lines: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_LINES })).annotate({
      description: `show: the last lines to give, 1 to ${MAX_LINES}.`,
    }),
  ),
  before: Schema.optional(
    Schema.String.annotate({
      description: "show: as the result gives it.",
    }),
  ),
  // A string, read as a day by `show`: the listing keeps no description of a `Day` field.
  instalments_from: Schema.optional(
    Schema.String.annotate({
      description: "show, a loan: its instalments from this day, YYYY-MM-DD.",
    }),
  ),
  kind: Schema.optional(
    AccountChoice.annotate({
      description: "card: deferred debit; benefit: vouchers; per: retirement plan.",
    }),
  ),
  currency: Schema.optional(
    AccountCurrency.annotate({
      description: "ISO 4217 code; EUR by default.",
    }),
  ),
  mode: Schema.optional(
    AccountMode.annotate({
      description: "lines (default), or balance for a loan.",
    }),
  ),
  opening_balance: Schema.optional(Schema.String),
  opened_on: Schema.optional(Day.annotate({ description: "YYYY-MM-DD." })),
  settles_into: Schema.optional(
    Schema.String.annotate({
      description: "card: the open current account it is debited from.",
    }),
  ),
  settles_into_institution: Schema.optional(Schema.String),
  credit_order: Schema.optional(CreditOrder),
  top_up_days: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_TOP_UP_DAYS })),
  ),
  top_up_cap: Schema.optional(Schema.String),
  envelope: Schema.optional(
    Schema.String.annotate({
      description: 'savings, securities: a tax envelope\'s name; "" for none.',
    }),
  ),
  contribution_cap: Schema.optional(Schema.String),
  envelope_key_date: Schema.optional(Schema.String),
  issuer_aliases: Schema.optional(Schema.Array(Schema.String)),
  borrowed: Schema.optional(Schema.String),
  category: Schema.optional(
    Schema.String.annotate({
      description: 'Its movements\' category; "" none.',
    }),
  ),
  category_kind: Schema.optional(Schema.Literals(["expense", "income"])),
  new_name: Schema.optional(
    Schema.String.annotate({
      description: "edit: the account's new name. institution_edit: the bank's.",
    }),
  ),
  new_institution: Schema.optional(Schema.String),
  iban: Schema.optional(
    Schema.String.annotate({
      description: 'edit: its IBAN; "" clears it. See help.',
    }),
  ),
  number: Schema.optional(Schema.String),
  color: Schema.optional(Schema.Literals([...LOOK_COLORS, "automatic"])),
  logo: Schema.optional(
    Schema.String.annotate({
      description: `institution_edit: base64 PNG, JPEG or WebP.`,
    }),
  ),
  into: Schema.optional(Schema.String),
  closed_on: Schema.optional(Day.annotate({ description: "YYYY-MM-DD; today if left out." })),
  day: Schema.optional(
    Day.annotate({
      description: "YYYY-MM-DD; today if left out.",
    }),
  ),
  balance: Schema.optional(
    Schema.String.annotate({
      description: 'A decimal; "" removes the day\'s.',
    }),
  ),
  line: Schema.optional(Schema.String),
  expires_on: Schema.optional(Schema.String),
  schedule: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_SCHEDULE_TEXT)).annotate({
      description: "The bank's table as text. See help.",
    }),
  ),
  mid_loan: Schema.optional(
    Schema.Boolean.annotate({
      description: "True when the table starts mid-loan.",
    }),
  ),
});

type AccountsInput = typeof AccountsInput.Type;

/** The sentences of the description that moved to the help (#387), each word for word. */
const INTRO_HELP =
  "The user's accounts: read them, and create and change them as Gousset's accounts page does.";

const LIST_HELP =
  "`list`: every account by group (available, restricted, savings and investments, owed) with its balance today and how far its statements go, each group's totals per currency (never converted), closed accounts apart.";

const SHOW_HELP = `\`show\`: one account's balance, its last lines newest first with the balance after each (\`lines\`, 1 to ${MAX_LINES}, ${DEFAULT_LINES} by default; the result writes the call to read older ones), the check against its latest statement balance, and a benefit account's credits: order of use, what is left, what expires when.`;

const USE_HELP =
  'Use `list` for "how much do I have, and where?", `show` for "does my balance match my bank\'s?" or "what expires when on my meal vouchers?", the writes to set the user\'s accounts up.';

const ENVELOPE_HELP = "list and show give a tax envelope's cap, room left and key date.";

const EXAMPLES_HELP =
  'Examples: {"action":"show","name":"Livret A","institution":"Riverside Bank"} · {"action":"create","name":"Deferred card","kind":"card","settles_into":"Current account","opening_balance":"-120.40"} · {"action":"note_balance","name":"Mortgage","day":"2026-10-31","balance":"-149500"}';

const WRITES_HELP = "Writes need a connection allowed to write.";

const CREATE_HELP =
  "`create` needs `name` and `kind`, and is not idempotent: a repeat makes a second account, so list first.";

const NAMING_HELP =
  "Name an account by `name`, as `list` writes it (any case), with `institution` when two share it. Amounts are decimal strings in the account's currency. Refused, saying what to do: an unknown or ambiguous name, a currency off ISO 4217's list, a card without `settles_into` (its current account) or another kind with one, a new currency once the account has lines, closing a closed account, a balance on an account kept by its lines, an expiry before its credit.";

/** The fields of `create`, and of `edit` beside them, each with the text it had in the listing. */
const fieldsHelp = (names: ReadonlyArray<keyof typeof FIELD_HELP>) =>
  names.map((name) => `${name}: ${FIELD_HELP[name]}`).join("\n");

const CREATE_FIELDS = [
  "name",
  "institution",
  "kind",
  "currency",
  "mode",
  "opening_balance",
  "opened_on",
  "settles_into",
  "settles_into_institution",
  "credit_order",
  "top_up_days",
  "top_up_cap",
  "envelope",
  "contribution_cap",
  "envelope_key_date",
  "issuer_aliases",
  "borrowed",
  "category",
  "category_kind",
] as const;

const DESCRIPTION = `The user's accounts and banks, read and set up as Gousset's accounts page does. \`list\` answers "how much do I have, and where?", \`show\` "does my balance match my bank's?", "what expires when on my meal vouchers?" and a loan's schedule; \`lines\` has the lines.

Writes need the write scope: \`create\` (\`name\`, \`kind\`; a repeat makes a second account: list first), \`edit\` (only what is given), \`close\`, \`reopen\`, \`note_balance\` (\`day\`, \`balance\`), \`set_expiry\` (\`line\`, \`expires_on\`), \`schedule\` (a loan's table), \`delete\` (only on the user's word: an account made by mistake that holds nothing). \`institutions\` lists the banks; \`institution_edit\`, \`institution_merge\`, \`institution_delete\` change them.

Name an account by \`name\` as \`list\` writes it, with \`institution\` when two share it; amounts are decimal strings. Refused, saying what to do: an unknown or ambiguous name, a currency off ISO 4217's list, a card without \`settles_into\`. Detail and fields: {"action":"help","about":"create"}.`;

/** `1,234.56 EUR`, with the currency's own minor units (`1,235 JPY`, `1.235 KWD`). */
export function amount(money: Money): string {
  const digits = minorDigits(money.currency);

  const units = (money.minor / 10 ** digits).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

  return `${units} ${money.currency}`;
}

const GROUP_TITLES = {
  available: "Available",
  restricted: "Restricted",
  invested: "Savings and investments",
  owed: "Owed",
} as const satisfies { readonly [Group in AccountGroup]: string };

export const CHOICE_NAMES = {
  current: "current account",
  savings: "savings account",
  livret_a: "Livret A",
  card: "deferred debit card",
  securities: "securities account",
  pea: "PEA",
  life_insurance: "life insurance",
  per: "PER (retirement savings plan)",
  loan: "loan",
  benefit: "benefit account",
} as const satisfies { readonly [Choice in AccountChoice]: string };

/** `Livret A (Riverside Bank)`: names are not unique, the institution tells them apart. */
export function named(account: {
  readonly name: string;
  readonly institution: string | null;
}): string {
  return account.institution === null ? account.name : `${account.name} (${account.institution})`;
}

function statementsText(until: StatementsUntil | null): string {
  if (until === null) {
    return "no statement yet";
  }

  return until.from === "import"
    ? `statements until ${until.day}`
    : `last statement balance on ${until.day}`;
}

function totalsText(totals: ReadonlyArray<Money>): string {
  if (totals.length === 1) {
    return `Total: ${totals.map(amount).join("")}`;
  }

  return `Totals per currency, not converted: ${totals.map(amount).join("; ")}`;
}

const ENVELOPE_NAMES = {
  pea: "PEA",
  life_insurance: "life insurance",
  livret_a: "Livret A",
  other: "own",
  per: "PER",
} as const satisfies { readonly [Envelope in EnvelopeFigures["envelope"]]: string };

const unitText = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

/** `4 years 2 months 19 days`, its zero parts left out. */
function timeLeftText(left: TimeLeft): string {
  const parts = [
    [left.years, "year"],
    [left.months, "month"],
    [left.days, "day"],
  ] as const;

  return parts.flatMap(([count, unit]) => (count === 0 ? [] : [unitText(count, unit)])).join(" ");
}

/** An account's tax envelope (#253): its cap and the room left, its key date and how far off. */
export function envelopeText(figures: EnvelopeFigures, currency: string): string {
  const name =
    figures.envelope === "other"
      ? `"${figures.name ?? ""}", the user's own`
      : ENVELOPE_NAMES[figures.envelope];

  return `Envelope: ${name}; ${capText(figures, currency)}; ${keyDateText(figures)}.`;
}

/** An envelope's cap and the room left under it, or why the room is not known. */
function capText(figures: EnvelopeFigures, currency: string): string {
  const cap = figures.capMinor === null ? null : amount({ minor: figures.capMinor, currency });

  if (figures.countedMinor === null) {
    const capped = cap === null ? "no cap" : `a cap of ${cap}`;

    return `${capped}; room left unknown: kept by its balance, no transfer is paired to it, so what was paid in is not known (pair its deposits with lines pair)`;
  }

  const counted = `${figures.measure === "deposits" ? "paid in" : "balance"} ${amount({ minor: figures.countedMinor, currency })}${knownSinceText(figures)}`;

  if (cap === null || figures.roomMinor === null) {
    return `no cap (${counted})`;
  }

  const atMost = figures.knownSince === null ? "" : "at most ";

  return `${atMost}${amount({ minor: figures.roomMinor, currency })} left under its cap of ${cap} (${counted})`;
}

/**
 * Why what was paid in may miss deposits (#397): an account kept by its balance knows them from
 * the transfers paired to it, whose first came after its opening, or after a day not given.
 */
function knownSinceText(figures: EnvelopeFigures): string {
  if (figures.knownSince === null) {
    return "";
  }

  const since = ` since ${figures.knownSince}, its first transfer paired`;

  return figures.openedOn === null
    ? `${since}; its opening day is unknown, so earlier deposits may not be imported: give its opened_on to tell`
    : `${since}; opened on ${figures.openedOn}, its deposits before that transfer may not be imported`;
}

/** An envelope's key date, how long until it, and how far its age is from the opening to it. */
function keyDateText(figures: EnvelopeFigures): string {
  // A PER's key date is the retirement day (#530): its money is locked until then.
  if (figures.envelope === "per") {
    if (figures.keyDate === null) {
      return "locked until retirement, its day not given (envelope_key_date)";
    }

    if (figures.keyReached) {
      return `unlocked since its retirement day, ${figures.keyDate}`;
    }

    const left = figures.untilKey === null ? "" : `, in ${timeLeftText(figures.untilKey)}`;

    return `locked until its retirement day, ${figures.keyDate}${left}`;
  }

  if (figures.keyDate === null) {
    return "no key date";
  }

  if (figures.keyReached) {
    return `key date ${figures.keyDate}, reached`;
  }

  const until = figures.untilKey === null ? "" : `, in ${timeLeftText(figures.untilKey)}`;

  const share =
    figures.ageShare === null
      ? ""
      : ` (${Math.round(figures.ageShare * 100)}% of the way from its opening)`;

  return `key date ${figures.keyDate}${until}${share}`;
}

/** One account's page with what it is worth, as `showAccountAtValue` reads it. */
type ValuedDetail = AccountDetail & Pick<ValuedAccount, "worth">;

/** What an account is worth (#491): an investment account's value with its cash, or why unknown. */
function worthText(account: Pick<ValuedAccount, "kind" | "mode" | "balance" | "worth">): string {
  const { worth } = account;

  if ("unvalued" in worth) {
    const why = worth.unvalued.map((each) =>
      each.currency === null
        ? `no price for ${each.security}`
        : `${each.security} valued in ${each.currency}`,
    );

    return `value unknown (${why.join("; ")}), its cash ${amount(account.balance)}`;
  }

  return account.kind === "investment" && account.mode === "lines"
    ? `${amount(worth.value)}, its positions at their latest prices with its cash of ${amount(account.balance)}`
    : amount(worth.value);
}

function summaryLine(account: ValuedAccount): string {
  const kept = account.mode === "balance" ? ", kept by a noted balance" : "";

  const envelope =
    account.envelopeFigures === null
      ? ""
      : ` ${envelopeText(account.envelopeFigures, account.currency)}`;

  return `- ${named(account)}, ${CHOICE_NAMES[account.choice]}${kept}: ${worthText(account)}; ${statementsText(account.statementsUntil)}.${envelope}`;
}

/** The accounts of unknown value a group's total counts at their cash alone, said; "" for none. */
function cashAloneText(accounts: ReadonlyArray<ValuedAccount>): string {
  const names = accounts.flatMap((account) => ("unvalued" in account.worth ? [account.name] : []));

  if (names.length === 0) {
    return "";
  }

  return names.length === 1
    ? `, counting ${names.join("")} at its cash alone: its value is unknown`
    : `, counting ${names.join(", ")} at their cash alone: their values are unknown`;
}

/** One account's figure today: its balance; an investment account's value, as its page heads it. */
function figureText(detail: ValuedDetail): string {
  const { account, balance, worth } = detail;

  const figure =
    account.kind === "investment"
      ? `Value at the end of ${detail.day}: ${worthText({ ...account, balance, worth })}`
      : `Balance at the end of ${detail.day}: ${amount(balance)}`;

  return `${figure}; ${statementsText(account.statementsUntil)}.`;
}

function groupText(group: ValuedAccountList["groups"][number]): string {
  const title = GROUP_TITLES[group.group];

  if (group.accounts.length === 0) {
    return `${title}: no account.`;
  }

  return [
    `${title}:`,
    ...group.accounts.map(summaryLine),
    `${totalsText(group.totals)}${cashAloneText(group.accounts)}.`,
  ].join("\n");
}

/** The accounts page, in Gousset's words: the groups in order, then the closed accounts. */
function listText(list: ValuedAccountList): string {
  const opened = list.groups.flatMap((group) => group.accounts).length;

  if (opened === 0 && list.closed.length === 0) {
    return "The user has no account in Gousset yet.";
  }

  const closed =
    list.closed.length === 0
      ? []
      : [
          [
            "Closed accounts, out of the totals:",
            ...list.closed.map(
              (account) =>
                `- ${named(account)}, ${CHOICE_NAMES[account.choice]}, closed on ${account.closedOn ?? ""}: ${worthText(account)}.`,
            ),
          ].join("\n"),
        ];

  return [
    `The user's accounts, balances at the end of ${list.day}.`,
    ...list.groups.map(groupText),
    ...closed,
  ].join("\n\n");
}

function mismatchLine(mismatch: {
  readonly day: string;
  readonly statement: Money;
  readonly app: Money;
}): string {
  const way = mismatch.app.minor - mismatch.statement.minor > 0 ? "more" : "less";

  return `- ${mismatch.day}: the statement said ${amount(mismatch.statement)}, Gousset counted ${amount(mismatch.app)} (Gousset counts ${way}).`;
}

function headlineText(check: StatementCheck): string {
  if (check.agrees) {
    return `Check: on ${check.day} the statement and Gousset agree, both ${amount(check.statement)}.`;
  }

  const way = check.difference.minor > 0 ? "more" : "less";

  return `Check: on ${check.day} they disagree. The statement says ${amount(check.statement)}, Gousset counts ${amount(check.app)}: a difference of ${amount(check.difference)} (Gousset counts ${way}). A line may be missing, held as a near duplicate, or the opening balance may be wrong.`;
}

function checkText(detail: AccountDetail): string {
  const { check } = detail;

  if (check === null) {
    return "Check: no statement gave a balance yet, so there is nothing to check against.";
  }

  if (check.earlierMismatches.length === 0) {
    return headlineText(check);
  }

  return [
    headlineText(check),
    [
      "Also differs on these earlier statements:",
      ...check.earlierMismatches.map(mismatchLine),
    ].join("\n"),
  ].join("\n");
}

/** What a movement line is named: it has no label of its own (#31). */
export const MOVEMENT = "movement of the noted balance";

const OTHER_KIND = { expense: "income", income: "expense" } as const;

/** Where the movements of an account kept by its balance go, as its page says. */
function movementsText(kind: string, category: BalanceCategory | null): string {
  const made =
    "Each noted balance makes one line, its movement: the noted balance less the one before and less the account's other lines booked between them.";

  // A change in value (#411): the category an account may still hold is ignored on read.
  if (KEPT_APART.some((kept) => kept === kind)) {
    return `${made} It is a change in value, neither income nor expense: no category applies to it.`;
  }

  if (category === null) {
    return `${made} No category is chosen for them: each goes to its kind's fallback.`;
  }

  if (category.archived) {
    return `${made} Their category, ${category.name} (${category.kind}), is archived: a new one goes to its kind's fallback.`;
  }

  const other = OTHER_KIND[category.kind];

  return `${made} One that is an ${category.kind} goes to ${category.name}; one that is an ${other} goes to the ${other} fallback.`;
}

/** What an imported file recognises the account by (#458), as `show` and a write give it. */
function recognisedText(account: AccountDetail["account"]): ReadonlyArray<string> {
  const by = [
    ...(account.iban === null ? [] : [`IBAN ${account.iban}`]),
    ...(account.number === null ? [] : [`account number ${account.number}`]),
  ];

  return by.length === 0 ? [] : [`Recognised in imported files by: ${by.join(", ")}.`];
}

const LISTED = new Intl.ListFormat("en", { type: "conjunction" });

/** `1 line`, `3 lines`. */
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** One thing an account holds, in words. */
function holdingText(holding: AccountHolding): string {
  switch (holding.kind) {
    case "lines": {
      return counted(holding.count, "line");
    }

    case "balances": {
      return counted(holding.count, "balance");
    }

    case "imports": {
      return counted(holding.count, "import");
    }

    case "opening_balance": {
      return `an opening balance of ${amount({ minor: holding.minor, currency: holding.currency })}`;
    }

    case "cards": {
      return `${holding.names.length === 1 ? "the card" : "the cards"} ${LISTED.format(holding.names)}, debited from it`;
    }

    case "subjects": {
      return `${holding.names.length === 1 ? "the subject" : "the subjects"} ${LISTED.format(holding.names)}, which name it`;
    }
  }
}

/** How to empty an account of one thing it holds, to delete it rather than close it. */
function emptyingText(holding: AccountHolding): string {
  switch (holding.kind) {
    case "lines": {
      const ways = [
        ...(holding.imported === 0 ? [] : ["an imported line goes with its import, undone"]),
        ...(holding.transferSides === 0
          ? []
          : ["a transfer's side Gousset made goes when the lines tool unpairs the transfer"]),
        ...(holding.balanceMovements === 0
          ? []
          : ["a noted balance's movement goes with its balance"]),
        ...(holding.entered === 0
          ? []
          : [`${counted(holding.entered, "line")} entered by hand, which nothing removes`]),
      ];

      return ways.join("; ");
    }

    case "balances": {
      return 'a statement\'s balance goes with its import, a noted one with note_balance and balance ""';
    }

    case "imports": {
      return "undo its imports with the imports tool";
    }

    case "opening_balance": {
      return 'edit its opening_balance to "0"';
    }

    case "cards": {
      return "edit each card's settles_into to another current account";
    }

    case "subjects": {
      return "take it off each subject with the subjects tool";
    }
  }
}

/** Why an account cannot be deleted: what it holds, how to keep its history, how to empty it. */
function refusedText(account: AccountRecord, holdings: ReadonlyArray<AccountHolding>): string {
  const emptying = [...new Set(holdings.map(emptyingText))].join("; ");

  // An open account is closed; a closed one keeps its history already.
  const instead =
    account.closedOn === null
      ? "Close it instead: it keeps its history and leaves the totals."
      : `It is closed already, since ${account.closedOn}: it keeps its history out of the totals.`;

  return `it holds ${LISTED.format(holdings.map(holdingText))}. ${instead} To delete it all the same, empty it first: ${emptying}.`;
}

/** What an account's deletion does to a rule that names it, said as the rules tool names it. */
function ruleChangeText(naming: NamingRule, account: string): string {
  const { rule } = naming;

  const set = [
    ...(rule.merchant === null ? [] : [`merchant ${rule.merchant.name}`]),
    ...(rule.category === null ? [] : [`category ${pathText(rule.category)}`]),
    ...(rule.subject === null ? [] : [`subject ${rule.subject.path}`]),
  ];

  const sets = set.length === 0 ? "" : `, which sets ${set.join(", ")}`;

  const transferTo = rule.transfer?.account ?? null;

  const keptTo = rule.conditions.children.some(
    (each) => each.field === "account" && each.operator === "eq",
  );

  const done =
    naming.fate === "condition_dropped"
      ? `its condition "account is not ${account}" dropped, which every line meets once the account is gone: it stays on, matching the same lines`
      : transferTo !== null && named(transferTo) === account
        ? `turned off, as its lines are transfers with ${account}, which it could make no more`
        : keptTo
          ? `turned off, as it keeps to ${account}'s lines and would match none`
          : `turned off, as leaving ${account} out was its only condition, and a rule with none would take every line`;

  return `- Rule ${rule.place}${sets}: ${done}. Id: ${rule.id}`;
}

/**
 * What `show` says of deleting the account, before any `delete` (#287): what keeps it from being
 * deleted, or that it holds nothing, with what its deletion would do to the rules that name it.
 */
function deletionText(deletion: AccountDeletion): string {
  const { account, holdings, rules } = deletion;

  if (holdings.length > 0) {
    return `Deleting it: refused, ${refusedText(account, holdings)}`;
  }

  const naming =
    rules.length === 0
      ? ["No rule names it."]
      : [
          `Its deletion would change ${counted(rules.length, "rule")} that name${rules.length === 1 ? "s" : ""} it:`,
          ...rules.map((each) => ruleChangeText(each, named(account))),
        ];

  return [
    `Deleting it: it holds nothing, so it may be deleted for good, only on the user's word: ${call({ action: "delete", ...namedBy(account) })}`,
    ...naming,
  ].join("\n");
}

/** `+2,458.54 EUR`, `-23.80 EUR`: a sum of lines, its sign written. */
const signed = (money: Money) => `${money.minor > 0 ? "+" : ""}${amount(money)}`;

/** The months a page's lines give at most, newest first. */
const MONTHS_SHOWN = 12;

/**
 * Where a closed account's money went (#509): the transfer out found from a week before it closed
 * on, and what is left on it, owed when negative; an account kept by its balance by its last
 * balance noted.
 */
function closingText(closing: AccountClosing, mode: AccountDetail["account"]["mode"]): string {
  const { left, out } = closing;

  const went =
    out === null
      ? ""
      : `Its money went to ${out.to?.name ?? "an account no longer the user's"} on ${out.day}: ${amount(out.amount)}. `;

  if (mode === "balance") {
    return left.minor === 0
      ? `${went}Its last balance noted: nothing.`
      : `${went}Its last balance noted: ${amount(left)}. If its money went to another of the user's accounts, note its balance of 0 on the day it left.`;
  }

  if (left.minor === 0) {
    return `${went}Nothing is left on it.`;
  }

  if (left.minor < 0) {
    return `${went}Owed on it: ${amount({ ...left, minor: 0 - left.minor })}: if one of the user's accounts paid it, its transfer is missing.`;
  }

  return out === null
    ? `Left on it: ${amount(left)}, and no transfer out of it was found from a week before it closed on: if it went to another of the user's accounts, its transfer is missing.`
    : `${went}Left on it besides: ${amount(left)}.`;
}

/**
 * What the account's page heads with, by kind (#509; docs/prototypes/1.0/02-account.html): money
 * in and out of the month only where money moves through the account (a current account, a card,
 * a benefit account); a card's next debit and its last debits; what a closed account held when it
 * closed; then the lines by month, as the page folds them.
 */
function firstBlockText(detail: AccountDetail): ReadonlyArray<string> {
  const { account, card, closing, months } = detail;

  const moving =
    account.kind === "current" || account.kind === "card" || account.kind === "benefit";

  const month = moving
    ? [`Money in this month so far: ${amount(detail.monthIn)}; out: ${amount(detail.monthOut)}.`]
    : [];

  // What will be debited heads the page (`headText`); the month's purchases and the debits follow.
  const debits =
    card === null
      ? []
      : [
          [
            `Its purchases this month so far, net of its refunds: ${signed(card.month)}.`,
            card.debits.length === 0
              ? "No debit yet."
              : `Its last debits: ${card.debits.map((each) => `${each.day}, ${amount(each.amount)}`).join("; ")}.`,
          ].join(" "),
        ];

  const closed = closing === null ? [] : [closingText(closing, account.mode)];

  const shown = months.slice(0, MONTHS_SHOWN);
  const more = months.length - shown.length;

  const byMonth =
    shown.length === 0
      ? []
      : [
          `Lines by month, newest first (how many, their sum): ${shown.map((each) => `${each.month}: ${counted(each.lines, "line")}, ${signed(each.net)}`).join("; ")}${more > 0 ? `; and ${counted(more, "earlier month")}` : ""}.`,
        ];

  return [...month, ...debits, ...closed, ...byMonth];
}

/** A loan's head (#509), as its page heads it: the capital owed, of what was borrowed, repaid. */
export function capitalOwedText(schedule: LoanSchedule): string {
  const { borrowed, capitalLeft, repaid } = schedule;
  const of = borrowed === null ? "" : `, of ${amount(borrowed)} borrowed`;
  const since = repaid.sinceTableStart ? " since the table's start" : "";

  return `Capital owed: ${amount(capitalLeft)}${of}; ${amount(repaid.amount)} repaid${since}.`;
}

/**
 * What the account's page heads with before its balance, for a kind whose headline is no balance
 * (#509): a card's "To be debited", a loan's "Capital owed". None for another kind, whose balance
 * or value heads it.
 */
function headText(detail: AccountDetail, schedule: LoanSchedule | null): ReadonlyArray<string> {
  const { account, card } = detail;

  if (card !== null) {
    const from = account.settlesInto === null ? "" : ` from ${account.settlesInto.name}`;
    const since = card.since === null ? "" : ` since ${card.since}`;

    return [
      `To be debited: ${amount(card.toBeDebited)}${from}, for ${counted(card.purchases, "purchase")}${since}.`,
    ];
  }

  if (account.kind !== "loan" || account.closedOn !== null) {
    return [];
  }

  return [
    schedule === null
      ? `Capital owed: ${amount({ ...detail.balance, minor: 0 - detail.balance.minor })}.`
      : capitalOwedText(schedule),
  ];
}

/**
 * One account's page, in Gousset's words: balance, check, a loan's schedule (#286), deleting it,
 * then the last lines. `schedule`, read for a loan alone: null for any other account, or a loan
 * without one.
 */
function showText(
  detail: ValuedDetail,
  deletion: AccountDeletion,
  linesCount: number,
  schedule: LoanSchedule | null,
): string {
  const { account } = detail;

  const kept =
    account.mode === "balance" ? "kept by a balance noted each month" : "kept by its lines";

  const movements =
    account.mode === "balance" ? [movementsText(account.kind, account.balanceCategory)] : [];

  const closed = account.closedOn === null ? "" : ` Closed on ${account.closedOn}.`;

  const settles =
    account.settlesInto === null ? [] : [`Debited each month from: ${account.settlesInto.name}.`];

  const credits = creditsText(detail);

  const envelope =
    account.envelopeFigures === null
      ? []
      : [envelopeText(account.envelopeFigures, account.currency)];

  const lines =
    detail.lines.length === 0
      ? ["No line yet."]
      : [
          `Last ${detail.lines.length} line(s), newest first (booked on, amount, balance after, label):`,
          ...detail.lines.map((line) => {
            const after =
              line.balanceAfter === null ? "" : `, balance ${amount(line.balanceAfter)}`;

            const expiry =
              line.expiresOn === null ? "" : `, ${expiryText(line.expiresOn, detail.day)}`;

            const label = line.fromBalance
              ? MOVEMENT
              : line.label === ""
                ? "(no label)"
                : line.label;

            return `- ${line.bookedOn}: ${amount(line.amount)}${after}, ${label}${expiry}`;
          }),
        ];

  const older =
    detail.olderBefore === null
      ? []
      : [
          `Older lines remain. Read them with: ${call({
            action: "show",
            name: account.name,
            institution: account.institution ?? undefined,
            lines: linesCount,
            before: detail.olderBefore,
          })}`,
        ];

  return [
    [
      `${named(account)}, ${CHOICE_NAMES[account.choice]} in ${account.currency}, ${kept}.${closed}`,
      ...headText(detail, schedule),
      figureText(detail),
      ...firstBlockText(detail),
      ...settles,
      ...movements,
      ...envelope,
      ...recognisedText(account),
    ].join("\n"),
    checkText(detail),
    ...(credits === null ? [] : [credits]),
    ...loanText(detail, schedule),
    deletionText(deletion),
    [...lines, ...older].join("\n"),
  ].join("\n\n");
}

/** The instalments `show` gives on either side of today: the last ones due, then the next ones. */
const INSTALMENTS_AROUND = 3;

/** An instalment's figures, as its schedule gives them. */
const instalmentText = (each: ScheduledInstalment) =>
  `${each.dueOn}: ${amount(each.instalment)}, interest ${amount(each.interest)}, insurance ${amount(each.insurance)}, capital ${amount(each.capital)}, capital left ${amount(each.capitalLeft)}`;

/** The next instalment, or, past the last one, whether the schedule leaves anything owed. */
function nextText(next: ScheduledInstalment | null, capitalLeft: Money): string {
  if (next !== null) {
    return `Next instalment: ${instalmentText(next)}.`;
  }

  return capitalLeft.minor === 0
    ? "No instalment is left: the loan is repaid."
    : `No instalment is left in the schedule, which ends with ${amount(capitalLeft)} still owed.`;
}

/** The line that paid an instalment, or that none was found for one due by `day`. */
function paidByText(each: ScheduledInstalment, day: string): string {
  if (each.line !== null) {
    return `; paid by the line of ${each.line.bookedOn} on ${named(each.line.account)}, ${JSON.stringify(each.line.label)}; line: ${each.line.id}`;
  }

  return each.dueOn <= day ? "; no line found" : "";
}

/**
 * Where a schedule starts (#396): what was borrowed when known, and, for one that starts mid-loan,
 * the capital left on the instalment before its first row, the lines paying instalments before it
 * not split since the table does not cover them.
 */
function startText(schedule: LoanSchedule): string {
  const { borrowed, capitalBefore } = schedule;
  const borrowedText = borrowed === null ? "" : `; borrowed ${amount(borrowed)}`;

  if (capitalBefore === null) {
    return `${borrowedText}.`;
  }

  const first = schedule.instalments.at(0)?.dueOn ?? schedule.day;

  const unknown =
    borrowed === null
      ? ` What was borrowed is the loan's own figure, not known yet: ${call({ action: "edit", ...namedBy(schedule.account), borrowed: "<what was borrowed>" })}`
      : "";

  return `; capital left on ${capitalBefore.day}: ${amount(capitalBefore.amount)}${borrowedText}.\nThe schedule starts mid-loan, its first row not the loan's first instalment: the lines paying instalments due before ${first} are not split, the table not covering them.${unknown}`;
}

/**
 * A loan's schedule in words (#286): what was borrowed, what is owed today, what the instalments
 * due so far cost and repaid, the lines found paying them, and the next one.
 */
export function scheduleText(schedule: LoanSchedule): string {
  const { paid, next, capitalLeft } = schedule;
  const first = schedule.instalments.at(0);
  const last = schedule.instalments.at(-1);
  // The instalments come oldest first: those due by the schedule's day are the first `paid.count`.
  const unpaid = schedule.instalments.slice(0, paid.count).filter((each) => each.line === null);

  const span =
    first === undefined || last === undefined ? "" : `, due from ${first.dueOn} to ${last.dueOn}`;

  const unmatched =
    unpaid.length === 0
      ? ""
      : ` ${unpaid.length} instalment(s) due so far have no line found: a line pays one when it is money out of an account that is no loan, of the instalment's whole amount, booked within ${MATCH_DAYS} days of its day, the only one that may, and an expense of its own the user did not classify by hand. Its statement may not be imported yet.`;

  const { writtenOff } = schedule;

  const writtenOffText =
    writtenOff === null
      ? []
      : [
          `The bank wrote off ${amount(writtenOff.amount)} on ${writtenOff.dueOn}: its last row says nothing is left though the capital repaid falls short of the capital owed before its first row by that rounding gap. It is no money that moved, so no line pays it and no figure counts it.`,
        ];

  return [
    `Schedule of ${named(schedule.account)}: ${schedule.instalments.length} instalment(s)${span}${startText(schedule)}`,
    ...writtenOffText,
    `Capital left at the end of ${schedule.day}: ${amount(capitalLeft)}.`,
    `Instalments due so far: ${paid.count}; their interest ${amount(paid.interest)} and insurance ${amount(paid.insurance)}, expenses; their capital ${amount(paid.capital)}, the debt going down, set aside.`,
    `Lines found paying an instalment, each split (its interest and insurance an expense, its capital set aside): ${schedule.matched}.${unmatched}`,
    nextText(next, capitalLeft),
  ].join("\n");
}

/** The call that reads a loan's instalments due on or after `day`. */
const instalmentsCall = (loan: Named, day: string) =>
  call({ action: "show", ...namedBy(loan), instalments_from: day });

/** The instalments around the schedule's day: the last `INSTALMENTS_AROUND` due, the next ones. */
export function aroundText(schedule: LoanSchedule): string {
  const due = schedule.paid.count;
  const from = Math.max(0, due - INSTALMENTS_AROUND);
  const shown = schedule.instalments.slice(from, due + INSTALMENTS_AROUND);
  const rest = schedule.instalments.length - shown.length;
  const [first] = schedule.instalments;

  return [
    `Instalments around ${schedule.day}, the last due then the next, oldest first (day: instalment, interest, insurance, capital, capital left; the line that paid it):`,
    ...shown.map((each) => `- ${instalmentText(each)}${paidByText(each, schedule.day)}`),
    ...(rest === 0 || first === undefined
      ? []
      : [
          `The other ${rest} instalment(s): read every one, ${INSTALMENTS_PAGE} at a time from the first, with ${instalmentsCall(schedule.account, first.dueOn)}`,
        ]),
  ].join("\n");
}

/**
 * A page of a loan's instalments (#286): those due on or after `from`, oldest first, at most
 * `INSTALMENTS_PAGE`, with the call that reads the next page, so that every instalment is read
 * through MCP, never only on a page of Gousset's.
 */
export function instalmentsText(schedule: LoanSchedule, from: string): string {
  const { instalments } = schedule;
  const start = instalments.findIndex((each) => each.dueOn >= from);
  const shown = start === -1 ? [] : instalments.slice(start, start + INSTALMENTS_PAGE);
  const [first] = instalments;

  if (shown.length === 0) {
    const fromFirst =
      first === undefined
        ? ""
        : ` Its ${instalments.length} instalment(s) are due from ${first.dueOn} to ${instalments.at(-1)?.dueOn ?? first.dueOn}: read them from the first with ${instalmentsCall(schedule.account, first.dueOn)}`;

    return `No instalment of ${named(schedule.account)} is due on or after ${from}.${fromFirst}`;
  }

  const following = instalments[start + shown.length];

  const next =
    following === undefined
      ? "That is the schedule's last instalment."
      : `${instalments.length - start - shown.length} more instalment(s). Read the next ones with: ${instalmentsCall(schedule.account, following.dueOn)}`;

  const earlier =
    start === 0 || first === undefined
      ? []
      : [
          `${start} earlier instalment(s), read from the first with: ${instalmentsCall(schedule.account, first.dueOn)}`,
        ];

  return [
    `Instalments of ${named(schedule.account)} due on or after ${from}, oldest first, ${shown.length} of ${instalments.length} (day: instalment, interest, insurance, capital, capital left; the line that paid it):`,
    ...shown.map((each) => `- ${instalmentText(each)}${paidByText(each, schedule.day)}`),
    next,
    ...earlier,
  ].join("\n");
}

/** A loan's schedule on its page, or how to give it one; nothing for any other account. */
function loanText(detail: AccountDetail, schedule: LoanSchedule | null): Array<string> {
  if (schedule !== null) {
    return [scheduleText(schedule), aroundText(schedule)];
  }

  return detail.account.kind === "loan"
    ? [
        `No amortization schedule. Given the bank's table, Gousset splits each line paying an instalment, its interest and insurance an expense, its capital the debt going down: ${call({ action: "schedule", ...namedBy(detail.account), schedule: "<the table's text>" })}`,
      ]
    : [];
}

const ORDER_TEXT = {
  oldest_first: "Credits are used oldest first.",
  expiring_first: "Credits are used soonest expiry first, as the issuer does.",
} as const satisfies { readonly [Order in AccountCredits["order"]]: string };

/** A benefit account's top-ups (#28): within how many days, its daily cap, its issuer's names. */
function topUpText(days: number, cap: Money | null, aliases: ReadonlyArray<string>): string {
  const within = days === 0 ? "the same day" : `within ${days} day${days === 1 ? "" : "s"}`;
  const most = cap === null ? "no daily cap known" : `a daily cap of ${amount(cap)}`;

  const names =
    aliases.length === 0
      ? ""
      : ` Its issuer also goes by: ${aliases.map((alias) => `"${alias}"`).join(", ")}.`;

  return `Top-ups: the rest charged by its issuer to a bank card ${within} joins the purchase; ${most}.${names}`;
}

/** A credit's expiry as of `today`: an expired credit still counts until a line takes it out. */
function expiryText(expiresOn: string, today: string): string {
  return expiresOn < today
    ? `expired on ${expiresOn} and still counted`
    : `expires on ${expiresOn}`;
}

function creditLine(credit: AccountCredit, today: string): string {
  const which =
    credit.creditedOn === null
      ? "the opening balance"
      : `credited on ${credit.creditedOn}, ${credit.label === null || credit.label === "" ? "(no label)" : credit.label}`;

  const expiry = credit.expiresOn === null ? "no expiry" : expiryText(credit.expiresOn, today);

  return `- ${which}: ${amount(credit.left)} left of ${amount(credit.amount)}, ${expiry}.`;
}

/** The credits past the first `MAX_CREDITS`: how many, and what they hold, in one line. */
function moreCreditsLine(rest: ReadonlyArray<AccountCredit>): string {
  const [first] = rest;

  if (first === undefined) {
    return "";
  }

  const left = {
    minor: rest.reduce((total, credit) => total + credit.left.minor, 0),
    currency: first.left.currency,
  };

  return `and ${rest.length} more credits, used after these, ${amount(left)} left in all; "What expires when" counts them all.`;
}

/** A benefit account's credits, in Gousset's words; null for every other account. */
function creditsText(detail: AccountDetail): string | null {
  if (detail.account.kind !== "benefit") {
    return null;
  }

  const { credits } = detail;

  if (credits === null) {
    return "Benefit account kept by its balance: its balance is restricted, not counted in the money available. Credits and their expiries are not followed in balance mode.";
  }

  const expiring =
    credits.expiring.length === 0
      ? ["What expires when: no credit left has an expiry."]
      : [
          "What expires when:",
          ...credits.expiring.map((each) =>
            each.day < detail.day
              ? `- ${each.day}: ${amount(each.amount)} expired on that day; it still counts until a line takes it out.`
              : `- ${each.day}: ${amount(each.amount)} expires.`,
          ),
        ];

  const rest = credits.open.slice(MAX_CREDITS);

  const open =
    credits.open.length === 0
      ? ["No credit has anything left."]
      : [
          "Credits left, in order of use:",
          ...credits.open.slice(0, MAX_CREDITS).map((credit) => creditLine(credit, detail.day)),
          ...(rest.length > 0 ? [moreCreditsLine(rest)] : []),
        ];

  const uncovered =
    credits.uncovered.minor > 0
      ? [
          `Spent beyond every credit so far: ${amount(credits.uncovered)}, taken from the next credit.`,
        ]
      : [];

  return [
    "Benefit account: its money is restricted, not counted in the money available.",
    ORDER_TEXT[credits.order],
    ...expiring,
    ...open,
    ...uncovered,
  ].join("\n");
}

const call = (input: typeof AccountsInput.Encoded) => `accounts ${JSON.stringify(input)}`;

const LIST = call({ action: "list" });

/**
 * The account a write of another tool names (`lines pair`, #31), or the refusal to give: the user's
 * accounts to choose from, or, when two share the name, `again`, the same call naming the first.
 */
export function accountToWrite(
  owner: string,
  name: string,
  institution: string | undefined,
  again: (account: { readonly name: string; readonly institution: string | null }) => string,
) {
  return accountNamed(owner, name, institution).pipe(
    Effect.catchTags({
      AccountNameUnknown: (unknown) =>
        Effect.fail(
          new ToolRefusal({
            message:
              unknown.accounts.length === 0
                ? "The user has no account in Gousset yet."
                : `No account of the user's is named "${unknown.name}"${institution === undefined ? "" : ` at "${institution}"`}. Their accounts: ${unknown.accounts.map(named).join(", ")}. Name one of these, as accounts list writes it, which also says which are kept by a noted balance.`,
            example: LIST,
          }),
        ),
      AccountNameAmbiguous: (ambiguous) => {
        const [first] = ambiguous.matches;
        const institutions = new Set(ambiguous.matches.map((match) => match.institution));

        const apart =
          institutions.size === ambiguous.matches.length
            ? "Add institution to tell them apart."
            : "Some share their institution too, so a name cannot tell them apart: ask the user to rename one in Gousset.";

        return Effect.fail(
          new ToolRefusal({
            message: `Several accounts of the user's are named "${ambiguous.name}": ${ambiguous.matches.map(named).join(", ")}. ${apart}`,
            example: again(first ?? { name: ambiguous.name, institution: null }),
          }),
        );
      },
    }),
  );
}

/** The lines of one account and one day a search reads to find its movement among them. */
const DAY_LINES = 100;

/**
 * An investment account's movement (#270), a change in value of `account`, or a loan's (#285), its
 * debt changing: counted from `since`, the balance noted before or the account's opening day (null
 * when it has none).
 */
type ValueMovement = {
  readonly kind: "investment" | "loan";
  readonly account: string;
  readonly since: string | null;
};

/**
 * The movement line a noted balance made, in Gousset's words; `search` reads it otherwise. On an
 * investment account (`value`), it is a change in value, on a loan the debt changing, not income.
 */
function movementText(
  movement: LineRow | undefined,
  search: string,
  value: ValueMovement | null,
): string {
  if (movement === undefined) {
    return `Gousset makes its movement, a line of that day: read it with ${search}`;
  }

  if (movement.amount.minor === 0) {
    return "No movement: the noted balance is the one before plus the account's other lines booked between them.";
  }

  if (value !== null) {
    const sign = movement.amount.minor > 0 ? "+" : "";
    const since = value.since === null ? "since it was opened" : `since ${value.since}`;
    const moved = { ...movement.amount, minor: Math.abs(movement.amount.minor) };
    const direction = movement.amount.minor > 0 ? "down" : "up";

    const change =
      value.kind === "loan"
        ? `the debt of ${value.account} ${direction} ${amount(moved)}`
        : `a change in value of ${value.account}`;

    return `Its movement, the line Gousset made of it: ${sign}${amount(movement.amount)}, ${change} ${since}, not income: the month gives it apart, never received nor spent. It is the noted balance less the one before (or the opening balance) and less the account's other lines booked between them, such as transfers.`;
  }

  const category =
    movement.category === null
      ? ""
      : `, an ${movement.category.kind} in ${pathText(movement.category)}`;

  return `Its movement, the line Gousset made of it: ${amount(movement.amount)}${category}. It is the noted balance less the one before (or the opening balance) and less the account's other lines booked between them, such as transfers.`;
}

type Encoded = typeof AccountsInput.Encoded;

type Named = { readonly name: string; readonly institution: string | null };

/** The name and institution a call names an account by. */
const namedBy = (account: Named) => ({
  name: account.name,
  institution: account.institution ?? undefined,
});

const refuse = (message: string, example: Encoded) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

/** A name no account of the user's has: their accounts, and the call again with the first. */
function unknownName(
  unknown: AccountNameUnknown,
  institution: string | undefined,
  action: string,
  retry: (account: Named) => Encoded,
): ToolRefusal {
  const [first] = unknown.accounts;

  if (first === undefined) {
    return new ToolRefusal({
      message: "The user has no account in Gousset yet: create one first.",
      example: call({ action: "list" }),
    });
  }

  const at = institution === undefined ? "" : ` at "${institution}"`;

  return new ToolRefusal({
    message: `No account of the user's is named "${unknown.name}"${at}. Their accounts: ${unknown.accounts.map(named).join(", ")}. Call ${action} again with one of these names.`,
    example: call(retry(first)),
  });
}

/** A name several accounts share: them, and whether their institutions tell them apart. */
function ambiguousName(
  ambiguous: AccountNameAmbiguous,
  retry: (account: Named) => Encoded,
): ToolRefusal {
  const [first] = ambiguous.matches;
  const institutions = new Set(ambiguous.matches.map((match) => match.institution));

  const apart =
    institutions.size === ambiguous.matches.length
      ? "Add institution to tell them apart."
      : "Some share their institution too, so a name cannot tell them apart: ask the user to rename one in Gousset.";

  return new ToolRefusal({
    message: `Several accounts of the user's are named "${ambiguous.name}": ${ambiguous.matches.map(named).join(", ")}. ${apart}`,
    example: call(retry(first ?? { name: ambiguous.name, institution: null })),
  });
}

/**
 * The account a call names, by name and institution; a name that names none or several is refused
 * with the names to choose from and `retry`, the call again for one of them.
 */
const accountOf = (
  owner: string,
  name: string,
  institution: string | undefined,
  action: string,
  retry: (account: Named) => Encoded,
) =>
  accountNamed(owner, name, institution).pipe(
    Effect.catchTags({
      AccountNameUnknown: (unknown) =>
        Effect.fail(unknownName(unknown, institution, action, retry)),
      AccountNameAmbiguous: (ambiguous) => Effect.fail(ambiguousName(ambiguous, retry)),
      // A failure of the database is Gousset's, not the caller's: the door says so.
      QueryFailed: Effect.die,
    }),
  );

/** Found by name a moment before, then deleted: as good as unknown. */
const gone = (name: string) =>
  refuse(`The account "${name}" is gone. List the accounts again.`, { action: "list" });

/** The receipts a refusal names, three at most, so that it stays short. */
const NAMED_RECEIPTS = 3;

/** A receipt on a movement, as a refusal names it, with its handle. */
const receiptNamed = (receipt: MovementReceipt) =>
  `"${receipt.fileName}" on the movement of ${receipt.bookedOn} (receipt: ${receipt.id})`;

/**
 * Refused while balance movements a write would delete hold receipts (#347), attached before
 * movements took none: which, with their handles, and the call that deletes the first. `deleting`
 * says what the write would delete.
 */
function receiptsKept(refusal: MovementHoldsReceipts, deleting: string) {
  const { receipts } = refusal;
  const named = receipts.slice(0, NAMED_RECEIPTS).map(receiptNamed).join(", ");
  const left = receipts.length - NAMED_RECEIPTS;
  const more = left > 0 ? `, and ${left} more` : "";
  const example = { action: "delete_receipt", receipt: receipts[0]?.id ?? "<a handle>" };

  return Effect.fail(
    new ToolRefusal({
      message: `${deleting}, with the receipts attached there: ${named}${more}. A receipt goes with its line, so this is refused. Delete them first, only on the user's word (lines show lists a line's receipts), then call again.`,
      example: `lines ${JSON.stringify(example)}`,
    }),
  );
}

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

/** A benefit account's daily cap: left out, unchanged; "", unknown; otherwise its minor units. */
const topUpCapOf = (input: AccountsInput, currency: string, retry: Encoded) =>
  input.top_up_cap === undefined
    ? Effect.succeed(undefined)
    : input.top_up_cap.trim() === ""
      ? Effect.succeed(null)
      : minorOf("top_up_cap", input.top_up_cap, currency, {
          ...retry,
          top_up_cap: minorDigits(currency) === 0 ? "2,500" : "25.00",
        });

/** A loan's borrowed amount (#396): left out, unchanged; "", unknown; otherwise its minor units. */
const borrowedOf = (input: AccountsInput, currency: string, retry: Encoded) =>
  input.borrowed === undefined
    ? Effect.succeed(undefined)
    : input.borrowed.trim() === ""
      ? Effect.succeed(null)
      : minorOf("borrowed", input.borrowed, currency, {
          ...retry,
          borrowed: minorDigits(currency) === 0 ? "150,000" : "150,000.00",
        });

/** An envelope's cap: left out, its rule's or unchanged; "", none; otherwise its minor units. */
const contributionCapOf = (input: AccountsInput, currency: string, retry: Encoded) =>
  input.contribution_cap === undefined
    ? Effect.succeed(undefined)
    : input.contribution_cap.trim() === ""
      ? Effect.succeed(null)
      : minorOf("contribution_cap", input.contribution_cap, currency, {
          ...retry,
          contribution_cap: minorDigits(currency) === 0 ? "150,000" : "150,000.00",
        });

/** Left out, undefined (the core decides); "", null (none); otherwise the text, trimmed. */
function clearedByEmpty(written: string | undefined): string | null | undefined {
  if (written === undefined) {
    return undefined;
  }

  const trimmed = written.trim();

  return trimmed === "" ? null : trimmed;
}

/** An amount a currency can hold, for the example of a refusal: JPY has no decimals. */
const sampleAmount = (currency: string) => (minorDigits(currency) === 0 ? "-1,234" : "-1,234.56");

const decodeSettings = Schema.decodeUnknownExit(AccountInput);

/** An account's settings, checked as the web form's are (core's `AccountInput`). */
function settingsOf(
  settings: typeof AccountInput.Encoded,
  example: Encoded,
): Effect.Effect<AccountInput, ToolRefusal> {
  const decoded = decodeSettings(settings);

  if (Exit.isSuccess(decoded)) {
    return Effect.succeed(decoded.value);
  }

  const issue = Cause.squash(decoded.cause);

  return Effect.fail(
    new ToolRefusal({
      message: `These settings are not valid: ${issue instanceof Error ? issue.message : "they do not match an account's"}.`,
      example: call(example),
    }),
  );
}

/** A card's current account, by the name `settles_into` gives; none when it gives none. */
const settlesIntoOf = (owner: string, input: AccountsInput, retry: Encoded) =>
  input.settles_into === undefined
    ? Effect.succeed(undefined)
    : Effect.map(
        accountOf(
          owner,
          input.settles_into,
          input.settles_into_institution,
          retry.action,
          (account) => ({
            ...retry,
            settles_into: account.name,
            settles_into_institution: account.institution ?? undefined,
          }),
        ),
        (account) => account.id,
      );

/**
 * The category an account kept by its balance sends its movements to, by the name `category` gives:
 * undefined when it gives none (an edit keeps the account's), null for "" (none).
 */
const balanceCategoryOf = (
  owner: string,
  input: AccountsInput,
  choice: AccountChoice,
  retry: Encoded,
) => {
  const written = input.category;

  if (written === undefined) {
    return Effect.succeed(undefined);
  }

  if (written.trim() === "") {
    return Effect.succeed(null);
  }

  // Before the name is looked up (#411): no name would do.
  if (!hasMovementCategory(choice)) {
    return categoryRefused("value_account", { ...retry, category: written });
  }

  return Effect.map(
    namedCategory(owner, written, input.category_kind, (name, kind) =>
      call({ ...retry, category: name, category_kind: kind }),
    ),
    (found) => found.id,
  );
};

/** A category `balanceCategoryOf` found, then gone or archived when the account was written. */
const categoryRefused = (reason: "unknown" | "archived" | "value_account", retry: Encoded) =>
  refuse(CATEGORY_REFUSALS(retry.category ?? "")[reason], { ...retry, category: "" });

const CATEGORY_REFUSALS = (name: string) =>
  ({
    archived: `The category "${name}" is archived: choose another for the account's movements, or restore it with categories first.`,
    unknown: `The category "${name}" is gone. List the categories again and name one of them.`,
    value_account:
      'An investment account (kind securities, pea, life_insurance or per) or a loan has no category for its movements: each is a change in value, neither income nor expense. Leave category out, or send "" to clear one it still has.',
  }) as const;

const SETTLEMENT_REFUSALS = {
  required:
    "A card needs settles_into: the name of the open current account it is debited from each month.",
  only_a_card:
    "Only a card is debited from a current account: leave settles_into out, or make the account a card (kind card).",
  not_open_current:
    "settles_into must be one of the user's open current accounts, and not the card itself.",
} as const;

const ENVELOPE_REFUSALS = {
  own_needs_savings_or_securities:
    "An envelope of the user's own goes on a savings or securities account (kind savings or securities); a Livret A, a PEA and life insurance have theirs already: leave envelope out.",
  no_envelope:
    "contribution_cap and envelope_key_date belong to an account under a tax envelope: make it a livret_a, a pea, a life_insurance or a per, or name an envelope of the user's own.",
} as const;

/** The call again, as an envelope refused for `reason` should have been written. */
const envelopeRetry = (reason: keyof typeof ENVELOPE_REFUSALS, retry: Encoded): Encoded =>
  reason === "no_envelope" ? { ...retry, envelope: "LDDS" } : { ...retry, kind: "savings" };

/** A bank made with an account, its name too long (#209): core refuses it, blank being none. */
const BANK_NAME_REFUSED = `A bank's name has ${MAX_INSTITUTION_NAME} characters at most. Give a shorter one, or a bank the user has, as institutions lists it.`;

const CARD_EXAMPLE: Encoded = {
  action: "create",
  name: "Deferred card",
  kind: "card",
  settles_into: "Current account",
};

/** An account's settings after a write, read back: what the caller can check it did. */
function settingsText(detail: ValuedDetail): string {
  const { account } = detail;

  const kept =
    account.mode === "balance" ? "kept by a balance noted each month" : "kept by its lines";

  const closed = account.closedOn === null ? "" : ` Closed on ${account.closedOn}.`;
  const opened = account.openedOn === null ? "" : `, opened on ${account.openedOn}`;

  return [
    `${named(account)}, ${CHOICE_NAMES[account.choice]} in ${account.currency}, ${kept}.${closed}`,
    `Opening balance: ${amount(account.openingBalance)}${opened}.`,
    ...(account.settlesInto === null
      ? []
      : [`Debited each month from: ${account.settlesInto.name}.`]),
    ...(account.kind === "benefit"
      ? [
          ORDER_TEXT[account.creditOrder],
          topUpText(account.topUpDays, account.topUpCap, account.issuerAliases),
        ]
      : []),
    ...(account.mode === "balance" ? [movementsText(account.kind, account.balanceCategory)] : []),
    ...(account.envelopeFigures === null
      ? []
      : [envelopeText(account.envelopeFigures, account.currency)]),
    ...recognisedText(account),
    figureText(detail),
  ].join("\n");
}

/** What a write on an account answers: what it did, the account's settings now, and how to read it. */
const writtenText = (owner: string, accountId: string, done: string) =>
  showAccountAtValue(owner, accountId, { limit: 1 }).pipe(
    Effect.map((detail) =>
      [
        done,
        settingsText(detail),
        `Read it with: ${call({ action: "show", ...namedBy(detail.account) })}`,
      ].join("\n\n"),
    ),
    // Written a moment before: an account deleted in between, or a failure, is Gousset's.
    Effect.catchTags({
      AccountNotFound: Effect.die,
      DayRangeRefused: Effect.die,
      QueryFailed: Effect.die,
    }),
  );

/**
 * A page of a loan's instalments (`show` with `instalments_from`, #286), after its schedule's
 * figures; refused for an account that is no loan, or a loan with no schedule yet.
 */
const instalmentsShown = (owner: string, found: AccountRecord, from: string) =>
  Effect.gen(function* () {
    if (!Schema.is(Day)(from)) {
      return yield* refuse(
        "instalments_from is a day of the calendar, written YYYY-MM-DD, as 2026-03-10.",
        { action: "show", ...namedBy(found), instalments_from: "2026-03-10" },
      );
    }

    if (found.kind !== "loan") {
      return yield* refuse(
        `${named(found)} is no loan: only a loan's schedule has instalments. Read its lines with show, without instalments_from.`,
        { action: "show", ...namedBy(found) },
      );
    }

    const schedule = yield* loanSchedule(owner, found.id);

    if (schedule === null) {
      return yield* refuse(
        `${named(found)} has no amortization schedule yet, so no instalment to read: give it the bank's table first.`,
        { action: "schedule", ...namedBy(found), schedule: SCHEDULE_EXAMPLE },
      );
    }

    return [scheduleText(schedule), instalmentsText(schedule, from)].join("\n\n");
  });

const show = (owner: string, input: AccountsInput) => {
  const { name } = input;

  if (name === undefined) {
    return refuse("show needs the account's name, as list writes it.", {
      action: "show",
      name: "Current account",
    });
  }

  const linesCount = input.lines ?? DEFAULT_LINES;

  return Effect.gen(function* () {
    const found = yield* accountOf(owner, name, input.institution, "show", (account) => ({
      action: "show",
      ...namedBy(account),
    }));

    if (input.instalments_from !== undefined) {
      return yield* instalmentsShown(owner, found, input.instalments_from);
    }

    const shown = yield* showAccountAtValue(owner, found.id, {
      limit: linesCount,
      before: input.before,
    });

    const deletion = yield* accountDeletion(owner, found.id);
    // Only a loan has a schedule (#286): no other account's page reads one.
    const schedule = found.kind === "loan" ? yield* loanSchedule(owner, found.id) : null;

    return showText(shown, deletion, linesCount, schedule);
  }).pipe(
    Effect.catchTags({
      AccountNotFound: () => gone(name),
      // The default days always make a valid range.
      DayRangeRefused: Effect.die,
      QueryFailed: Effect.die,
    }),
  );
};

const create = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { name, kind } = input;

    if (name === undefined || kind === undefined) {
      return yield* refuse(
        `create needs name and kind (${ACCOUNT_CHOICES.join(", ")}); the other settings have defaults.`,
        { action: "create", name: "Livret A", kind: "livret_a", institution: "Riverside Bank" },
      );
    }

    const retry: Encoded = { action: "create", name, kind, institution: input.institution };
    const currency = input.currency ?? "EUR";

    const openingBalanceMinor =
      input.opening_balance === undefined
        ? 0
        : yield* minorOf("opening_balance", input.opening_balance, currency, {
            ...retry,
            currency,
            opening_balance: sampleAmount(currency),
          });

    const settings = yield* settingsOf(
      {
        name,
        choice: kind,
        institution: input.institution,
        currency,
        mode: input.mode ?? "lines",
        openingBalanceMinor,
        openedOn: input.opened_on,
        settlesIntoAccountId: yield* settlesIntoOf(owner, input, retry),
        creditOrder: input.credit_order,
        balanceCategoryId: yield* balanceCategoryOf(owner, input, kind, retry),
        topUpDays: input.top_up_days,
        topUpCapMinor: yield* topUpCapOf(input, currency, retry),
        issuerAliases: input.issuer_aliases,
        ownEnvelope: clearedByEmpty(input.envelope),
        contributionCapMinor: yield* contributionCapOf(input, currency, retry),
        envelopeKeyDate: clearedByEmpty(input.envelope_key_date),
        borrowedMinor: yield* borrowedOf(input, currency, retry),
      },
      retry,
    );

    const created = yield* createAccount(owner, settings).pipe(
      Effect.catchTags({
        SettlementRefused: (refusal) =>
          refuse(
            SETTLEMENT_REFUSALS[refusal.reason],
            refusal.reason === "only_a_card" ? retry : { ...CARD_EXAMPLE, name },
          ),
        BalanceCategoryRefused: (refusal) =>
          categoryRefused(refusal.reason, { ...retry, category: input.category }),
        EnvelopeRefused: (refusal) =>
          refuse(ENVELOPE_REFUSALS[refusal.reason], envelopeRetry(refusal.reason, retry)),
        InstitutionNameRefused: () =>
          refuse(BANK_NAME_REFUSED, {
            action: "create",
            name,
            kind,
            institution: "Riverside Bank",
          }),
        QueryFailed: Effect.die,
      }),
    );

    return yield* writtenText(owner, created.id, `Created ${named(created)}.`);
  });

/** Whether an edit gives something to change. */
const changesSomething = (input: AccountsInput) =>
  [
    input.kind,
    input.currency,
    input.mode,
    input.opening_balance,
    input.opened_on,
    input.settles_into,
    input.credit_order,
    input.top_up_days,
    input.top_up_cap,
    input.issuer_aliases,
    input.envelope,
    input.contribution_cap,
    input.envelope_key_date,
    input.borrowed,
    input.category,
    input.new_name,
    input.new_institution,
    input.iban,
    input.number,
  ].some((value) => value !== undefined);

/** The settings an edit leaves as they are, as the edit form sends them back with the rest. */
const edit = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { name } = input;

    if (name === undefined || !changesSomething(input)) {
      return yield* refuse(
        "edit needs the account's name, as list writes it, and what to change: kind, currency, mode, opening_balance, opened_on, settles_into, credit_order, top_up_days, top_up_cap, issuer_aliases, envelope, contribution_cap, envelope_key_date, borrowed, category, new_name, new_institution, iban or number.",
        { action: "edit", name: name ?? "Current account", new_name: "Everyday account" },
      );
    }

    const found: AccountRecord = yield* accountOf(
      owner,
      name,
      input.institution,
      "edit",
      (account) => ({ ...input, ...namedBy(account) }),
    );

    const retry: Encoded = { ...input, ...namedBy(found) };
    const iban = clearedByEmpty(input.iban);

    // Decoded apart from the other settings, for its refusal to write a call that passes.
    if (iban !== undefined && iban !== null && !Schema.is(Iban)(iban)) {
      return yield* refuse(
        'iban is not an IBAN: its check digits do not hold. Copy it whole, as the bank writes it, or "" to clear the account\'s.',
        { ...retry, iban: "" },
      );
    }

    const choice = input.kind ?? choiceOf(found.kind, found.envelope);
    const currency = input.currency ?? found.currency;

    // The stored opening balance is minor units: in a currency with other digits it would read
    // as another amount (12,345 for 123.45 EUR in JPY), so the edit must say it anew.
    if (
      input.opening_balance === undefined &&
      found.openingBalanceMinor !== 0 &&
      minorDigits(currency) !== minorDigits(found.currency)
    ) {
      return yield* refuse(
        `The opening balance of ${named(found)} is ${amount({ minor: found.openingBalanceMinor, currency: found.currency })}, and ${currency} has other decimals: give opening_balance in ${currency} with the new currency.`,
        { ...retry, opening_balance: sampleAmount(currency) },
      );
    }

    // The daily cap is minor units too (#28): the same holds for it.
    if (
      input.top_up_cap === undefined &&
      found.topUpCapMinor !== null &&
      minorDigits(currency) !== minorDigits(found.currency)
    ) {
      return yield* refuse(
        `The daily cap of ${named(found)} is ${amount({ minor: found.topUpCapMinor, currency: found.currency })}, and ${currency} has other decimals: give top_up_cap in ${currency} with the new currency, or "" for none.`,
        { ...retry, top_up_cap: minorDigits(currency) === 0 ? "2,500" : "25.00" },
      );
    }

    const openingBalanceMinor =
      input.opening_balance === undefined
        ? found.openingBalanceMinor
        : yield* minorOf("opening_balance", input.opening_balance, currency, {
            ...retry,
            opening_balance: sampleAmount(currency),
          });

    // A card keeps its current account unless the edit names another; any other kind has none.
    const kept = choice === "card" ? (found.settlesIntoAccountId ?? undefined) : undefined;
    const settlesInto = (yield* settlesIntoOf(owner, input, retry)) ?? kept;

    const settings = yield* settingsOf(
      {
        name: input.new_name ?? found.name,
        choice,
        institution: input.new_institution ?? found.institution ?? undefined,
        currency,
        mode: input.mode ?? found.mode,
        openingBalanceMinor,
        openedOn: input.opened_on ?? found.openedOn ?? undefined,
        settlesIntoAccountId: settlesInto,
        creditOrder: input.credit_order,
        // Left out, the account keeps its category (#31), its top-up days and cap (#28), its
        // issuer's other names (#215).
        balanceCategoryId: yield* balanceCategoryOf(owner, input, choice, retry),
        topUpDays: input.top_up_days,
        topUpCapMinor: yield* topUpCapOf(input, currency, retry),
        issuerAliases: input.issuer_aliases,
        // Left out, the envelope's values stay, or take its rule's when it changes; a new currency
        // drops a cap of the old one (#253).
        ownEnvelope: clearedByEmpty(input.envelope),
        contributionCapMinor: yield* contributionCapOf(input, currency, retry),
        envelopeKeyDate: clearedByEmpty(input.envelope_key_date),
        borrowedMinor: yield* borrowedOf(input, currency, retry),
        iban,
        number: clearedByEmpty(input.number),
      },
      retry,
    );

    yield* editAccount(owner, found.id, settings).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(name),
        CurrencyLocked: () =>
          refuse(
            `The currency of ${named(found)} cannot change: it has lines or balances, whose amounts would change meaning. Create another account in ${currency} instead.`,
            { action: "create", name: found.name, kind: choice, currency },
          ),
        SettlementRefused: (refusal) =>
          refuse(
            SETTLEMENT_REFUSALS[refusal.reason],
            refusal.reason === "only_a_card"
              ? { action: "edit", ...namedBy(found), kind: "card", settles_into: "Current account" }
              : { action: "edit", ...namedBy(found), settles_into: "Current account" },
          ),
        BalanceCategoryRefused: (refusal) => categoryRefused(refusal.reason, retry),
        EnvelopeRefused: (refusal) =>
          refuse(ENVELOPE_REFUSALS[refusal.reason], envelopeRetry(refusal.reason, retry)),
        InstitutionNameRefused: () =>
          refuse(BANK_NAME_REFUSED, {
            action: "edit",
            ...namedBy(found),
            new_institution: "Riverside Bank",
          }),
        MovementHoldsReceipts: (refusal) =>
          receiptsKept(
            refusal,
            `Keeping ${named(found)} by its lines would delete its balance movements`,
          ),
        IbanTaken: (taken) =>
          refuse(
            `${named(taken)} has this IBAN already, and one IBAN is one account's. If it is ${named(found)}'s, clear it there first.`,
            { action: "edit", ...namedBy(taken), iban: "" },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return yield* writtenText(owner, found.id, `Saved the changes to ${named(found)}.`);
  });

/** The account a call that needs only a name acts on. */
const namedAccount = (owner: string, input: AccountsInput, action: "close" | "reopen" | "delete") =>
  input.name === undefined
    ? refuse(`${action} needs the account's name, as list writes it.`, {
        action,
        name: "Old savings",
      })
    : accountOf(owner, input.name, input.institution, action, (account) => ({
        action,
        ...namedBy(account),
      }));

const close = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const found = yield* namedAccount(owner, input, "close");
    const closedOn = input.closed_on ?? (yield* today);

    yield* closeAccount(owner, found.id, closedOn).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(found.name),
        AccountAlreadyClosed: (closed) =>
          refuse(
            `${named(found)} is closed already, since ${closed.closedOn}. To close it on another day, reopen it first.`,
            { action: "reopen", ...namedBy(found) },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return yield* writtenText(
      owner,
      found.id,
      `Closed ${named(found)} on ${closedOn}: it keeps its lines and leaves the totals.`,
    );
  });

const reopen = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const found = yield* namedAccount(owner, input, "reopen");

    yield* reopenAccount(owner, found.id).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(found.name),
        AccountNotClosed: () =>
          refuse(`${named(found)} is open: there is nothing to reopen.`, {
            action: "close",
            ...namedBy(found),
          }),
        QueryFailed: Effect.die,
      }),
    );

    return yield* writtenText(
      owner,
      found.id,
      `Reopened ${named(found)}: it counts in the totals again.`,
    );
  });

const NOTE_EXAMPLE: Encoded = {
  action: "note_balance",
  name: "Mortgage",
  day: "2026-10-31",
  balance: "-149,500.00",
};

/**
 * Removes the balance noted on `day` (#274), with its movement: `note_balance` with `balance` "".
 * The day is never guessed: removing today's by default would remove what the caller did not name.
 */
const removeNoted = (owner: string, found: AccountRecord, day: string | undefined) =>
  Effect.gen(function* () {
    const retry: Encoded = { ...NOTE_EXAMPLE, ...namedBy(found), balance: "" };

    if (day === undefined) {
      return yield* refuse(
        'Removing a noted balance needs its day: balance "" removes the balance noted on day.',
        retry,
      );
    }

    const removed = yield* removeBalance(owner, found.id, day).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(found.name),
        AccountKeptByLines: () =>
          refuse(`${named(found)} is kept by its lines: it has no noted balance to remove.`, {
            action: "show",
            ...namedBy(found),
          }),
        BalanceNotNoted: () =>
          refuse(
            `${named(found)} has no balance noted on ${day}: there is nothing to remove. Its noted balances' movements are among its lines.`,
            { action: "show", ...namedBy(found) },
          ),
        MovementHoldsReceipts: (refusal) =>
          receiptsKept(
            refusal,
            `Removing the balance noted on ${day} on ${named(found)} would delete its movement line`,
          ),
        QueryFailed: Effect.die,
      }),
    );

    return yield* writtenText(
      owner,
      found.id,
      `Removed: the balance of ${amount({ minor: removed.minor, currency: found.currency })} noted on ${day} on ${named(found)}, with its movement line. The next noted balance's movement now counts from the one before it, or from the opening balance.`,
    );
  });

const note = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { name, balance } = input;

    if (name === undefined || balance === undefined) {
      return yield* refuse(
        "note_balance needs the account's name and its balance, a decimal in its currency; day is today when left out.",
        NOTE_EXAMPLE,
      );
    }

    const found = yield* accountOf(owner, name, input.institution, "note_balance", (account) => ({
      ...input,
      ...namedBy(account),
    }));

    if (balance.trim() === "") {
      return yield* removeNoted(owner, found, input.day);
    }

    const day = input.day ?? (yield* today);
    const retry: Encoded = { ...input, ...namedBy(found), day };

    const minor = yield* minorOf("balance", balance, found.currency, {
      ...retry,
      balance: sampleAmount(found.currency),
    });

    const noted = yield* noteBalance(owner, found.id, day, minor).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(name),
        AccountKeptByLines: () =>
          refuse(
            `${named(found)} is kept by its lines: its balance comes from them, and a balance is noted only on an account kept by a noted balance (or as its cash's value on an investment account). Import its statement instead, or edit it to mode balance.`,
            { action: "edit", ...namedBy(found), mode: "balance" },
          ),
        QueryFailed: Effect.die,
      }),
    );

    const held = amount({ minor, currency: found.currency });

    // An investment account kept by its lines: what is noted is its cash's value alone (#253).
    const cashOnly = found.kind === "investment" && found.mode === "lines";

    const notedText = cashOnly
      ? `Noted: the cash alone of ${named(found)}, its euro fund, was worth ${held} at the end of ${day}; its movement is the interest since the value before.`
      : `Noted: ${named(found)} held ${held} at the end of ${day}.`;

    const correctedText = cashOnly
      ? `Corrected: the cash alone of ${named(found)} was worth ${held} at the end of ${day}`
      : `Corrected: ${named(found)} held ${held} at the end of ${day}`;

    const done =
      noted.replacedMinor === null
        ? notedText
        : `${correctedText}, in place of the ${amount({ minor: noted.replacedMinor, currency: found.currency })} noted before; the next noted balance's movement is made again too.`;

    // The movement line Gousset made of it (#31), among that day's lines of the account.
    const page = yield* searchLines(owner, {
      accountId: found.id,
      from: day,
      to: day,
      limit: DAY_LINES,
    }).pipe(
      Effect.catchTags({
        // The search is of one valid day; a database failure is Gousset's.
        LineSearchRefused: Effect.die,
        QueryFailed: Effect.die,
      }),
    );

    const search = `lines ${JSON.stringify({ action: "search", account: found.name, institution: found.institution ?? undefined, from: day, to: day })}`;

    // On an investment account, the movement is a change in value (#270), counted from the balance
    // noted before, else from the account's opening; on one kept by its lines, the interest of its
    // cash (#253), said with its category as any other movement.
    const before = yield* notedBefore(owner, found.id, day).pipe(
      Effect.catchTag("QueryFailed", Effect.die),
    );

    const value =
      (found.kind === "investment" && !cashOnly) || found.kind === "loan"
        ? { kind: found.kind, account: named(found), since: before ?? found.openedOn }
        : null;

    return yield* writtenText(
      owner,
      found.id,
      [
        done,
        movementText(
          page.lines.find((line) => line.fromBalance),
          search,
          value,
        ),
      ].join("\n"),
    );
  });

const isLineId = Schema.is(LineId);
const decodeDay = Schema.decodeUnknownExit(Day);

/** Where a credit's handle comes from: the lines tool's search, which gives each line's. */
const SEARCH_LINES = 'lines {"action":"search"}';

const refuseToSearch = (message: string) =>
  Effect.fail(new ToolRefusal({ message, example: SEARCH_LINES }));

const LINE_UNKNOWN =
  "No line of the user's has this handle. Find the credit with the lines tool, whose search gives each line's handle (add account to keep to the benefit account), and copy it.";

/** The day a credit expires on, or null for none (`""`). */
function expiryOf(written: string, example: Encoded): Effect.Effect<string | null, ToolRefusal> {
  if (written === "") {
    return Effect.succeed(null);
  }

  const decoded = decodeDay(written);

  if (Exit.isSuccess(decoded)) {
    return Effect.succeed(decoded.value);
  }

  const issue = Cause.squash(decoded.cause);

  return Effect.fail(
    new ToolRefusal({
      message: `expires_on is a day, YYYY-MM-DD, or "" to take the expiry away: ${issue instanceof Error ? issue.message : "this is neither"}`,
      example: call(example),
    }),
  );
}

/** What a credit's expiry now is, on its account: its credits and what expires when. */
const expirySetText = (
  owner: string,
  lineId: string,
  accountId: string,
  expiresOn: string | null,
) =>
  showAccount(owner, accountId, { limit: 1 }).pipe(
    Effect.map((detail) => {
      const credit = detail.credits?.open.find((each) => each.lineId === lineId);

      const which =
        credit === undefined || credit.creditedOn === null
          ? `The credit on ${named(detail.account)}`
          : `The credit of ${credit.creditedOn} on ${named(detail.account)}, ${credit.label === null || credit.label === "" ? "(no label)" : credit.label},`;

      const now = expiresOn === null ? "now has no expiry." : `now expires on ${expiresOn}.`;

      return [`${which} ${now}`, creditsText(detail) ?? ""].join("\n\n");
    }),
    // Set a moment before: an account deleted in between, or a failure, is Gousset's.
    Effect.catchTags({
      AccountNotFound: Effect.die,
      DayRangeRefused: Effect.die,
      QueryFailed: Effect.die,
    }),
  );

const setExpiry = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { line, expires_on: written } = input;

    const needs =
      'set_expiry needs line and expires_on: the credit\'s handle, as lines search gives it, and a day, or "" to take the expiry away.';

    if (line === undefined) {
      return yield* refuseToSearch(needs);
    }

    if (!isLineId(line)) {
      return yield* refuseToSearch(LINE_UNKNOWN);
    }

    const example: Encoded = { action: "set_expiry", line, expires_on: "2027-01-31" };

    if (written === undefined) {
      return yield* refuse(needs, example);
    }

    const expiresOn = yield* expiryOf(written, example);

    const set = yield* setCreditExpiry(owner, line, expiresOn).pipe(
      Effect.catchTags({
        LineNotFound: () => refuseToSearch(LINE_UNKNOWN),
        NotACredit: () =>
          refuseToSearch(
            "This line is no credit of a benefit account: only money that came into a benefit account, a counted line above zero, expires. Find the credit with the lines tool's search.",
          ),
        ExpiryBeforeCredit: (early) =>
          refuse(
            `A credit cannot expire before the day it was credited, ${early.creditedOn}: give that day or a later one.`,
            { action: "set_expiry", line, expires_on: early.creditedOn },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return yield* expirySetText(owner, set.lineId, set.accountId, set.expiresOn);
  });

/** A loan's amortization schedule as a bank's table writes it (#286): three rows of a made-up loan. */
export const SCHEDULE_EXAMPLE = [
  "date;instalment;interest;insurance;capital;capital left",
  "2026-02-10;640.00;208.00;25.00;407.00;119593.00",
  "2026-03-10;640.00;207.00;25.00;408.00;119185.00",
  "2026-04-10;640.00;206.00;25.00;409.00;118776.00",
].join("\n");

/** The columns a schedule cannot do without, as a refusal names them. */
const NEEDED_COLUMNS = [
  ["day", "a day"],
  ["interest", "interest"],
  ["capital", "capital"],
  ["left", "capital left"],
] as const satisfies ReadonlyArray<readonly [ScheduleColumn, string]>;

const COLUMNS_SAID =
  "Its first line names its columns, in English or French: a day (date, date d'échéance), interest (intérêts), capital (amortissement) and capital left (capital restant dû); instalment (mensualité) and insurance (assurance) when it has them; others are read past.";

/** The row a refusal names: rows count from the first line after the header. */
const rowText = (row: number | undefined) =>
  row === undefined ? "A row" : `Row ${row} (row 1 is the first line after the header)`;

/** Why a schedule was refused (#286), naming its row, each reason in its own words. */
export function scheduleRefusedText(refused: ScheduleRefused, loan: AccountRecord): string {
  const row = rowText(refused.row);

  switch (refused.reason) {
    case "empty": {
      return `The schedule has no instalment: give the bank's table whole, a header line, then one line per instalment. ${COLUMNS_SAID}`;
    }

    case "too_many": {
      return `The schedule has more than ${MAX_SCHEDULE_ROWS} instalments, fifty years of monthly ones, or more than ${MAX_SCHEDULE_TEXT.toLocaleString("en-US")} characters: give this loan's table alone, one line per instalment.`;
    }

    case "columns": {
      const missing = (refused.detail ?? "").split(", ");

      const words = NEEDED_COLUMNS.flatMap(([column, said]) =>
        missing.includes(column) ? [said] : [],
      );

      return `The schedule's header names no column for ${words.length === 0 ? "what it needs" : words.join(", ")}. ${COLUMNS_SAID}`;
    }

    case "day": {
      return `${row} has no day that can be read: "${refused.detail ?? ""}". Write a day as 2026-03-10 or 10/03/2026.`;
    }

    case "amount": {
      const which = refused.detail === undefined ? "an amount" : `an amount (${refused.detail})`;

      return `${row} has ${which} that cannot be read: write each amount in ${loan.currency}, as 1234.56 or 1234,56; a sign is read past.`;
    }

    case "order": {
      return `${row} is due on ${refused.detail ?? "a day"}, not after the row before it: the rows go oldest first, one day each.`;
    }

    case "sum": {
      return `${row}: its instalment is not its interest, insurance and capital added up, to the cent. Check it against the bank's table, or leave the instalment column out.`;
    }

    case "capital_left": {
      return `${row}: its capital left is not the row before's less this row's capital. Check it against the bank's table: every row chains from the capital owed before the first row, its capital and capital left. Only the last row may close the debt at 0 with a rounding gap, of ${amount({ minor: MAX_WRITTEN_OFF_MINOR, currency: loan.currency })} at most.`;
    }

    case "over_borrowed": {
      return `${row}: the capital repaid up to it passes the capital owed before the first row, its capital and capital left. Check the rows against the bank's table.`;
    }

    case "not_a_loan": {
      return `${named(loan)} is no loan: a schedule goes to an account of kind loan. Find the loan's name with accounts {"action":"list"}, or create the loan with kind loan.`;
    }

    case "changed": {
      return `${named(loan)} changed while its schedule was read (its kind or its currency): nothing was kept. Send the schedule again.`;
    }
  }
}

/** The lines a schedule set again freed (#286): each a whole expense again. */
export function freedText(freed: ReadonlyArray<FreedLine>): ReadonlyArray<string> {
  if (freed.length === 0) {
    return [];
  }

  return [
    [
      "Freed, each a whole expense again (no instalment of this schedule has its day and amount):",
      ...freed.map(
        (line) =>
          `- ${line.bookedOn}: ${amount(line.amount)}, ${JSON.stringify(line.label)}; line: ${line.id}`,
      ),
    ].join("\n"),
  ];
}

/**
 * Sets a loan's amortization schedule from the bank's table (#286), in place of the one before:
 * the lines paying its instalments are found and split again. The table is never written back in a
 * refusal: up to 600 rows would pass an error's size, so the example is a table of three.
 */
const setSchedule = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { name, schedule: table } = input;

    if (name === undefined || table === undefined) {
      return yield* refuse(
        "schedule needs the loan's name, as list writes it, and schedule: the bank's amortization table as text, a header line naming its columns, then one line per instalment.",
        { action: "schedule", name: name ?? "Home loan", schedule: SCHEDULE_EXAMPLE },
      );
    }

    const found = yield* accountOf(owner, name, input.institution, "schedule", (account) => ({
      action: "schedule",
      ...namedBy(account),
      schedule: SCHEDULE_EXAMPLE,
    }));

    const { schedule, freed } = yield* setLoanSchedule(owner, found.id, table, input.mid_loan).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(name),
        ScheduleRefused: (refused) =>
          refuse(
            scheduleRefusedText(refused, found),
            refused.reason === "not_a_loan"
              ? { action: "schedule", name: "Home loan", schedule: SCHEDULE_EXAMPLE }
              : { action: "schedule", ...namedBy(found), schedule: SCHEDULE_EXAMPLE },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return [
      `The schedule of ${named(found)} is set: ${schedule.instalments.length} instalment(s) read and checked, in place of any schedule before. A line that paid an instalment of the same day and amount keeps it, as it was left; the lines paying the others were found and split.`,
      ...freedText(freed),
      scheduleText(schedule),
      `Read it with the instalments around today: ${call({ action: "show", ...namedBy(found) })}`,
    ].join("\n\n");
  });

const remove = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const found = yield* namedAccount(owner, input, "delete");

    const deleted = yield* deleteAccount(owner, found.id).pipe(
      Effect.catchTags({
        AccountNotFound: () => gone(found.name),
        AccountNotEmpty: (refusal) =>
          refuse(
            `${named(found)} cannot be deleted: ${refusedText(found, refusal.holdings)} Delete is only for an account made by mistake that holds nothing.`,
            found.closedOn === null
              ? { action: "close", ...namedBy(found) }
              : { action: "show", ...namedBy(found) },
          ),
        QueryFailed: Effect.die,
      }),
    );

    const { rules } = deleted;

    const changed =
      rules.length === 0
        ? []
        : [
            `Changed ${counted(rules.length, "rule")} that named it, kept with the user's rules (rules tool):`,
            ...rules.map((each) => ruleChangeText(each, named(found))),
          ];

    return [
      `Deleted ${named(found)}: it held nothing, and is gone from the user's accounts for good.`,
      ...changed,
      `Read the accounts with: ${call({ action: "list" })}`,
    ].join("\n");
  });

/** A name as the caller gave it, cut so that one long argument never fills an error. */
const clipped = (text: string) =>
  text.length > MAX_INSTITUTION_NAME ? `${text.slice(0, MAX_INSTITUTION_NAME - 1)}…` : text;

/** What the banks' list says of a bank's look (#204, #209): only what the user chose. */
function lookNote(look: Look): string {
  const color = look.color === null ? "" : `, colour ${look.color}`;

  return look.logo === null ? color : `${color}, a logo`;
}

/** How many accounts are at a bank, the closed ones said apart. */
function bankAccountsText(bank: InstitutionSummary): string {
  const { open, closed } = bank.accounts;
  const all = open + closed;

  if (all === 0) {
    return "no account";
  }

  return closed === 0 ? counted(all, "account") : `${counted(all, "account")} (${closed} closed)`;
}

/** A bank's total: its open accounts' balances, per currency, never converted. */
function bankTotalsText(totals: ReadonlyArray<Money> | undefined): string {
  if (totals === undefined || totals.length === 0) {
    return "no open account";
  }

  return totals.length === 1
    ? `total ${totals.map(amount).join("")}`
    : `totals per currency, not converted: ${totals.map(amount).join(", ")}`;
}

const BANKS = call({ action: "institutions" });

const NO_BANK_EXAMPLE: Encoded = {
  action: "edit",
  name: "Current account",
  new_institution: "Northbank",
};

/**
 * The user's banks (#209), as the accounts page groups the accounts by bank: each with how many
 * accounts are at it, its look, and the total of its open ones, loans included.
 */
function banksText(banks: ReadonlyArray<InstitutionSummary>, list: AccountList): string {
  if (banks.length === 0) {
    return `The user has no bank yet: an account's institution names one, made with it, as in ${call(NO_BANK_EXAMPLE)}`;
  }

  const totalsOf = (id: string) =>
    list.byInstitution.find((group) => group.institution?.id === id)?.totals;

  const atNone = list.byInstitution.find((group) => group.institution === null);

  const none =
    atNone === undefined
      ? []
      : [`Open accounts at no bank: ${atNone.accounts.length}; ${bankTotalsText(atNone.totals)}.`];

  return [
    `The user's ${counted(banks.length, "bank")}, by name (bank: its accounts; its open accounts' total at the end of ${list.day}, loans included):`,
    ...banks.map(
      (bank) =>
        `- ${bank.name}: ${bankAccountsText(bank)}${lookNote(bank.look)}; ${bankTotalsText(totalsOf(bank.id))}.`,
    ),
    ...none,
    "Change a bank with institution_edit, merge two spellings of one bank with institution_merge, and give an account another bank with edit and new_institution.",
  ].join("\n");
}

const banksListed = (owner: string) =>
  Effect.gen(function* () {
    const banks = yield* listInstitutions(owner);
    const list = yield* listAccounts(owner);

    return banksText(banks, list);
  }).pipe(Effect.catchTag("QueryFailed", Effect.die));

/**
 * The user's bank a call names: by its exact name, or in another case when only one bank is so
 * named; refused with the user's banks and `retry`, the call again for one of them (another than
 * `except`, when there is one).
 */
const bankOf = (
  owner: string,
  name: string,
  action: string,
  retry: (bank: string) => Encoded,
  except?: string,
) =>
  Effect.gen(function* () {
    const banks = yield* listInstitutions(owner).pipe(Effect.catchTag("QueryFailed", Effect.die));
    const [first] = banks;

    if (first === undefined) {
      return yield* refuse(
        "The user has no bank yet: an account's institution names one, made with it.",
        NO_BANK_EXAMPLE,
      );
    }

    const written = name.trim();
    const alike = banks.filter((bank) => bank.name.toLowerCase() === written.toLowerCase());
    const [like] = alike;

    const found =
      banks.find((bank) => bank.name === written) ?? (alike.length === 1 ? like : undefined);

    if (found === undefined) {
      const other = like ?? banks.find((bank) => bank.id !== except) ?? first;
      const exactly = alike.length > 1 ? " exactly" : "";

      return yield* refuse(
        `No bank of the user's is named "${clipped(written)}"${exactly}. Their banks: ${banks.map((bank) => bank.name).join(", ")}. Call ${action} again with one of these names, as institutions lists it.`,
        retry(other.name),
      );
    }

    return { found, banks };
  });

const bankGone = (name: string) =>
  refuse(`The bank "${clipped(name)}" is gone: it was just merged or deleted.`, {
    action: "institutions",
  });

/** The colour asked for: a key of the palette, or null for the automatic one. */
const colorOf = (color: LookColor | "automatic"): LookColor | null =>
  color === "automatic" ? null : color;

const decodeBase64 = Schema.decodeUnknownExit(Schema.Uint8ArrayFromBase64);

const LOGO_KIB = LOGO_MAX_BYTES / 1024;

/** What a refused logo is retried with: another picture, never "", which removes the bank's own. */
const LOGO_RETRY = `<base64 of a PNG, JPEG or WebP, ${LOGO_KIB} KiB at most>`;

const LOGO_REFUSALS = {
  empty: 'logo holds no byte: give the picture\'s bytes in base64 ("" removes the logo).',
  too_large: `logo is over ${LOGO_KIB} KiB: give a smaller picture (the user can shrink it).`,
  type: "logo is neither PNG, JPEG nor WebP, by its bytes (SVG and others are refused): give one of the three, in base64.",
} as const satisfies { readonly [Reason in LogoRefusal]: string };

/**
 * The logo an `institution_edit` gives: undefined when it gives none, null for "" (the logo
 * removed), else its bytes, checked as the logo route checks them before anything is written.
 */
function logoOf(
  logo: string | undefined,
  retry: Encoded,
): Effect.Effect<Uint8Array | null | undefined, ToolRefusal> {
  if (logo === undefined) {
    return Effect.succeed(undefined);
  }

  const written = logo.replaceAll(/\s/g, "");

  if (written === "") {
    return Effect.succeed(null);
  }

  const decoded = decodeBase64(written);

  if (Exit.isFailure(decoded)) {
    return refuse("logo is not valid base64: give the picture's bytes in base64.", retry);
  }

  const checked = checkLogo(decoded.value);

  return Result.isFailure(checked)
    ? refuse(LOGO_REFUSALS[checked.failure], retry)
    : Effect.succeed(decoded.value);
}

const setBankLogo = (owner: string, bank: InstitutionSummary, logo: Uint8Array, retry: Encoded) =>
  setInstitutionLogo(owner, bank.id, logo).pipe(
    Effect.map(() => `${bank.name}'s logo is set: Gousset shows it beside each of its accounts.`),
    Effect.catchTags({
      InstitutionNotFound: () => bankGone(bank.name),
      InstitutionLogoRefused: (refused) => refuse(LOGO_REFUSALS[refused.reason], retry),
      QueryFailed: Effect.die,
    }),
  );

const removeBankLogo = (owner: string, bank: InstitutionSummary) =>
  removeInstitutionLogo(owner, bank.id).pipe(
    Effect.map(() => `${bank.name} has no logo any more: its initials are shown.`),
    Effect.catchTags({
      InstitutionNotFound: () => bankGone(bank.name),
      QueryFailed: Effect.die,
    }),
  );

/** A bank's name, its colour or its logo (#209), as the settings change them. */
const editBank = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { institution } = input;

    if (
      institution === undefined ||
      [input.new_name, input.color, input.logo].every((value) => value === undefined)
    ) {
      return yield* refuse(
        "institution_edit needs institution, the bank's name as institutions lists it, and what to change: new_name, color or logo.",
        { action: "institution_edit", institution: institution ?? "Northbank", color: "teal" },
      );
    }

    // The call again, its logo's base64 left out: up to 350,000 characters would pass an error's.
    const again = (bank: string): Encoded => ({
      action: "institution_edit",
      institution: bank,
      new_name: input.new_name === undefined ? undefined : clipped(input.new_name),
      color: input.color,
      logo: input.logo === undefined ? undefined : LOGO_RETRY,
    });

    const { found } = yield* bankOf(owner, institution, "institution_edit", again);
    const retry = again(found.name);
    // Checked before any write, so that a refused logo changes nothing.
    const logo = yield* logoOf(input.logo, retry);

    const change = {
      name: input.new_name,
      color: input.color === undefined ? undefined : colorOf(input.color),
    };

    const edited =
      change.name === undefined && change.color === undefined
        ? found
        : yield* editInstitution(owner, found.id, change).pipe(
            Effect.catchTags({
              InstitutionNotFound: () => bankGone(found.name),
              InstitutionNameRefused: (refused) =>
                refuse(
                  refused.reason === "blank"
                    ? "new_name cannot be blank: give the bank's new name."
                    : `new_name is at most ${MAX_INSTITUTION_NAME} characters: give a shorter name.`,
                  { action: "institution_edit", institution: found.name, new_name: "Northbank" },
                ),
              InstitutionNameTaken: (taken) =>
                refuse(
                  `Another bank of the user's is named "${taken.name}" already: merge ${found.name} into it instead, its accounts moving there.`,
                  { action: "institution_merge", institution: found.name, into: taken.name },
                ),
              QueryFailed: Effect.die,
            }),
          );

    const renamed =
      edited.name === found.name
        ? []
        : [`Renamed the bank ${found.name} to ${edited.name}: its accounts follow.`];

    const colored =
      input.color === undefined
        ? []
        : [
            `${edited.name}'s avatar is now drawn on ${edited.look.color ?? "an automatic colour, chosen from its name"}.`,
          ];

    const logoDone =
      logo === undefined
        ? []
        : [
            logo === null
              ? yield* removeBankLogo(owner, edited)
              : yield* setBankLogo(owner, edited, logo, again(edited.name)),
          ];

    return [...renamed, ...colored, ...logoDone, `Read the banks with: ${BANKS}`].join("\n");
  });

/** Two spellings of one bank merged by the user (#209): the accounts move to the one kept. */
const mergeBanks = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { institution, into } = input;

    if (institution === undefined || into === undefined) {
      return yield* refuse(
        "institution_merge needs institution, the bank merged away, and into, the bank kept, each named as institutions lists it.",
        {
          action: "institution_merge",
          institution: institution ?? "NorthBank",
          into: into ?? "Northbank",
        },
      );
    }

    const from = yield* bankOf(owner, institution, "institution_merge", (bank) => ({
      action: "institution_merge",
      institution: bank,
      into: clipped(into),
    }));

    const kept = yield* bankOf(
      owner,
      into,
      "institution_merge",
      (bank) => ({ action: "institution_merge", institution: from.found.name, into: bank }),
      from.found.id,
    );

    const other = kept.banks.find((bank) => bank.id !== from.found.id);

    const merged = yield* mergeInstitutions(owner, from.found.id, kept.found.id).pipe(
      Effect.catchTags({
        InstitutionNotFound: (missing) =>
          bankGone(missing.institutionId === from.found.id ? from.found.name : kept.found.name),
        InstitutionMergeRefused: () =>
          other === undefined
            ? refuse(
                `${from.found.name} is the user's only bank: a bank is merged into another one, never into itself.`,
                { action: "institutions" },
              )
            : refuse(
                `${from.found.name} cannot be merged into itself: into names the bank kept, another one.`,
                { action: "institution_merge", institution: from.found.name, into: other.name },
              ),
        QueryFailed: Effect.die,
      }),
    );

    return [
      `Merged ${merged.merged} into ${merged.into.name}: ${counted(merged.accountsMoved, "account")} moved, and ${merged.merged} deleted. ${merged.into.name} now has ${bankAccountsText(merged.into)}${lookNote(merged.into.look)}.`,
      `Read the banks with: ${BANKS}`,
    ].join("\n");
  });

/** A bank no account is at, deleted (#209); one with accounts is refused, saying how to empty it. */
const deleteBank = (owner: string, input: AccountsInput) =>
  Effect.gen(function* () {
    const { institution } = input;

    if (institution === undefined) {
      return yield* refuse(
        "institution_delete needs institution: the bank's name, as institutions lists it.",
        { action: "institutions" },
      );
    }

    const { found, banks } = yield* bankOf(owner, institution, "institution_delete", (bank) => ({
      action: "institution_delete",
      institution: bank,
    }));

    const other = banks.find((bank) => bank.id !== found.id);

    const deleted = yield* deleteInstitution(owner, found.id).pipe(
      Effect.catchTags({
        InstitutionNotFound: () => bankGone(found.name),
        InstitutionHasAccounts: (held) =>
          refuse(
            `${held.name} cannot be deleted: ${counted(held.accounts, "account")}, open or closed, ${held.accounts === 1 ? "is" : "are"} at it. Merge it into another bank with institution_merge, its accounts moving there, or give each account another bank with edit and new_institution ("" for none) first.`,
            other === undefined
              ? { action: "list" }
              : { action: "institution_merge", institution: held.name, into: other.name },
          ),
        QueryFailed: Effect.die,
      }),
    );

    return [
      `Deleted the bank ${deleted.name}: no account was at it.`,
      `Read the banks with: ${BANKS}`,
    ].join("\n");
  });

/** The accounts family (docs/mcp.md, "Tools"): read, created and changed as the accounts page does. */
export const accountsTool = defineTool<
  AccountsInput,
  Encoded,
  AccountStore | LineStore | CategoryStore | UserData | Institutions | Investments
>({
  name: "accounts",
  title: "Accounts",
  description: DESCRIPTION,
  // A repeated create makes a second account.
  idempotent: false,
  input: AccountsInput,
  example: { action: "create", name: "Livret A", kind: "livret_a", institution: "Riverside Bank" },
  access: {
    list: "read",
    show: "read",
    create: "write",
    edit: "write",
    close: "write",
    reopen: "write",
    note_balance: "write",
    set_expiry: "write",
    schedule: "write",
    delete: "write",
    institutions: "read",
    institution_edit: "write",
    institution_merge: "write",
    institution_delete: "write",
  },
  help: {
    actions: {
      list: {
        line: "every account by group with its balance today, each group's totals per currency, closed accounts apart (reads).",
        detail: [INTRO_HELP, LIST_HELP, ENVELOPE_HELP, USE_HELP].join("\n\n"),
        example: { action: "list" },
      },
      show: {
        line: "one account's balance, its last lines, the check against its statement, a benefit account's credits, a loan's schedule (reads).",
        detail: [
          SHOW_HELP,
          ENVELOPE_HELP,
          "show also gives a loan's schedule, with its instalments around today.",
          "It heads with what the account's page heads with, by kind: a current account's balance today; a deferred card's amount to be debited from its current account, for how many purchases since its last debit, and its last three debits; a savings account's balance and its envelope's cap; a loan's capital left and its schedule; a benefit account's restricted balance and what expires when; an investment account's value, its positions with its cash; a closed account's day and what was on it when it closed, saying when no line took that money out. Money in and out this month only for an account money moves through (current, card, benefit). Then its lines by month, newest first, how many and their sum, the last 12 months that have lines.",
          USE_HELP,
          NAMING_HELP,
          fieldsHelp(["name", "institution", "lines", "before", "instalments_from"]),
        ].join("\n\n"),
        example: { action: "show", name: "Livret A", institution: "Riverside Bank" },
      },
      create: {
        line: "a new account, by name and kind; a repeat makes a second one (writes).",
        detail: [
          WRITES_HELP,
          CREATE_HELP,
          NAMING_HELP,
          EXAMPLES_HELP,
          fieldsHelp(CREATE_FIELDS),
        ].join("\n\n"),
        example: {
          action: "create",
          name: "Deferred card",
          kind: "card",
          settles_into: "Current account",
          opening_balance: "-120.40",
        },
      },
      edit: {
        line: "changes only what it is given (writes).",
        detail: [
          "`edit` changes only what it is given.",
          "It takes the fields of create (help about create), each as it is said there, and these:",
          fieldsHelp(["new_name", "new_institution", "iban", "number"]),
          NAMING_HELP,
          "iban and number are what an imported file recognises the account by, so that it goes to it with no question; show gives them. An account learns them from the first file given to it, by imports' account or by the user's answer on the import screen, and learns them again from each file given to it so. Set one here, or \"\" to clear one learned by mistake: the next file naming it then waits for its account. An IBAN is checked (its check digits) and is one account's only: one another account has is refused, naming it. A number is the file's ACCTID, exactly as written; two accounts may share one, and their file then waits for the user's choice.",
        ].join("\n\n"),
        example: { action: "edit", name: "Livret A", new_name: "Rainy day" },
      },
      close: {
        line: "keeps the lines and leaves the totals (writes).",
        detail: [
          "`close` keeps the lines and leaves the totals; `reopen` undoes it.",
          fieldsHelp(["closed_on"]),
          NAMING_HELP,
        ].join("\n\n"),
        example: { action: "close", name: "Deferred card" },
      },
      reopen: {
        line: "undoes close (writes).",
        detail: "`close` keeps the lines and leaves the totals; `reopen` undoes it.",
        example: { action: "reopen", name: "Deferred card" },
      },
      note_balance: {
        line: "the balance of an account kept by a noted balance, one a day, with its movement line (writes).",
        detail: [
          '`note_balance`: the balance of an account kept by a noted balance (`mode` balance), one a day (`""` removes it); it makes the day\'s movement line, in its `category`.',
          fieldsHelp(["day", "balance"]),
          NAMING_HELP,
        ].join("\n\n"),
        example: {
          action: "note_balance",
          name: "Mortgage",
          day: "2026-10-31",
          balance: "-149500",
        },
      },
      set_expiry: {
        line: "when a benefit credit expires, by its line's handle (writes).",
        detail: [
          "`set_expiry`: when a benefit credit expires, by its handle from the `lines` tool.",
          fieldsHelp(["line", "expires_on"]),
          NAMING_HELP,
        ].join("\n\n"),
        example: {
          action: "set_expiry",
          line: "<a handle lines search gave>",
          expires_on: "2026-12-31",
        },
      },
      schedule: {
        line: "a loan's amortization schedule, from the bank's table, in place of the one before (writes).",
        detail: [
          "schedule (a write): a loan's amortization schedule, the bank's table in the schedule field, in place of the one before: each line paying an instalment is split, its interest and insurance an expense, its capital the debt going down, set aside.",
          fieldsHelp(["schedule", "mid_loan"]),
        ].join("\n\n"),
        example: {
          action: "schedule",
          name: "Mortgage",
          schedule:
            "date;instalment;interest;insurance;capital;capital left\n2026-02-10;640.00;208.00;25.00;407.00;119593.00\n2026-03-10;640.00;207.00;25.00;408.00;119185.00",
        },
      },
      delete: {
        line: "removes for good an account made by mistake that holds nothing, only on the user's word (writes).",
        detail:
          "delete (a write), only on the user's word, removes for good an account made by mistake that holds nothing (no line of any source, no balance, no import done or under way, an opening balance of 0, no card debited from it, no subject naming it) and changes the rules that name it, each turned off or rid of its condition account is not it, which the answer lists; show lists first what keeps it and what becomes of those rules. One that holds anything is refused with what it holds: close it instead, which keeps its history.",
        example: { action: "delete", name: "Livret A" },
      },
      institutions: {
        line: "the user's banks by name, each with its accounts, its look, and its open accounts' total per currency, loans included (reads).",
        detail:
          "institutions: the user's banks by name, each with its accounts, its look, and its open accounts' total per currency, loans included.\n\nNo argument. Each bank comes with how many accounts are at it, the closed ones said apart, its look (its avatar's colour when one was chosen, and a logo when it has one) and the total of its open accounts at the end of today, per currency, never converted, loans included; the open accounts at no bank come last, with their total. A bank is made by an account's institution, on create or on edit with new_institution, the user's bank of that exact name, made when none has it; with no bank yet, the answer says so with that call. The other bank actions name a bank as this list writes it.",
        example: { action: "institutions" },
      },
      institution_edit: {
        line: "a bank's new_name (its accounts follow), color, logo, in one call (writes).",
        detail: `institution_edit (a write): a bank's new_name (its accounts follow), color, logo.\n\ninstitution names the bank as institutions lists it: its exact name, or another case when only one bank is so named. Give at least one of: new_name, the bank's new name (not blank, ${MAX_INSTITUTION_NAME} characters at most), which every account at it follows; color, the bank's avatar colour, one of ${LOOK_COLORS.join(", ")}, or automatic: chosen from its name; logo, its logo in base64, PNG, JPEG or WebP by its bytes, ${LOGO_KIB} KiB at most, shown beside each of its accounts, "" removes it and its initials are shown. The logo is checked before anything is written: a refused one changes nothing, and the refusal writes the call again without its base64. Refused, saying what to do: no institution, or nothing to change; an unknown bank (the answer lists the user's banks); a blank or too long new_name; a new_name another bank has already (the answer proposes institution_merge into it); a logo that is not base64, holds no byte, is over ${LOGO_KIB} KiB, or is neither PNG, JPEG nor WebP (SVG among them).`,
        example: {
          action: "institution_edit",
          institution: "Northbank",
          new_name: "North Bank",
          color: "teal",
        },
      },
      institution_merge: {
        line: "moves the accounts of institution to into, which keeps its look, then deletes institution (writes).",
        detail:
          "institution_merge (a write): moves the accounts of institution to into, which keeps its look, taking the other's colour or logo when it has none, then deletes institution.\n\nFor two spellings of one bank. institution is the bank merged away, into the bank kept, by name, each as institutions lists it. Every account at institution, open or closed, moves to into; into keeps its name, its colour and its logo, taking the other's colour or logo when it has none; then institution is deleted. The answer says how many accounts moved and what into now has. Refused, saying what to do: institution or into left out; an unknown bank (the answer lists the user's banks); a bank merged into itself; a bank just merged or deleted.",
        example: { action: "institution_merge", institution: "NorthBank", into: "Northbank" },
      },
      institution_delete: {
        line: "deletes a bank no account is at, open or closed (writes).",
        detail:
          'institution_delete (a write): a bank no account is at, open or closed.\n\ninstitution names the bank as institutions lists it. Only a bank no account is at, open or closed, is deleted, with its logo. Refused, saying what to do: no institution; an unknown bank (the answer lists the user\'s banks); a bank an account is at: merge it into another bank with institution_merge, its accounts moving there, or give each account another bank with edit and new_institution ("" for none) first.',
        example: { action: "institution_delete", institution: "Lakeside Bank" },
      },
    },
    fields: FIELD_HELP,
  },
  run: (input, caller) => {
    switch (input.action) {
      case "list": {
        // A failure of the database is Gousset's, not the caller's: the door says so.
        return valuedAccounts(caller.userId).pipe(
          Effect.map(listText),
          Effect.catchTag("QueryFailed", Effect.die),
        );
      }

      case "show": {
        return show(caller.userId, input);
      }

      case "create": {
        return create(caller.userId, input);
      }

      case "edit": {
        return edit(caller.userId, input);
      }

      case "close": {
        return close(caller.userId, input);
      }

      case "reopen": {
        return reopen(caller.userId, input);
      }

      case "note_balance": {
        return note(caller.userId, input);
      }

      case "set_expiry": {
        return setExpiry(caller.userId, input);
      }

      case "schedule": {
        return setSchedule(caller.userId, input);
      }

      case "delete": {
        return remove(caller.userId, input);
      }

      case "institutions": {
        return banksListed(caller.userId);
      }

      case "institution_edit": {
        return editBank(caller.userId, input);
      }

      case "institution_merge": {
        return mergeBanks(caller.userId, input);
      }

      case "institution_delete": {
        return deleteBank(caller.userId, input);
      }
    }
  },
});
