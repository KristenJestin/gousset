import {
  MAX_NOTE,
  MAX_SHARES,
  accountNamed,
  classifyLine,
  deleteReceipt,
  fundExpense,
  lineExpensesOf,
  lineMerchant,
  lineTransferOf,
  linkLine,
  linkLines,
  notePurchaseOrLine,
  pairEveryLine,
  pairLineWithAccount,
  pairLines,
  refuseRefund,
  ruleWords,
  searchLines,
  showLine,
  withLinePurchase,
  withPurchases,
  splitLine,
  subjectNamed,
  unfundExpense,
  unlinkLine,
  unpairLine,
} from "@gousset/core";
import type {
  AccountStore,
  CategoryStore,
  EntryKind,
  Expense,
  ExpensePart,
  Expenses,
  FundRefused,
  FundedExpense,
  LineDetail,
  LineExpenses,
  LineBank,
  LineInstalment,
  LineMerchant,
  LineNotClassifiable,
  LineCashMove,
  LineTransferSide,
  LinePage,
  LinePlanned,
  LinePurchase,
  LineRow,
  LineTrade,
  LineStore,
  LineTransfer,
  LinkRefused,
  Merchants,
  PairingSummary,
  Receipt,
  ReceiptStorage,
  Subscriptions,
  RefundProposal,
  RestOf,
  SplitRefused,
  SubjectName,
  TransferRefused,
  TransferSide,
  Transfers,
} from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { minorDigits } from "@gousset/import";
import { Effect, Match, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import { MOVEMENT, accountToWrite, amount, named } from "./accounts";
import { benchmarkCurrency, namedCategory, pathText } from "./categories";
import { merchantNamed } from "./merchants";
import { proposedRule } from "./rules";
import { RECEIPT_TYPES, sizeText } from "./receipt-words";
import { detachPaybackCall, subjectPathOf } from "./subjects";

/** The lines `search` gives when none are asked for, and the most: 100 fit the result's budget. */
const DEFAULT_LINES = 50;
const MAX_LINES = 100;

const LinesInput = Schema.Struct({
  action: Schema.Literals([
    "search",
    "show",
    "pair",
    "classify",
    "unpair",
    "link",
    "unlink",
    "split",
    "note",
    "refuse_refund",
    "delete_receipt",
  ]).annotate({ description: "See the description." }),
  text: Schema.optional(
    Schema.String.annotate({
      description: "search: a piece of the label, memo, counterparty or note.",
    }),
  ),
  account: Schema.optional(
    Schema.String.annotate({
      description:
        "An account's name. search: its lines; pair, classify: one kept by its balance, in place of other.",
    }),
  ),
  institution: Schema.optional(
    Schema.String.annotate({ description: "The account's bank, when two share its name." }),
  ),
  subject: Schema.optional(
    Schema.String.annotate({ description: "search: a subject's path or name." }),
  ),
  merchant: Schema.optional(
    Schema.String.annotate({ description: "search: a merchant's name, as merchants lists it." }),
  ),
  from: Schema.optional(Schema.String.annotate({ description: "search: YYYY-MM-DD, included." })),
  to: Schema.optional(Schema.String.annotate({ description: "search: YYYY-MM-DD, included." })),
  amount_min: Schema.optional(
    Schema.String.annotate({ description: 'search: a decimal, of the absolute amount ("40").' }),
  ),
  amount_max: Schema.optional(Schema.String.annotate({ description: "search: the same way." })),
  to_review: Schema.optional(
    Schema.Boolean.annotate({ description: "search: true for the lines to review only." }),
  ),
  limit: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_LINES })).annotate({
      description: `search: 1 to ${MAX_LINES}; ${DEFAULT_LINES} if left out.`,
    }),
  ),
  after: Schema.optional(
    Schema.String.annotate({ description: "search: as the result's next call writes it." }),
  ),
  line: Schema.optional(
    Schema.String.annotate({ description: "The line's handle, as search gives it." }),
  ),
  // Said by the description's `note` line; its help has the rest (#457).
  note: Schema.optional(Schema.String),
  receipt: Schema.optional(
    Schema.String.annotate({ description: "The receipt's handle, as show gives it." }),
  ),
  other: Schema.optional(
    Schema.String.annotate({ description: "pair, classify: the other side's handle." }),
  ),
  into: Schema.optional(
    Schema.String.annotate({ description: "link: a handle of the expense to join." }),
  ),
  lines: Schema.optional(
    Schema.NonEmptyArray(Schema.String).annotate({
      description: "link: several handles in place of line, all or none.",
    }),
  ),
  shares: Schema.optional(
    Schema.Array(
      Schema.Struct({
        category: Schema.String,
        amount: Schema.String,
        subjects: Schema.optional(Schema.Array(Schema.String)),
      }),
    )
      .check(Schema.isMaxLength(MAX_SHARES))
      .annotate({
        description: "split: shares adding up to the line's absolute amount.",
      }),
  ),
  kind: Schema.optional(Schema.Literals(["transfer", "expense", "income"])),
  category: Schema.optional(
    Schema.String.annotate({
      description: "search, classify: as categories list writes it.",
    }),
  ),
});

type LinesInput = typeof LinesInput.Type;

// The detail of each action, read with help (#329): moved from the description, never lost.
const SEARCH_HELP = `\`search\` finds lines by a piece of their label, memo or counterparty (\`text\`, any case), one account (\`account\`), a period (\`from\`, \`to\`, YYYY-MM-DD, both included), an amount range (\`amount_min\`, \`amount_max\`), or the lines to review (\`to_review: true\`, listed only then: near duplicates held, transfers whose other side the user chooses, and every counted line still classified by default, that is not classified yet); newest first, with how many match in all, each line's category and its handle. A noted balance's movement on an investment account or a loan is said as a change in value, neither income nor expense, with no category. A line that paid a planned payment's occurrence says it before its handle, with the day it was due: "pays Phone - Mobileco (2026-03-01)". A purchase's, sale's, dividend's or fee's cash line on an investment account is written as that operation in place of its label, "purchase of 20 EXAMPLE WORLD INDEX (operation, counts in no month)": it has no category and counts in no month's figure; \`show\` gives its label, and \`investments\` its position. A deposit's or a withdrawal's cash line there is written as one too, with its transfer's other account, "deposit (operation), transfer from Everyday account", or "withdrawal (operation), no transfer paired yet": paired it counts as any transfer, unpaired as an income or an expense in its category. A paired transfer's side on any other account says it in place of the category too, "transfer to Stock savings plan" on the side money left by, "transfer from Everyday account" on the side it came in by; a line proposed as a transfer and not paired yet reads as any line. Two more filters narrow it (#415): one merchant (\`merchant\`, whatever labels the bank wrote for it) and one category (\`category\`, a parent's with its children's). \`text\` finds the user's own note on a line too (#457), and a noted line says it, \`note "two games"\`, cut when long: \`show\` gives it whole. A line that pays an instalment of a purchase the user marked as paid in instalments (\`merchants\` \`edit\` with \`instalments\`) says which, "instalment 2 of 4 of NordTech" ("instalment 2 of NordTech" when the count is unknown), with the purchase's note.`;

const SHOW_HELP = `\`show\` gives one line by that handle: its account, days, amount (and the amount in another currency), label, memo, counterparty, category, expiry, the line a held one looks like, its transfer, and the import it came from or how it was made. A paired transfer's side gives "Category: transfer to <account>" (or "from"), with its transfer's detail below. A noted balance's movement on an investment account or a loan is a change in value, with no category. It gives the user's own note on the line, when it has one. A line that pays an instalment of a purchase paid in instalments names the purchase: which instalment, how many are paid (of how many, when known), its total so far, its next and last instalment; its note and its receipts are then the purchase's, those of all its lines.`;

const NOTE_HELP = `Writes, with the write scope: \`note\` puts the user's own words on \`line\`, ${MAX_NOTE} characters at most, trimmed, in place of the note it had; \`"note":""\` removes it. Write only what the user said, never translated. The note is that bank line's alone: lines linked into one expense (a purchase and its refund) each keep their own, and a split line's shares are one line, so one note. Any line takes one, a held line or a side of a transfer included. One exception: on an instalment of a purchase paid in instalments, the note is the purchase's, kept on its first line and shown on each of them; once the mark is taken back, that first line keeps it. \`search\` finds it with \`text\`, \`show\` gives it. Refused, with what to do: a note too long, and a handle that names no line (a line thrown away has none).`;

const CLASSIFY_HELP = `Writes, with the write scope: \`classify\` says what \`line\` is, by \`kind\`: "transfer", "expense" or "income". With "expense" or "income", the line goes in \`category\`, named as \`categories\` list writes it (any case): a name alone is the top-level category of that name, else its one child; "Parent > Child" names a child. Without \`category\`, the kind's fallback. \`kind\` may be left out with a category: the line's own. Kept as the user's choice: no rule changes it unasked. The answer proposes the \`rules\` call that classifies lines like it the same way from then on. Refused, with what to do: a line held, discarded or of no amount (no expense nor income), a side of a transfer (unpair it first), a line split across several expenses, a kind or category of the other kind than the line's (money out is an expense, money in an income), an archived category, an unknown or ambiguous category name (with the names to choose from), a category with "transfer".`;

const PAIR_HELP = `\`pair\` pairs \`line\` and \`other\` as one transfer, never spending; \`line\` alone: its only candidate; neither: every clear pair. \`classify\` \`kind\` "transfer" is the same; \`unpair\` undoes it. Refused: lines of one account or direction, a paired line, several candidates. With \`account\` in place of \`other\`, an account kept by its balance: Gousset makes its side, which its noted balances' movements then leave out; refused for an account kept by its lines or of another currency.`;

const EXPENSE_HELP = `An expense counts once, at payments less refunds. \`link\` adds \`line\` to \`into\`'s expense: a payment if its money goes the same way (75 paid 25 + 50 on two accounts), else a refund; \`unlink\` undoes it. \`split\` spreads it over categories. Refused: transfer sides, held lines, another currency, a refund above the net cost, linking a split line. \`show\` gives the expense and purchases it may cancel.`;

const NAMES_HELP = `\`account\` is the name as \`accounts\` lists it (any case); add \`institution\` when two accounts share it. An unknown or ambiguous name is refused with the names to choose from. Amounts are decimal strings in each account's own currency, without sign or currency, compared with the line's absolute amount: a -42.90 EUR payment matches "amount_min":"40". A period that ends before it starts, an amount that is no decimal, or an \`after\` no result gave is refused. \`limit\` is 1 to ${MAX_LINES} lines, ${DEFAULT_LINES} by default; when more remain, the result writes the exact next call with \`after\`: copy it.`;

const EXAMPLES_HELP = `Examples: {"action":"search","text":"corner cafe","account":"Current account","institution":"Riverside Bank","from":"2026-10-01"} · {"action":"search","amount_min":"40","amount_max":"45.50"} · {"action":"show","line":"<a handle search gave>"} · {"action":"classify","line":"<a handle search gave>","kind":"expense","category":"Groceries > Bakery"} · {"action":"pair","line":"<a handle search gave>","account":"Gift card"}`;

// What the action field said of these four, moved with the rest (#329).
const LINK_HELP =
  "link: a line becomes a payment or a refund of another line's expense; a side of a transfer from a benefit account funds it, which keeps its cost (writes).";

const UNLINK_HELP = "unlink: a line leaves its expense, or unfunds (writes).";

const REFUSE_REFUND_HELP =
  "refuse_refund: a line coming back that show proposes as a refund is none: an ordinary income, counted as received, never proposed again; a maybe refund counts as no income until the user confirms it (link) or refuses it (writes).";

const DELETE_RECEIPT_HELP =
  "delete_receipt: deletes one of a line's receipts and its file, for good, only on the user's word; show lists them with their handles. Attaching one is the browser's: MCP carries no file (writes).";

// What each field's description said before it shrank to what a call needs (#329).
const FIELD_HELP = {
  text: "search: a piece of the label, memo or counterparty's name, any case. The user's note too; a purchase's note in instalments is its first line's, so the search finds that line alone; merchant, the purchase's, finds the others.",
  account:
    "search: one account's lines, by its name as accounts lists it (any case). pair, classify: in place of other, an account kept by its balance, whose side Gousset makes.",
  institution:
    "search, pair, classify: the account's bank or issuer, when two accounts share the name.",
  subject:
    'search: the lines of the expenses attached to this subject or to one within it, by its path ("House > Garden shed") or its own name, as subjects lists it.',
  merchant:
    'search: the lines that paid this merchant, by its name as merchants lists it (any case), whatever labels the bank wrote for it; "Riverside Bakery" finds the lines of every label it holds. An unknown name is refused with close names.',
  from: "search: booked on or after this day, YYYY-MM-DD.",
  to: "search: booked on or before this day, YYYY-MM-DD.",
  amount_min:
    'search: the least absolute amount, a decimal in each account\'s currency ("40", "12.50").',
  amount_max: "search: the greatest absolute amount, the same way.",
  to_review:
    "search: true for the lines to review only: near duplicates held, lines whose transfer's other side the user chooses among several, and every counted line still classified by default (not classified yet).",
  limit: `search: how many lines, 1 to ${MAX_LINES}; ${DEFAULT_LINES} if left out.`,
  after:
    "search: an opaque handle to read on, exactly as the result's next call gives it. Never made up.",
  line: "show, pair, classify, unpair, link, unlink, split, refuse_refund: the line's handle, as search gives it. note takes it too.",
  note: `note: the user's own words, ${MAX_NOTE} characters at most; "" removes the line's note.`,
  receipt: "delete_receipt: the receipt's handle, as show gives it after each receipt.",
  other:
    "pair, classify: the handle of the transfer's other side; left out, the line's only candidate.",
  into: "link: the handle of a line of the expense that line joins or funds: one of its payments or refunds.",
  lines:
    'link: in place of line, several handles that join into\'s expense in one call, all or none: the refunds of one purchase show proposes together; leave one out to keep it apart. ["<a refund\'s handle>","<another\'s>"].',
  shares: [
    `split: 1 to ${MAX_SHARES} shares, adding up to the line's absolute amount; one share puts the line back in one category. A 75 line: [{"category":"Groceries","amount":"30"},{"category":"Home","amount":"45"}].`,
    "Each share's category: A category of the line's kind, named as for classify.",
    'Its amount: Its share, a decimal in the account\'s currency, without sign nor currency ("30", "12.50").',
    'Its subjects: Its subjects, by path or name, as subjects lists them; [] for none; left out, the subjects the line had. A 75 line for the van and the trip: [{"category":"Transport > Fuel","amount":"40","subjects":["Van"]},{"category":"Transport > Fuel","amount":"35","subjects":["Alps 2026"]}].',
  ].join("\n\n"),
  kind: "classify: what the line is: transfer (one side of money moved between two of the user's accounts), expense (money out) or income (money in), in category, or in that kind's fallback when category is left out. Left out with a category: the line's own kind.",
  category:
    'search: the lines with an entry in this category, by its name as categories list writes it (any case): a parent takes its children\'s lines too, "Groceries > Bakery" only that child\'s; kind (expense or income) tells apart two categories of one name. classify, with kind expense or income: the category as categories list writes it (any case): a name alone is the top-level category of that name, else its one child; "Parent > Child" names a child. Left out: the kind\'s fallback.',
};

const DESCRIPTION = `Every line of the user's accounts, as the bank wrote it: search across accounts, read one, say what it is. Use it for "when did I pay this shop?", "what was this 42.90?", "which import brought this line?", "put this line in Groceries". Use \`accounts\` instead for balances and one account's latest lines, \`month\` for where the money went, \`categories\` to list or change the categories themselves.

search and show only read; the others write, with the write scope:
- \`search\`: lines by text, account, subject, merchant, category, period, amount, or the lines to review; newest first, each with its handle.
- \`show\`: one line by that handle, all that is known of it.
- \`classify\`: says what \`line\` is, by \`kind\` ("transfer", "expense" or "income"), in \`category\`.
- \`pair\`: \`line\` and \`other\` as one transfer, never spending; \`unpair\` undoes it.
- \`link\`: adds \`line\` to \`into\`'s expense, as a payment, a refund or its funding; \`unlink\` undoes it.
- \`split\`: spreads a line over categories, in \`shares\`.
- \`note\`: the user's own words on a line, in \`note\`; "" removes them.
- \`refuse_refund\`: a line \`show\` proposes as a refund is none: an ordinary income.
- \`delete_receipt\`: deletes one of a line's receipts and its file, for good, only on the user's word.

Refused, with what to do and a valid call: an unknown or ambiguous name, a held line, a transfer's side where an expense is needed, a category of the other kind. Every action's detail and refusals are in its help: {"action":"help","about":"classify"}.`;

const call = (input: typeof LinesInput.Encoded) => `lines ${JSON.stringify(input)}`;

/** The search's own arguments, as the caller gave them: the next call repeats them. */
function searchArguments(input: LinesInput): typeof LinesInput.Encoded {
  return {
    action: "search",
    text: input.text,
    account: input.account,
    institution: input.institution,
    subject: input.subject,
    merchant: input.merchant,
    category: input.category,
    kind: input.kind,
    from: input.from,
    to: input.to,
    amount_min: input.amount_min,
    amount_max: input.amount_max,
    to_review: input.to_review,
    limit: input.limit,
  };
}

const quoted = (label: string) => (label === "" ? "(no label)" : `"${label}"`);

/** A line's label, quoted; a movement of a noted balance has none, and is named so (#31). */
const labelOf = (line: { readonly label: string; readonly fromBalance: boolean }) =>
  line.fromBalance ? `(${MOVEMENT})` : quoted(line.label);

/**
 * A trade's cash line (#455), said as the operation it is: "purchase of 20 EXAMPLE WORLD INDEX
 * (operation, counts in no month)".
 */
function tradeText({ kind, quantity, security }: LineTrade): string {
  // A custody fee names no security; a fee on one is charged on it, not made of it.
  const link = kind === "fee" ? " on " : " of ";

  const what =
    quantity === null
      ? security === null
        ? kind
        : `${kind}${link}${security.name}`
      : `${kind} of ${quantity} ${security?.name ?? ""}`;

  return `${what} (operation, counts in no month)`;
}

/**
 * A deposit's or a withdrawal's cash line (#482), said as the operation it is, with its transfer:
 * "deposit (operation), transfer from Everyday account", or that it has none.
 */
function cashMoveText({ kind, other }: LineCashMove): string {
  const way = kind === "deposit" ? "from" : "to";

  return other === null
    ? `${kind} (operation), no transfer paired yet`
    : `${kind} (operation), transfer ${way} ${named(other)}`;
}

/**
 * A paired transfer's side on any account (#557), said in place of the category: "transfer to
 * Stock savings plan" on the side money left by, "transfer from Everyday account" on the other.
 */
const transferSideText = ({ direction, other }: LineTransferSide) =>
  `transfer ${direction} ${named(other)}`;

/**
 * How a listed line reads (#413): by its merchant's name, the bank's label beside it, as the user
 * tidied it up; by its label alone when it paid no one known (a transfer). A line that names no one
 * (a fee, interest, a loan's instalment) reads by its bank, or by "Instalment of <loan>" (#418).
 */
const readingOf = (line: LineRow) => {
  const trade = line.trade ?? null;

  if (trade !== null) {
    return tradeText(trade);
  }

  const cashMove = line.cashMove ?? null;

  if (cashMove !== null) {
    return cashMoveText(cashMove);
  }

  if (line.fromBalance) {
    return labelOf(line);
  }

  if (line.merchant !== null) {
    return `${quoted(line.merchant.name)} (bank label ${quoted(line.label)})`;
  }

  if (line.bank === null) {
    return labelOf(line);
  }

  const name =
    line.bank.loan === null ? line.bank.institution?.name : `Instalment of ${line.bank.loan}`;

  if (name === undefined) {
    return labelOf(line);
  }

  // Said once for a fee: "Northbank" is the bank; an instalment names its bank beside its loan.
  const bank =
    line.bank.loan === null || line.bank.institution === null
      ? ""
      : `${line.bank.institution.name}, `;

  return `${quoted(name)} (${bank}bank label ${quoted(line.label)})`;
};

function amountsText(input: LinesInput): Array<string> {
  const min = input.amount_min?.trim() ?? "";
  const max = input.amount_max?.trim() ?? "";

  if (min === "" && max === "") {
    return [];
  }

  const range =
    min === "" ? `at most ${max}` : max === "" ? `at least ${min}` : `between ${min} and ${max}`;

  return [`an absolute amount ${range} in the account's currency`];
}

/** The filters the search understood, in words. */
function filtersText(
  input: LinesInput,
  account: string | undefined,
  subject: string | undefined,
  merchant: string | undefined,
  category: string | undefined,
): string {
  const text = input.text?.trim() ?? "";

  const filters = [
    ...(text === "" ? [] : [`containing "${text}"`]),
    ...(account === undefined ? [] : [`in ${account}`]),
    ...(subject === undefined
      ? []
      : [`of expenses attached to ${subject} or to a subject within it`]),
    ...(merchant === undefined ? [] : [`that paid ${merchant}`]),
    ...(category === undefined ? [] : [`in ${category} or a category within it`]),
    ...(input.from === undefined ? [] : [`booked from ${input.from}`]),
    ...(input.to === undefined ? [] : [`booked until ${input.to}`]),
    ...amountsText(input),
  ];

  const kind =
    input.to_review === true
      ? "to review (near duplicates held, transfers whose other side the user chooses, and counted lines still classified by default: not classified yet)"
      : "counted (add to_review: true for the lines to review)";

  return filters.length === 0 ? `every line ${kind}` : `lines ${kind}, ${filters.join(", ")}`;
}

/** A line's subjects, by name; nothing for a line of none, as most are. */
const subjectsText = (subjects: ReadonlyArray<SubjectName>) =>
  subjects.length === 0 ? "" : `; subjects: ${subjects.map((each) => each.name).join(", ")}`;

/** How a noted balance's movement on an investment account or a loan is flagged (#411). */
export const VALUE_CHANGE = "change in value, neither income nor expense";

/** How a line that may be a refund, not answered yet, is flagged wherever it is listed (#208). */
export const MAYBE_REFUND = "maybe a refund, not counted as income until the user answers";

/** The purchase a meal card's top-up paid the rest of (#417), as the operations page says it. */
function restText(restOf: RestOf): string {
  const shop = restOf.merchant === null ? "a purchase" : `the ${restOf.merchant.name} purchase`;

  return `rest of ${shop} of ${restOf.bookedOn}`;
}

/** How much of a note a listed line says: `show` gives it whole. */
const LISTED_NOTE = 120;

/** The user's note on a listed line (#457), on the row's one line; nothing for most lines. */
function listedNote(note: string | null): string {
  if (note === null) {
    return "";
  }

  const [...characters] = note.replaceAll(/\s+/g, " ");

  return characters.length > LISTED_NOTE
    ? `, note "${characters.slice(0, LISTED_NOTE).join("")}…"`
    : `, note "${characters.join("")}"`;
}

function rowText(line: LineRow): string {
  const rest = line.restOf === null ? "" : `, ${restText(line.restOf)}`;
  const held = line.toReview ? ", to review" : "";
  const side = line.transfer ?? null;

  const category =
    side !== null
      ? `, ${transferSideText(side)}`
      : line.category === null
        ? ""
        : `, in ${pathText(line.category)}`;

  const value = line.valueChange ? `, ${VALUE_CHANGE}` : "";
  const payback = line.payback === null ? "" : `, pays back ${line.payback.name}`;
  const maybe = line.maybeRefund ? `, ${MAYBE_REFUND}` : "";

  // The occurrence it paid (#454), last before the handle, which stays at the end of the line.
  const planned = line.planned ?? null;
  const pays = planned === null ? "" : `; pays ${planned.payment.name} (${planned.dueOn})`;
  const purchase = line.purchase ?? null;
  const instalment = purchase === null ? "" : `, ${instalmentOfText(purchase)}`;

  return `- ${line.bookedOn}, ${named(line.account)}: ${amount(line.amount)}, ${readingOf(line)}${rest}${instalment}${listedNote(line.note ?? null)}${category}${value}${payback}${held}${maybe}${subjectsText(line.subjects)}${pays}; line: ${line.id}`;
}

/** A page of the search: how many match, the filters, the lines, and the call that reads on. */
function searchText(
  page: LinePage,
  input: LinesInput,
  names: {
    readonly account?: string;
    readonly subject?: string;
    readonly merchant?: string;
    readonly category?: string;
  },
): string {
  const header = `${page.total} line(s) match: ${filtersText(input, names.account, names.subject, names.merchant, names.category)}. Lines booked after today are not shown.`;

  if (page.lines.length === 0) {
    return `${header}\n\nNo line on this page.`;
  }

  const lines = [
    `These ${page.lines.length}, newest first (booked on, account: amount, label, category, subjects if any; the handle show and classify take):`,
    ...page.lines.map(rowText),
  ];

  const next =
    page.next === null
      ? []
      : [
          `More lines remain. Read them with: ${call({ ...searchArguments(input), after: page.next })}`,
        ];

  return [header, [...lines, ...next].join("\n")].join("\n\n");
}

/** The formats as people write them; the detail carries the stored name. */
const FORMAT_NAMES = new Map([
  ["ofx", "OFX"],
  ["qfx", "QFX"],
  ["qif", "QIF"],
  ["camt053", "CAMT.053"],
  ["mt940", "MT940"],
  ["csv", "CSV"],
]);

const SOURCE_TEXTS = {
  import: "Came from an import whose record is gone.",
  manual: "Entered by hand.",
  balance: "Made by Gousset from a balance the user noted.",
  counterpart:
    "Made by Gousset: the side of a transfer that this account's own statement does not show.",
} as const satisfies { readonly [Source in LineDetail["source"]]: string };

function originText(detail: LineDetail): string {
  const read = detail.import;

  if (read === null) {
    return SOURCE_TEXTS[detail.source];
  }

  const period =
    read.periodFrom === null || read.periodTo === null
      ? ""
      : `, covering ${read.periodFrom} to ${read.periodTo}`;

  const format = FORMAT_NAMES.get(read.format) ?? read.format;

  return `Imported from "${read.fileName}" (${format}) on ${read.importedAt.slice(0, 10)}${period}.`;
}

const PAIRED_BY = { import: "Gousset", rule: "a rule", user: "the user" } as const;

function sideText(side: TransferSide): string {
  const made = side.madeByApp
    ? ", made by Gousset as that account's statement does not show it"
    : "";

  return `the line of ${side.bookedOn}, ${named(side.account)}: ${amount(side.amount)}, ${quoted(side.label)}${made}; line: ${side.id}`;
}

/** A line's transfer, its candidates, or nothing when it is no transfer and has none. */
function transferText(lineId: string, transfer: LineTransfer): Array<string> {
  const { paired, candidates } = transfer;

  if (paired !== null) {
    const way = paired.direction === "out" ? "to" : "from";
    const aside = paired.setAside ? " Set aside: money moved to savings or investments." : "";

    return [
      `Transfer ${way} ${named(paired.other.account)}, paired by ${PAIRED_BY[paired.pairedBy]}: never counted as spending.${aside} Its other side is ${sideText(paired.other)}. If it is no transfer: ${call({ action: "unpair", line: lineId })}`,
    ];
  }

  const [first] = candidates;

  if (first === undefined) {
    return [];
  }

  const intro =
    candidates.length === 1
      ? "Maybe a transfer: one line may be its other side, which Gousset does not pair by itself (that line has other candidates, or one of the two is a card payment or money out of a benefit account, and neither names the other's account); the user chooses:"
      : `To review: ${candidates.length} lines may be the other side of this transfer; the user chooses:`;

  return [
    [
      intro,
      ...candidates.map((side) => `- ${sideText(side)}`),
      `Pair it with one: ${call({ action: "pair", line: lineId, other: first.id })}`,
    ].join("\n"),
  ];
}

/** Who the line paid, through which intermediary, or that the user is asked who (#30). */
function merchantText(lineId: string, paid: LineMerchant): Array<string> {
  const through = paid.intermediary === null ? "" : `, paid through ${paid.intermediary.name}`;

  if (paid.merchant !== null) {
    return [`Merchant: ${paid.merchant.name}${through}.`];
  }

  if (paid.intermediary === null) {
    return [];
  }

  return paid.asks
    ? [
        `Paid through ${paid.intermediary.name}, a payment intermediary: who was paid is not set. Ask the user, then: merchants ${JSON.stringify({ action: "assign", line: lineId, merchant: "<who was paid>" })}`,
      ]
    : [`Paid through ${paid.intermediary.name}, a payment intermediary.`];
}

/** Who a line that names no one went to (#418): the bank, which is no merchant. */
function bankText(bank: LineBank | null): Array<string> {
  if (bank === null) {
    return [];
  }

  const name = bank.institution?.name;

  if (bank.loan !== null) {
    return [
      `Bank: ${name === undefined ? "the loan's bank" : name}, which lends ${bank.loan}: this line pays its instalment. It is no merchant and counts in no merchant's figures.`,
    ];
  }

  return name === undefined
    ? []
    : [
        `Bank: ${name}, the account's own bank, which did this (a fee, interest). It is no merchant and counts in no merchant's figures.`,
      ];
}

/** A part of an expense: how much, when, on which account, and its line. */
const partText = (part: ExpensePart) =>
  `${amount(part.amount)} on ${part.bookedOn}, ${named(part.account)}, ${quoted(part.label)}; line: ${part.lineId}`;

/** An amount as a share is typed: a plain decimal in its currency's minor units. */
const decimalOf = (minor: number, currency: string) => {
  const digits = minorDigits(currency);

  return (minor / 10 ** digits).toFixed(digits);
};

const KIND_WORDS = {
  expense: { name: "Expense", net: "net cost" },
  income: { name: "Income", net: "net amount received" },
} as const satisfies {
  readonly [Kind in EntryKind]: { readonly name: string; readonly net: string };
};

/**
 * The transfers from a benefit account funding an expense (#29), each with its side out's handle;
 * nothing when none does.
 */
function fundingsText(expense: Expense): Array<string> {
  return expense.fundings.length === 0
    ? []
    : [
        `Funded by transfers from a benefit account (works council refunds), ${amount(expense.funded)} in all; it still costs ${amount(expense.net)}:`,
        ...expense.fundings.map(
          (funding) =>
            `- ${amount(funding.amount)} on ${funding.bookedOn} from ${named(funding.account)}, ${quoted(funding.label)}; line: ${funding.outLineId}`,
        ),
      ];
}

/** An expense made of several lines: its category, its net cost once, its payments and refunds. */
function expenseText(expense: Expense): string {
  const words = KIND_WORDS[expense.kind];

  return [
    `${words.name} of ${expense.happenedOn} in ${pathText(expense.category)}, counted once at its ${words.net} of ${amount(expense.net)}.`,
    ...expense.payments.map((part) => `- paid ${partText(part)}`),
    ...expense.refunds.map((part) => `- refunded ${partText(part)}`),
    ...fundingsText(expense),
  ].join("\n");
}

/** An expense a transfer funds or may fund: its day, category and cost, and its first line. */
const fundedText = (funded: FundedExpense) =>
  `the expense of ${funded.happenedOn} in ${pathText(funded.category)}, costing ${amount(funded.net)}, paid by ${partText(funded.line)}`;

/** What a side of a transfer from a benefit account funds, or the expenses it may fund (#29). */
function fundingText(lineId: string, funding: LineExpenses["funding"]): Array<string> {
  if (funding === null) {
    return [];
  }

  if (funding.funds !== null) {
    return [
      `A works council refund: it funds ${fundedText(funding.funds)}. That expense keeps its cost. To unfund it: ${call({ action: "unlink", line: lineId })}`,
    ];
  }

  // The user's own money taken back (#273): no works council refund, so nothing is proposed.
  if (funding.ownMoney) {
    return [
      `The user's own money taken back from a benefit account, which its top-ups cover: a transfer, no works council refund, so no expense is proposed. Should it fund one after all, the user says which: ${call({ action: "link", line: lineId, into: "<a payment's handle>" })}`,
    ];
  }

  const [first] = funding.candidates;

  if (first === undefined) {
    return [
      "A works council refund (a transfer from a benefit account): no expense of the 90 days before it, in its currency, costs at least its amount less what funds it already. It may fund one named with into.",
    ];
  }

  return [
    [
      "A works council refund (a transfer from a benefit account): it may fund one of these expenses, which keeps its cost. Never applied unasked: the user chooses.",
      ...funding.candidates.map((each) => `- ${fundedText(each)}`),
      `Fund one with: ${call({ action: "link", line: lineId, into: first.line.lineId })}`,
    ].join("\n"),
  ];
}

/**
 * The other lines coming back proposed with the line `lineId`, of `backMinor`, as refunds of one
 * expense (#207), and the call that links them all at once; nothing when it is proposed alone.
 */
function togetherText(lineId: string, backMinor: number, proposal: RefundProposal): Array<string> {
  const { together, net } = proposal;

  if (together.length === 0) {
    return [];
  }

  const left = together.reduce((sum, part) => sum - part.amount.minor, net.minor - backMinor);
  const others = together.map((part) => part.lineId);

  return [
    `  With this line, ${together.length} other line(s) coming back may refund it too, proposed together; all linked, it would cost ${amount({ minor: left, currency: net.currency })}:`,
    ...together.map((part) => `  - ${partText(part)}`),
    `  Link them all at once (leave one out of lines to keep it apart): ${call({ action: "link", lines: [lineId, ...others], into: proposal.line.lineId })}`,
  ];
}

/** A line's expense: split, made of several lines, or proposed as a refund; nothing when alone. */
function expensesText(lineId: string, backMinor: number, found: LineExpenses): Array<string> {
  const { expenses, role, proposals } = found;
  const [only] = expenses;

  if (expenses.length > 1) {
    const whole = expenses.reduce((sum, expense) => sum + expense.net.minor, 0);
    const currency = only?.net.currency ?? "EUR";

    return [
      [
        `Split across ${expenses.length} categories, each counted on its own:`,
        ...expenses.map((expense) => `- ${pathText(expense.category)}: ${amount(expense.net)}`),
        `To put it back in one category: ${call({ action: "split", line: lineId, shares: [{ category: only === undefined ? "Other" : pathText(only.category), amount: decimalOf(whole, currency) }] })}`,
      ].join("\n"),
    ];
  }

  if (only !== undefined && only.payments.length + only.refunds.length > 1) {
    return [
      `${expenseText(only)}\nThis line is one of its ${role === "refund" ? "refunds" : "payments"}. To take it out: ${call({ action: "unlink", line: lineId })}`,
    ];
  }

  const [first] = proposals;
  const funded = only === undefined ? [] : fundingsText(only);

  if (first === undefined) {
    return [
      ...(funded.length === 0 ? [] : [funded.join("\n")]),
      ...fundingText(lineId, found.funding),
    ];
  }

  // A rule's line keeps its proposals but counts as the rule says: only a default one waits (#208).
  const counted = found.maybeRefund
    ? " Not counted as income until the user answers: confirmed, it is linked as a refund; refused, it is an ordinary income."
    : "";

  return [
    [
      `Maybe a refund: this line may cancel all or part of an expense (a purchase cancelled, an order returned). Never applied unasked: the user confirms or refuses.${counted}`,
      ...proposals.flatMap((proposal) => [
        `- ${partText(proposal.line)}, in ${pathText(proposal.category)}, costing ${amount(proposal.net)}`,
        ...togetherText(lineId, backMinor, proposal),
      ]),
      `Confirm one with: ${call({ action: "link", line: lineId, into: first.line.lineId })}`,
      `If it is no refund: ${call({ action: "refuse_refund", line: lineId })}`,
    ].join("\n"),
  ];
}

/**
 * A line's receipts (#217): name, type, size and day, and where the user gets the file; never its
 * bytes, which MCP does not carry. `origin`, the app's address, makes each a link.
 */
function receiptsText(
  receipts: ReadonlyArray<Receipt>,
  origin: string | undefined,
): ReadonlyArray<string> {
  if (receipts.length === 0) {
    return [];
  }

  const listed = [
    `Receipts (${receipts.length}), the first attached first. MCP carries no file: the user opens or downloads one in Gousset, signed in, from this line or its subject's page (all of a subject's in one zip), or at its address:`,
    ...receipts.map(
      (receipt) =>
        `- ${receipt.fileName}, ${RECEIPT_TYPES[receipt.mediaType]}, ${sizeText(receipt.size)}, attached on ${receipt.createdAt.slice(0, 10)}: ${origin ?? ""}/api/receipts/${receipt.id}; receipt: ${receipt.id}`,
    ),
    `To delete one, only on the user's word: ${call({ action: "delete_receipt", receipt: "<its handle>" })}`,
  ];

  return [listed.join("\n")];
}

/** What a line paying a loan's instalment is to it (#286): its schedule splits it; nothing else. */
export function instalmentText(instalment: LineInstalment | null | undefined): Array<string> {
  return instalment === null || instalment === undefined
    ? []
    : [
        `Pays the instalment of ${named(instalment.loan)} due ${instalment.dueOn}: interest ${amount(instalment.interest)}, insurance ${amount(instalment.insurance)} (its expense), capital ${amount(instalment.capital)} (the debt going down, set aside).`,
      ];
}

/** What a line that paid a planned payment's occurrence paid (#279): one short line. */
/** Which instalment of a purchase a line pays (#576): "instalment 2 of 4 of NordTech". */
function instalmentOfText(purchase: LinePurchase): string {
  const of = purchase.count === null ? "" : ` of ${purchase.count}`;

  return `instalment ${purchase.number}${of} of ${purchase.merchant}`;
}

/**
 * The purchase paid in instalments a line pays one of (#576): which one, how far it is paid, its
 * total so far, and that its note and receipts are the purchase's.
 */
function purchaseText(purchase: LinePurchase | null | undefined): Array<string> {
  if (purchase === null || purchase === undefined) {
    return [];
  }

  const { count, paid, number, merchant } = purchase;
  const of = count === null ? "" : ` of ${count}`;
  const howMany = count === null ? `${paid} paid` : `${paid} of ${count} paid`;
  const unknown = count === null ? ", count unknown" : "";
  const next = purchase.nextOn === null ? "ended" : `next ${purchase.nextOn}`;
  const last = purchase.endsOn === null ? "" : `, last ${purchase.endsOn}`;

  return [
    `Instalment ${number}${of} of a purchase paid in instalments to ${merchant}${unknown}: ${howMany}, ${amount(purchase.total)} so far, first paid ${purchase.firstOn}; ${next}${last}. Its note and receipts are the purchase's, shown on each of its lines; a note written on any of them is the purchase's. Each instalment counts as spent in its own line's month.`,
  ];
}

export function plannedText(planned: LinePlanned | null | undefined): Array<string> {
  return planned === null || planned === undefined
    ? []
    : [
        `Pays ${planned.payment.name}, planned on ${planned.occursOn}${planned.byUser ? " (linked by hand)" : ""}.`,
      ];
}

/**
 * One line, in Gousset's words: where and when, how much, what the bank said, where it came from;
 * `paidBack`, the path of the subject it pays back, if it does.
 */
function showText(
  detail: LineDetail,
  transfer: LineTransfer,
  paid: LineMerchant,
  expenses: LineExpenses,
  paidBack: string | null,
  origin: string | undefined,
): string {
  const valueOn = detail.valueOn === null ? "" : `, value on ${detail.valueOn}`;

  const original =
    detail.originalAmount === null ? "" : ` (originally ${amount(detail.originalAmount)})`;

  const look = detail.duplicateOf;

  const review = detail.toReview
    ? [
        look === null
          ? "To review: held as a near duplicate, not counted until the user decides."
          : `To review: held as a near duplicate of the line of ${look.bookedOn}, ${amount(look.amount)}, ${quoted(look.label)} (line: ${look.id}); not counted until the user decides.`,
      ]
    : [];

  return [
    `Line of ${named(detail.account)}, booked on ${detail.bookedOn}${valueOn}.`,
    `Amount: ${amount(detail.amount)}${original}.`,
    ...merchantText(detail.id, paid),
    ...bankText(detail.bank),
    `Label: ${labelOf(detail)}`,
    ...(detail.trade === null || detail.trade === undefined
      ? []
      : [`Investment: ${tradeText(detail.trade)}.`]),
    ...(detail.cashMove === null || detail.cashMove === undefined
      ? []
      : [`Investment: ${cashMoveText(detail.cashMove)}.`]),
    ...(detail.memo === null ? [] : [`Memo: ${detail.memo}`]),
    ...(detail.counterpartyName === null ? [] : [`Counterparty: ${detail.counterpartyName}`]),
    ...(detail.note ? [`Note: ${detail.note}`] : []),
    ...(detail.restOf === null
      ? []
      : [
          `Top-up: the ${restText(detail.restOf)}, which the meal card's issuer charged to this account; one expense with the card's line ${detail.restOf.lineId}.`,
        ]),
    ...(detail.transfer === null || detail.transfer === undefined
      ? []
      : [`Category: ${transferSideText(detail.transfer)}`]),
    ...(detail.category === null || detail.transfer
      ? []
      : [`Category: ${pathText(detail.category)} (${detail.category.kind})`]),
    ...(detail.valueChange
      ? [
          `Change in value: what the account's value gained or lost since its last noted balance. Neither an income nor an expense, so it has no category and counts in no month's figure.`,
        ]
      : []),
    ...(detail.expiresOn === null ? [] : [`Expires on: ${detail.expiresOn}`]),
    ...(detail.subjects.length === 0
      ? []
      : [`Subjects: ${detail.subjects.map((each) => each.name).join(", ")}.`]),
    ...(paidBack === null
      ? []
      : [
          `Pays back the subject ${paidBack}, which classifies it: no income. If it does not: ${detachPaybackCall(paidBack, [detail.id])}`,
        ]),
    ...instalmentText(detail.instalment),
    ...purchaseText(detail.purchase),
    ...plannedText(detail.planned),
    ...review,
    ...transferText(detail.id, transfer),
    ...expensesText(detail.id, Math.abs(detail.amount.minor), expenses),
    ...receiptsText(detail.receipts, origin),
    originText(detail),
  ].join("\n");
}

function pairingText(summary: PairingSummary): string {
  const review =
    summary.toReview === 0
      ? "No line is left with several possible other sides."
      : `${summary.toReview} line(s) have several possible other sides and wait for the user: \`show\` one to see them, then pair it with \`other\`.`;

  return [
    `Paired every clear transfer: ${summary.paired} between two lines, ${summary.cardDebits} deferred card debit(s) with the card's side made by Gousset, ${summary.replaced} side(s) Gousset had made replaced by the statement's own line.`,
    review,
  ].join(" ");
}

const lineRefused = (line: string, message: string) =>
  Effect.fail(
    new ToolRefusal({
      message: `${message.replace("{line}", `"${line.slice(0, 80)}"`)} Handles come from search: search for the line, then use the handle its result gives.`,
      example: call({ action: "search", text: "corner cafe" }),
    }),
  );

const NOT_FOUND = "No line of the user's has the handle {line}.";

/**
 * A refusal of what would touch a line that pays back a subject (#217): `message`, then the exact
 * call that detaches it from that subject.
 */
function paybackRefused(owner: string, currency: string, lineId: string, message: string) {
  return showLine(owner, lineId).pipe(
    Effect.flatMap((detail) =>
      detail.payback === null
        ? Effect.succeed(null)
        : subjectPathOf(owner, currency, detail.payback),
    ),
    Effect.flatMap((path) =>
      Effect.fail(
        new ToolRefusal({
          message:
            path === null
              ? message
              : `${message} To detach it from "${path.slice(0, 80)}" first, if it pays that subject back by mistake, make the call below.`,
          example:
            path === null
              ? call({ action: "show", line: lineId })
              : detachPaybackCall(path, [lineId]),
        }),
      ),
    ),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      QueryFailed: Effect.die,
    }),
  );
}

const TRANSFER_REFUSALS = {
  same_line: "A transfer has two sides: name two different lines.",
  same_account:
    "Both sides are on the same account: a transfer moves money between two of the user's accounts.",
  same_sign:
    "Both lines move money the same way: a transfer is one line out (negative) and one line in (positive).",
  zero_amount: "A line of no amount moves no money: it is no side of a transfer.",
  not_counted:
    "The line {line} is held for review as a near duplicate (or thrown away): it is not counted, so it cannot be paired.",
  made_from_balance:
    "The line {line} was made by Gousset from a balance the user noted: it stands for the month's movement of an account kept by its balance, never for one side of a transfer.",
  investment_operation:
    "The line {line} is the cash of a purchase, a sale, a dividend or a fee of an investment account: money moving inside that account, never one side of a transfer.",
  employer_deposit:
    "The line {line} is a deposit the employer paid into an account: no account of the user's it left, so it is never one side of a transfer. It counts as income of the month: show the line, then file it in a category with classify.",
  already_paired:
    "The line {line} is already a side of a transfer: unpair it first if that pairing is wrong.",
  no_candidate:
    "No line of another of the user's accounts has the opposite amount within a few days (up to 4 days after the next fortnight's start, the 1st or the 16th, when one side is a savings account): name the other side with other (across currencies too).",
  several_candidates:
    "Several lines may be the other side of this transfer: show the line to list them, then pair it with other.",
  account_kept_by_lines:
    "That account is kept by its lines: its own side of the transfer is one of its lines. Pair the line {line} with that line, named with other.",
  other_currency:
    "That account is in another currency than the line {line}: Gousset makes its side only in the line's currency. Pair it with a line of that account, named with other.",
  payback: "The line {line} pays back a subject, which classifies it: no transfer's side.",
} as const satisfies { readonly [Reason in TransferRefused["reason"]]: string };

function transferRefused(
  input: LinesInput,
  owner: string,
  currency: string,
  refused: TransferRefused,
) {
  const line = input.line ?? "";

  if (refused.reason === "payback") {
    return paybackRefused(
      owner,
      currency,
      refused.lineId,
      TRANSFER_REFUSALS.payback.replace("{line}", refused.lineId),
    );
  }

  const example =
    refused.reason === "already_paired"
      ? call({ action: "unpair", line: refused.lineId })
      : refused.reason === "several_candidates" || refused.reason === "no_candidate"
        ? call({ action: "show", line })
        : refused.reason === "employer_deposit"
          ? call({ action: "show", line: refused.lineId })
          : call({ action: "search", text: "transfer" });

  return Effect.fail(
    new ToolRefusal({
      message: TRANSFER_REFUSALS[refused.reason].replace("{line}", refused.lineId),
      example,
    }),
  );
}

/**
 * `pair` with an account kept by its balance (#31): Gousset makes that account's side, and its
 * movements are made again around it.
 */
function pairWithAccountRun(
  input: LinesInput,
  owner: string,
  currency: string,
  line: string,
  name: string,
) {
  return Effect.gen(function* () {
    const found = yield* accountToWrite(owner, name, input.institution, (each) =>
      call({
        action: "pair",
        line,
        account: each.name,
        institution: each.institution ?? undefined,
      }),
    );

    const transfer = yield* pairLineWithAccount(owner, line, found.id);

    return [
      "Paired as a transfer.",
      ...transferText(line, transfer),
      `The movements of ${named(found)}'s noted balances leave it out from now on.`,
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      // Found by name a moment before: deleted in between, as good as unknown.
      AccountNotFound: () =>
        Effect.fail(
          new ToolRefusal({
            message: `The account "${name}" is gone. List the accounts again.`,
            example: `accounts ${JSON.stringify({ action: "list" })}`,
          }),
        ),
      TransferRefused: (refused) => transferRefused(input, owner, currency, refused),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * `pair` and `classify` as a transfer: two lines, one line and its only candidate, every line, or
 * one line and an account kept by its balance.
 */
function pairRun(input: LinesInput, owner: string, currency: string) {
  const line = input.line?.trim() ?? "";
  const other = input.other?.trim() ?? "";
  const account = input.account?.trim() ?? "";

  if (account !== "") {
    if (other !== "" || line === "") {
      return Effect.fail(
        new ToolRefusal({
          message:
            "account names the other side of one line's transfer, in place of other: give the line's handle as line, and leave other out.",
          example: call({ action: "pair", line: line === "" ? "<a handle>" : line, account }),
        }),
      );
    }

    return pairWithAccountRun(input, owner, currency, line, account);
  }

  if (line === "") {
    return other === ""
      ? pairEveryLine(owner).pipe(
          Effect.map(pairingText),
          Effect.catchTag("QueryFailed", Effect.die),
        )
      : Effect.fail(
          new ToolRefusal({
            message: "other is the second side: give line too, the first one.",
            example: call({ action: "pair", line: "<a handle>", other }),
          }),
        );
  }

  return pairLines(owner, line, other === "" ? null : other).pipe(
    Effect.map((transfer) => [`Paired as a transfer.`, ...transferText(line, transfer)].join("\n")),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      TransferRefused: (refused) => transferRefused(input, owner, currency, refused),
      QueryFailed: Effect.die,
    }),
  );
}

function unpairRun(input: LinesInput, owner: string) {
  const line = input.line?.trim() ?? "";

  if (line === "") {
    return Effect.fail(
      new ToolRefusal({
        message: "unpair needs the handle of one side of the transfer.",
        example: call({ action: "search", text: "transfer" }),
      }),
    );
  }

  return unpairLine(owner, line).pipe(
    Effect.map(({ other, madeSideDeleted }) => {
      if (!madeSideDeleted) {
        return `No longer a transfer: the line and ${sideText(other)} are two separate lines again, each an expense or an income.`;
      }

      return other.madeByApp
        ? `No longer a transfer. Its other side, which Gousset had made on ${named(other.account)}, is deleted; the line counts as an expense or an income again.`
        : `No longer a transfer. This line, which Gousset had made, is deleted; ${sideText(other)} counts as an expense or an income again.`;
    }),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      NotATransfer: () =>
        Effect.fail(
          new ToolRefusal({
            message: `The line "${line.slice(0, 80)}" is no side of a transfer: there is nothing to unpair.`,
            example: call({ action: "show", line }),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

const LINK_REFUSALS = {
  same_line: "A line is part of an expense once: give as into another line of the expense.",
  not_counted:
    "The line {line} is held for review as a near duplicate (or thrown away): it is not counted, so it is part of no expense.",
  zero_amount: "The line {line} moves no money: it pays and refunds nothing.",
  made_from_balance:
    "The line {line} was made by Gousset from a balance the user noted: it stands for a month's movement, never for one payment.",
  investment_operation:
    "The line {line} is the cash of a purchase, a sale, a dividend or a fee of an investment account: money moving inside that account, never part of an expense.",
  transfer:
    "The line {line} is a side of a transfer between two of the user's accounts, never spending: unpair it first if it is no transfer.",
  split:
    "The line {line} is split across several categories: put it back in one (split with one share) before it joins an expense.",
  linked:
    "The line {line} is already part of an expense with other lines: unlink it first, or link the other way round (line the line alone, into a line of that expense).",
  already_linked: "The line {line} is already part of that expense: nothing to do.",
  currency:
    "The line {line} is in another currency than the expense: an expense's parts share one currency.",
  exceeds:
    "The line {line} would refund more than the expense still costs: an expense never costs less than nothing. Link it to the expense it refunds, or leave it as it is.",
  payback: "The line {line} pays back a subject, which classifies it: it joins no expense.",
} as const satisfies { readonly [Reason in LinkRefused["reason"]]: string };

const FUND_REFUSALS = {
  not_a_transfer:
    "The line {line} is no side of a transfer: only a transfer from a benefit account funds an expense.",
  not_from_benefit:
    "The line {line} is a side of a transfer that does not go from a benefit account to an account of another kind: only such a transfer, a works council refund, funds an expense. Unpair it first if it is no transfer.",
  not_an_expense:
    "The line {line} is part of no expense (held, of no amount, a side of a transfer, or an income): give as into a line of the expense the transfer funds.",
  split:
    "The line {line} is split across several categories: put it back in one (split with one share) before a transfer funds it.",
  currency:
    "The expense of the line {line} is in another currency than the transfer: a transfer funds an expense of its own currency.",
  later:
    "The expense of the line {line} happened after the transfer: a refund funds an expense that happened by its day.",
  over_cost:
    "The transfer would fund more than the expense of the line {line} costs, its other fundings counted: choose an expense that costs at least the transfer, as show lists them.",
  already_funding:
    "The transfer of the line {line} funds another expense already: unfund it first with unlink, then link it again.",
} as const satisfies { readonly [Reason in FundRefused["reason"]]: string };

/**
 * `link` with a side of a transfer as `line` (#29): the transfer funds the expense of `into`, which
 * keeps its cost.
 */
function fundRun(owner: string, line: string, into: string) {
  return fundExpense(owner, line, into).pipe(
    Effect.map((expense) =>
      [
        `Funded: the transfer funds the expense of ${expense.happenedOn} in ${pathText(expense.category)}, which keeps its cost of ${amount(expense.net)}.`,
        ...fundingsText(expense),
        `To unfund it: ${call({ action: "unlink", line })}`,
      ].join("\n"),
    ),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      FundRefused: (refused) =>
        Effect.fail(
          new ToolRefusal({
            message: FUND_REFUSALS[refused.reason].replace("{line}", refused.lineId),
            example: Match.value(refused.reason).pipe(
              Match.when("not_from_benefit", () => call({ action: "unpair", line })),
              Match.when("already_funding", () => call({ action: "unlink", line })),
              Match.orElse(() => call({ action: "show", line })),
            ),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * The call that helps after a refusal about `line`: unpair a transfer's side, unlink a line linked
 * already, else `otherwise`.
 */
const helpingCall = (reason: string, line: string, otherwise: string) =>
  Match.value(reason).pipe(
    Match.when("transfer", () => call({ action: "unpair", line })),
    Match.when("linked", () => call({ action: "unlink", line })),
    Match.orElse(() => otherwise),
  );

/**
 * `link` with `lines` (#207): several lines join the expense of `into` in one call, all or none, as
 * the refunds of one purchase `show` proposes together.
 */
function linkAllRun(
  owner: string,
  lineIds: readonly [string, ...ReadonlyArray<string>],
  into: string,
) {
  return linkLines(owner, lineIds, into).pipe(
    Effect.map(
      ({ expense }) =>
        `Linked ${lineIds.length} lines at once.\n${expenseText(expense)}\nTo take one out: ${call({ action: "unlink", line: lineIds[0] })}`,
    ),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      LinkRefused: (refused) =>
        Effect.fail(
          new ToolRefusal({
            message: `Nothing was linked. ${LINK_REFUSALS[refused.reason].replace("{line}", refused.lineId)}`,
            example: helpingCall(
              refused.reason,
              refused.lineId,
              call({ action: "show", line: refused.lineId }),
            ),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

function linkRun(input: LinesInput, owner: string, currency: string) {
  // `lines` names several lines at once (#207), `line` one.
  const named = [input.line, ...(input.lines ?? [])].flatMap((each) => {
    const handle = each?.trim() ?? "";

    return handle === "" ? [] : [handle];
  });

  const [line = "", ...more] = [...new Set(named)];

  const into = input.into?.trim() ?? "";

  if (line === "" || into === "") {
    return Effect.fail(
      new ToolRefusal({
        message:
          "link needs line (or lines, several handles), the handle of the line that joins an expense, and into, the handle of a line of that expense, both as search gives them.",
        example: call({
          action: "link",
          line: line || "<a refund's handle>",
          into: into || "<a payment's handle>",
        }),
      }),
    );
  }

  if (more.length > 0) {
    return linkAllRun(owner, [line, ...more], into);
  }

  return linkLine(owner, line, into).pipe(
    Effect.map(
      ({ role, expense }) =>
        `Linked as a ${role}.\n${expenseText(expense)}\nTo take it out: ${call({ action: "unlink", line })}`,
    ),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      // A side of a transfer joins no expense: it may fund one, a works council refund (#29).
      LinkRefused: (refused) =>
        refused.reason === "transfer" && refused.lineId === line
          ? fundRun(owner, line, into)
          : refused.reason === "payback"
            ? paybackRefused(
                owner,
                currency,
                refused.lineId,
                LINK_REFUSALS.payback.replace("{line}", refused.lineId),
              )
            : Effect.fail(
                new ToolRefusal({
                  message: LINK_REFUSALS[refused.reason].replace("{line}", refused.lineId),
                  example: helpingCall(
                    refused.reason,
                    refused.lineId,
                    call({ action: "show", line: refused.lineId }),
                  ),
                }),
              ),
      QueryFailed: Effect.die,
    }),
  );
}

function unlinkRun(input: LinesInput, owner: string) {
  const line = input.line?.trim() ?? "";

  if (line === "") {
    return Effect.fail(
      new ToolRefusal({
        message: "unlink needs the handle of a line that is part of an expense with other lines.",
        example: call({ action: "search", text: "corner cafe" }),
      }),
    );
  }

  return unlinkLine(owner, line).pipe(
    Effect.map((found) => {
      const [own] = found.expenses;

      const alone =
        own === undefined
          ? ""
          : ` It is ${own.kind === "expense" ? "an expense" : "an income"} of its own again, in ${pathText(own.category)}, and counts ${amount(own.net)}.`;

      return `Unlinked.${alone} Refunds the expense's payments no longer cover are each their own again. Gousset will not link this line again by itself.`;
    }),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      // In no expense of several lines: the side of a transfer that funds one unfunds it (#29).
      NotLinked: () =>
        unfundExpense(owner, line).pipe(
          Effect.map(
            () =>
              `Unfunded: the line stays a side of its transfer, and the expense it funded keeps its cost. To fund one again: ${call({ action: "show", line })}`,
          ),
          Effect.catchTags({
            LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
            NotFunding: () =>
              Effect.fail(
                new ToolRefusal({
                  message: `The line "${line.slice(0, 80)}" is the only line of its expense, and funds none: there is nothing to unlink it from.`,
                  example: call({ action: "show", line }),
                }),
              ),
            QueryFailed: Effect.die,
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * What `note` did (#457): the words now, and those they replace; on an instalment of a purchase
 * (#576), the purchase's note, which each of its lines shows.
 */
function notedText({
  note,
  before,
  purchase,
}: {
  note: string | null;
  before: string | null;
  purchase: LinePurchase | null;
}): string {
  const whose =
    purchase === null
      ? []
      : [
          `The line is ${instalmentOfText(purchase)}: the note is the purchase's, shown on each of its lines.`,
        ];

  if (note === null) {
    return [
      before === null
        ? "The line had no note: nothing to remove."
        : `Note removed. It read "${before}".`,
      ...whose,
    ].join("\n");
  }

  const replaced = before === null || before === note ? [] : [`It replaces "${before}".`];

  return [`Noted: ${note}`, ...replaced, ...whose].join("\n");
}

/** `note` (#457): the user's own words on a line. */
function noteRun(input: LinesInput, owner: string) {
  const line = input.line?.trim() ?? "";
  const { note } = input;

  if (line === "" || note === undefined) {
    return Effect.fail(
      new ToolRefusal({
        message: "note needs the line's handle and note, the user's words (\"\" removes them).",
        example: call({
          action: "note",
          line: line || "<a handle search gave>",
          note: note ?? "two games",
        }),
      }),
    );
  }

  return notePurchaseOrLine(owner, line, note).pipe(
    Effect.map(notedText),
    Effect.catchTags({
      LineNotFound: (missing) => lineRefused(missing.lineId, NOT_FOUND),
      NoteTooLong: () =>
        Effect.fail(
          new ToolRefusal({
            message: `A note is ${MAX_NOTE} characters at most: shorten it.`,
            example: call({ action: "note", line, note: "<a shorter note>" }),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * `refuse_refund` (#208): the user's answer that a line coming back is no refund. It is an ordinary
 * income from then on, classified as it was, and never proposed as a refund again.
 */
function refuseRefundRun(input: LinesInput, owner: string) {
  const line = input.line?.trim() ?? "";

  if (line === "") {
    return Effect.fail(
      new ToolRefusal({
        message:
          "refuse_refund needs line, the handle of a line coming back that show proposes as a refund, as search gives it.",
        example: call({ action: "search", to_review: true }),
      }),
    );
  }

  return Effect.gen(function* () {
    const detail = yield* showLine(owner, line);
    const answered = yield* refuseRefund(owner, detail.id);
    const [own] = answered.expenses;
    const category = own === undefined ? "" : `, in ${pathText(own.category)}`;

    return [
      `No refund: the line of ${detail.bookedOn}, ${amount(detail.amount)}, ${labelOf(detail)}, is an ordinary income now${category}: counted as received in its month. It will not be proposed as a refund again.`,
      `Should it be a refund after all, link it by hand: ${call({ action: "link", line: detail.id, into: "<a payment's handle>" })}`,
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      LineNotFound: () => Effect.fail(UNKNOWN_LINE(line)),
      RefundNotProposed: () =>
        Effect.fail(
          new ToolRefusal({
            message: `No refund is proposed for the line "${line.slice(0, 80)}", so there is nothing to refuse: it is no line coming back on its own that may cancel an expense (linked or split already, classified by the user, or no purchase it may cancel). Show it to see what it is; to say what it is, classify it.`,
            example: call({ action: "show", line }),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

const SPLIT_REFUSALS = {
  not_counted:
    "This line is held for review as a near duplicate (or thrown away): it is no expense nor income to split.",
  zero_amount: "This line moves no money: there is nothing to split.",
  investment_operation:
    "This line is the cash of a purchase, a sale, a dividend or a fee of an investment account: money moving inside that account, no expense nor income to split.",
  transfer:
    "This line is a side of a transfer, never an expense nor an income: unpair it first if it is no transfer.",
  linked: "This line is part of an expense with other lines: unlink it first, then split it.",
  funded:
    "A transfer from a benefit account funds this line's expense: unfund it first (unlink with that transfer's side, as show gives it), then split the line.",
  count: `Give 1 to ${MAX_SHARES} shares; one share puts the whole line in one category.`,
  sum: "The shares must add up to the line's absolute amount, exactly.",
  amount:
    'Each share\'s amount is a positive decimal in the account\'s currency, with no more decimals than it has, without sign nor currency ("30", "12.50").',
  kind: "A share's category is of the other kind: money out goes in expense categories, money in in income ones.",
  archived: "A share's category is archived: it can no longer be chosen.",
  subject_unknown: "A share names a subject that is none of yours.",
  subject_archived: "A share's subject is archived: it can no longer be chosen.",
  subject_income: "Only an expense has subjects: a share of money coming in takes none.",
  payback: "This line pays back a subject, which classifies it: it has no category to split.",
} as const satisfies { readonly [Reason in SplitRefused["reason"]]: string };

function splitRun(input: LinesInput, owner: string, currency: string) {
  const line = input.line?.trim() ?? "";
  const shares = input.shares ?? [];

  const example = call({
    action: "split",
    line: line || "<a handle>",
    shares: [
      { category: "Groceries", amount: "30" },
      { category: "Home", amount: "45" },
    ],
  });

  if (line === "" || shares.length === 0) {
    return Effect.fail(
      new ToolRefusal({
        message:
          "split needs the line's handle and its shares: each a category, named as categories list writes it, and an amount, together the line's absolute amount.",
        example,
      }),
    );
  }

  return Effect.gen(function* () {
    const detail = yield* showLine(owner, line);
    const kind: EntryKind = detail.amount.minor < 0 ? "expense" : "income";

    const chosen = yield* Effect.forEach(shares, (share) =>
      Effect.gen(function* () {
        const category = yield* namedCategory(owner, share.category, kind, (other) =>
          call({
            ...input,
            shares: shares.map((each) => (each === share ? { ...each, category: other } : each)),
          }),
        );

        const subjects =
          share.subjects === undefined
            ? undefined
            : yield* Effect.forEach(share.subjects, (name) =>
                subjectOf(owner, name, (path) =>
                  call({
                    ...input,
                    shares: shares.map((each) =>
                      each === share
                        ? {
                            ...each,
                            subjects: (each.subjects ?? []).map((one) =>
                              one === name ? path : one,
                            ),
                          }
                        : each,
                    ),
                  }),
                ).pipe(Effect.map((found) => found.id)),
              );

        return { categoryId: category.id, amount: share.amount, subjectIds: subjects };
      }),
    );

    const split = yield* splitLine(owner, detail.id, chosen);

    return split.expenses.length === 1
      ? `The line of ${detail.bookedOn}, ${amount(detail.amount)}, ${quoted(detail.label)}, is now whole in ${split.expenses.map((expense) => `${pathText(expense.category)}${subjectsText(expense.subjects)}`).join(", ")}. Kept as the user's choice.`
      : [
          `Split the line of ${detail.bookedOn}, ${amount(detail.amount)}, ${quoted(detail.label)}, across ${split.expenses.length} categories, together the whole line. Kept as the user's choice:`,
          ...split.expenses.map(
            (expense) =>
              `- ${pathText(expense.category)}: ${amount(expense.net)}${subjectsText(expense.subjects)}`,
          ),
        ].join("\n");
  }).pipe(
    Effect.catchTags({
      LineNotFound: () => Effect.fail(UNKNOWN_LINE(line)),
      SplitRefused: (refused) =>
        refused.reason === "payback"
          ? paybackRefused(owner, currency, line, SPLIT_REFUSALS.payback)
          : Effect.fail(
              new ToolRefusal({
                message: `${refused.index === undefined ? "" : `Share ${refused.index + 1}: `}${SPLIT_REFUSALS[refused.reason]}`,
                example: helpingCall(refused.reason, line, example),
              }),
            ),
      // Found by name a moment before: changed in between.
      CategoryNotFound: () =>
        Effect.fail(
          new ToolRefusal({
            message: "A category is gone: list the categories again.",
            example: `categories ${JSON.stringify({ action: "list" })}`,
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

const SEARCH_REFUSALS = {
  amount: {
    message:
      'amount_min and amount_max are decimals in each account\'s own currency, without sign nor currency ("40", "12.50"), and the minimum is at most the maximum.',
    example: { action: "search", amount_min: "40", amount_max: "45.50" },
  },
  period: {
    message:
      "from and to are days written YYYY-MM-DD, and from is on or before to (both are included).",
    example: { action: "search", from: "2026-10-01", to: "2026-10-31" },
  },
  cursor: {
    message:
      "after is a handle only a previous search's next call gives: copy it exactly, or leave it out to start from the newest line.",
    example: { action: "search" },
  },
} as const satisfies {
  readonly [Reason in "amount" | "period" | "cursor"]: {
    readonly message: string;
    readonly example: typeof LinesInput.Encoded;
  };
};

/** The account a search names, resolved as the accounts tool does, or the refusal to give. */
function accountOf(caller: string, input: LinesInput) {
  const { account, institution } = input;

  if (account === undefined) {
    return Effect.succeed(undefined);
  }

  return accountNamed(caller, account, institution).pipe(
    Effect.catchTags({
      AccountNameUnknown: (unknown) => {
        const [first] = unknown.accounts;

        return Effect.fail(
          new ToolRefusal({
            message:
              first === undefined
                ? "The user has no account in Gousset yet: there is no line to search."
                : `No account of the user's is named "${unknown.name}"${institution === undefined ? "" : ` at "${institution}"`}. Their accounts: ${unknown.accounts.map(named).join(", ")}. Search again with one of these names, or without account for every account.`,
            example:
              first === undefined
                ? call({ action: "search" })
                : call({
                    ...searchArguments(input),
                    account: first.name,
                    institution: first.institution ?? undefined,
                  }),
          }),
        );
      },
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
            example: call({
              ...searchArguments(input),
              account: first?.name ?? ambiguous.name,
              institution: first?.institution ?? undefined,
            }),
          }),
        );
      },
    }),
  );
}

/** The subject a caller names, by path or name, or the refusal to give; `retry` names it so. */
function subjectOf(owner: string, name: string, retry: (path: string) => string) {
  const clipped = name.trim().slice(0, 80);

  return subjectNamed(owner, name.trim()).pipe(
    Effect.catchTags({
      SubjectNameUnknown: (unknown) => {
        const [first] = unknown.close;

        return Effect.fail(
          new ToolRefusal({
            message:
              first === undefined
                ? `No subject of the user's is named "${clipped}". Name one by its path ("House > Garden shed") or its own name, as subjects lists it.`
                : `No subject of the user's is named "${clipped}". Close: ${unknown.close.join(", ")}. Call again with one of them, as it is written.`,
            example:
              first === undefined ? `subjects ${JSON.stringify({ action: "list" })}` : retry(first),
          }),
        );
      },
      SubjectNameAmbiguous: (ambiguous) =>
        Effect.fail(
          new ToolRefusal({
            message: `Several subjects are named "${clipped}": ${ambiguous.matches.join(", ")}. Name one by its path, as written here.`,
            example: retry(ambiguous.matches[0] ?? ambiguous.name),
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

const UNKNOWN_LINE = (line: string) =>
  new ToolRefusal({
    message: `No line of the user's has the handle "${line.slice(0, 80)}". Handles come from search: search for the line, then use the handle its result gives.`,
    example: call({ action: "search", text: "corner cafe" }),
  });

const NOT_CLASSIFIABLE = {
  no_entry:
    "This line has no category to change: it is held for review, discarded, or of no amount, so it counts as no expense nor income.",
  transfer:
    "This line is a side of a transfer between two of the user's accounts: never an expense nor an income. If it is no transfer, unpair it first, then classify it.",
  split:
    "This line is split across several expenses, each with its own category: classify them in Gousset, one by one.",
  payback:
    "This line pays back a subject, which classifies it: it has no category, and is no income.",
} as const satisfies { readonly [Reason in LineNotClassifiable["reason"]]: string };

/**
 * Puts a line in the category a person names, or in the fallback of the kind named (expense or
 * income) when none is, as the user's choice.
 */
function classifyAction(
  owner: string,
  currency: string,
  input: LinesInput,
  kind: EntryKind | undefined,
) {
  const { line, category } = input;

  if (line === undefined || line.trim() === "" || (category === undefined && kind === undefined)) {
    return Effect.fail(
      new ToolRefusal({
        message:
          "classify needs the line's handle, as search gives it, and a category, as categories list writes it, or a kind: expense, income or transfer.",
        example: call({ action: "search", text: "corner cafe" }),
      }),
    );
  }

  const handle = line.trim();

  return Effect.gen(function* () {
    const detail = yield* showLine(owner, handle);

    // Its kind tells an expense "Other" from an income one: the one named, else its sign's.
    const kindOf =
      kind ?? detail.category?.kind ?? (detail.amount.minor < 0 ? "expense" : "income");

    const chosen =
      category === undefined
        ? { fallbackOf: kindOf }
        : {
            categoryId: (yield* namedCategory(owner, category, kindOf, (other, otherKind) =>
              call({ action: "classify", line: handle, category: other, kind: otherKind }),
            )).id,
          };

    const placed = yield* classifyLine(owner, detail.id, chosen);
    // An intermediary's line proposes the words of who was paid too, never the intermediary alone.
    const paid = yield* lineMerchant(owner, detail.id);

    // A correction to a category of the user's choosing may become a rule (#25); a fallback, not.
    const proposal =
      category === undefined
        ? undefined
        : proposedRule(
            ruleWords(detail.label, detail.counterpartyName, paid.intermediary !== null),
            { category: pathText(placed) },
          );

    const done = `The line of ${detail.bookedOn}, ${amount(detail.amount)}, ${labelOf(detail)}, is now in ${pathText(placed)} (${placed.kind}). Kept as the user's choice: no rule changes it unasked.`;

    return proposal === undefined ? done : `${done}\n${proposal}`;
  }).pipe(
    Effect.catchTags({
      LineNotFound: () => Effect.fail(UNKNOWN_LINE(handle)),
      LineNotClassifiable: (refused) =>
        refused.reason === "payback"
          ? paybackRefused(owner, currency, handle, NOT_CLASSIFIABLE.payback)
          : Effect.fail(
              new ToolRefusal({
                message: NOT_CLASSIFIABLE[refused.reason],
                example: call({
                  action: refused.reason === "transfer" ? "unpair" : "show",
                  line: handle,
                }),
              }),
            ),
      CategoryKindMismatch: (mismatch) =>
        Effect.fail(
          new ToolRefusal({
            message:
              category === undefined
                ? `This line is ${mismatch.lineKind === "expense" ? "an expense (money out)" : "an income (money in)"}, not ${mismatch.categoryKind === "expense" ? "an expense" : "an income"}: give kind ${mismatch.lineKind}, or one of its categories, as categories list gives them.`
                : `This line is ${mismatch.lineKind === "expense" ? "an expense (money out)" : "an income (money in)"}, and "${category}" is ${mismatch.categoryKind === "expense" ? "an expense" : "an income"} category: choose an ${mismatch.lineKind} category, as categories list gives them.`,
            example: `categories ${JSON.stringify({ action: "list", kind: mismatch.lineKind })}`,
          }),
        ),
      CategoryRefused: (refused) =>
        refused.reason === "archived"
          ? Effect.fail(
              new ToolRefusal({
                message: `"${category}" is archived: it can no longer be chosen. Restore it with categories archive and restore: true, or choose a category in use.`,
                example: `categories ${JSON.stringify({ action: "archive", category, restore: true })}`,
              }),
            )
          : Effect.die(new Error(`A line's category refused: ${refused.reason}.`)),
      // Found by name a moment before: changed in between.
      CategoryNotFound: () =>
        Effect.fail(
          new ToolRefusal({
            message: "The category is gone: list the categories again.",
            example: `categories ${JSON.stringify({ action: "list" })}`,
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/** The call that lists a line's receipts with their handles. */
const RECEIPTS_CALL = call({ action: "show", line: "<a handle search gave>" });

/**
 * Deletes one of the user's receipts (#217), its file with it, as a line's detail does in the
 * browser; attaching one stays there, as MCP carries no file (docs/mcp.md).
 */
function deleteReceiptRun(input: LinesInput, owner: string) {
  const handle = input.receipt?.trim() ?? "";

  if (handle === "") {
    return Effect.fail(
      new ToolRefusal({
        message:
          "delete_receipt needs the receipt's handle: show lists a line's receipts, each with its handle.",
        example: RECEIPTS_CALL,
      }),
    );
  }

  return deleteReceipt(owner, handle).pipe(
    Effect.map(
      (deleted) =>
        `Deleted ${deleted.fileName} (${RECEIPT_TYPES[deleted.mediaType]}, ${sizeText(deleted.size)}), a receipt of the line of ${deleted.bookedOn} ${quoted(deleted.label)}, and its file: it cannot be undone. The line's receipts now: ${call({ action: "show", line: deleted.lineId })}`,
    ),
    Effect.catchTags({
      ReceiptNotFound: () =>
        Effect.fail(
          new ToolRefusal({
            message: `No receipt of the user's has the handle "${handle.slice(0, 80)}": deleted already, or never theirs. show lists a line's receipts, each with its handle.`,
            example: RECEIPTS_CALL,
          }),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * The lines family (docs/mcp.md, "Tools"): searched and read; put in a category (#23), paired as
 * transfers (#26), linked into expenses of several parts and split across categories (#27), a
 * refund proposed refused (#208), a receipt deleted (#217), with the write scope.
 */
export const linesTool = defineTool<
  LinesInput,
  typeof LinesInput.Encoded,
  | AccountStore
  | LineStore
  | CategoryStore
  | Transfers
  | Expenses
  | Merchants
  | UserData
  | ReceiptStorage
  | Subscriptions
>({
  name: "lines",
  title: "Lines",
  description: DESCRIPTION,
  idempotent: true,
  input: LinesInput,
  example: { action: "search", text: "corner cafe", account: "Current account" },
  access: {
    search: "read",
    show: "read",
    pair: "write",
    classify: "write",
    unpair: "write",
    link: "write",
    unlink: "write",
    split: "write",
    note: "write",
    refuse_refund: "write",
    delete_receipt: "write",
  },
  help: {
    actions: {
      search: {
        line: "finds lines by text, account, subject, merchant, category, period, amount, or the lines to review; newest first, each with its handle (reads).",
        detail: [SEARCH_HELP, NAMES_HELP, EXAMPLES_HELP].join("\n\n"),
        example: { action: "search", amount_min: "40", amount_max: "45.50" },
      },
      show: {
        line: "one line by its handle: account, days, amount, label, category, transfer, expense, receipts, the import it came from (reads).",
        detail: SHOW_HELP,
        example: { action: "show", line: "<a handle search gave>" },
      },
      pair: {
        line: "pairs line and other as one transfer, never spending; with account, an account kept by its balance (writes).",
        detail: [PAIR_HELP, NAMES_HELP].join("\n\n"),
        example: { action: "pair", line: "<a handle search gave>", account: "Gift card" },
      },
      classify: {
        line: "says what a line is, by kind (transfer, expense or income), in a category (writes).",
        detail: [CLASSIFY_HELP, `With "transfer": ${PAIR_HELP}`].join("\n\n"),
        example: {
          action: "classify",
          line: "<a handle search gave>",
          kind: "expense",
          category: "Groceries > Bakery",
        },
      },
      unpair: {
        line: "undoes a transfer's pairing (writes).",
        detail: PAIR_HELP,
        example: { action: "unpair", line: "<a handle search gave>" },
      },
      link: {
        line: "adds a line to into's expense, as a payment or a refund, or funds it from a benefit account (writes).",
        detail: [
          LINK_HELP,
          EXPENSE_HELP,
          `into: ${FIELD_HELP.into}`,
          `lines: ${FIELD_HELP.lines}`,
        ].join("\n\n"),
        example: { action: "link", line: "<a handle search gave>", into: "<another handle>" },
      },
      unlink: {
        line: "a line leaves its expense, or unfunds (writes).",
        detail: [UNLINK_HELP, EXPENSE_HELP].join("\n\n"),
        example: { action: "unlink", line: "<a handle search gave>" },
      },
      split: {
        line: "spreads a line over categories, in shares (writes).",
        detail: [EXPENSE_HELP, `shares: ${FIELD_HELP.shares}`].join("\n\n"),
        example: {
          action: "split",
          line: "<a handle search gave>",
          shares: [
            { category: "Groceries", amount: "30" },
            { category: "Home", amount: "45" },
          ],
        },
      },
      note: {
        line: "writes the user's own words on a line, or removes them (writes).",
        detail: [NOTE_HELP, `note: ${FIELD_HELP.note}`].join("\n\n"),
        example: { action: "note", line: "<a handle search gave>", note: "Skyforge + Tide Runner" },
      },
      refuse_refund: {
        line: "a line show proposes as a refund is none: an ordinary income, never proposed again (writes).",
        detail: REFUSE_REFUND_HELP,
        example: { action: "refuse_refund", line: "<a handle search gave>" },
      },
      delete_receipt: {
        line: "deletes one of a line's receipts and its file, for good, only on the user's word (writes).",
        detail: [DELETE_RECEIPT_HELP, `receipt: ${FIELD_HELP.receipt}`].join("\n\n"),
        example: { action: "delete_receipt", receipt: "<a handle show gave>" },
      },
    },
    fields: FIELD_HELP,
  },
  run: (input, caller) => {
    switch (input.action) {
      case "search": {
        if (input.institution !== undefined && input.account === undefined) {
          return Effect.fail(
            new ToolRefusal({
              message:
                "institution only tells apart two accounts of the same name: give account too.",
              example: call({
                action: "search",
                account: "Livret A",
                institution: input.institution,
              }),
            }),
          );
        }

        // kind only tells apart two categories of one name: alone, it filters nothing.
        if (input.kind !== undefined && input.category === undefined) {
          return Effect.fail(
            new ToolRefusal({
              message:
                "kind only goes with category on search: it tells apart two categories of one name. Give category, or leave kind out.",
              example: call({
                ...searchArguments(input),
                category: "<a name categories list gives>",
                kind: input.kind === "transfer" ? undefined : input.kind,
              }),
            }),
          );
        }

        return Effect.gen(function* () {
          const found = yield* accountOf(caller.userId, input);

          const subject =
            input.subject === undefined
              ? undefined
              : yield* subjectOf(caller.userId, input.subject, (path) =>
                  call({ ...searchArguments(input), subject: path }),
                );

          const merchant =
            input.merchant === undefined
              ? undefined
              : yield* merchantNamed(caller.userId, input.merchant, (name) =>
                  call({ ...searchArguments(input), merchant: name }),
                );

          const category =
            input.category === undefined
              ? undefined
              : yield* namedCategory(
                  caller.userId,
                  input.category,
                  // A transfer has no category: only an expense or an income tells two of a name apart.
                  input.kind === "transfer" ? undefined : input.kind,
                  (path, kind) => call({ ...searchArguments(input), category: path, kind }),
                );

          const searched = yield* searchLines(caller.userId, {
            text: input.text,
            accountId: found?.id,
            subjectId: subject?.id,
            merchantId: merchant?.id,
            categoryId: category?.id,
            from: input.from,
            to: input.to,
            amountMin: input.amount_min,
            amountMax: input.amount_max,
            toReview: input.to_review,
            after: input.after,
            limit: input.limit ?? DEFAULT_LINES,
          });

          // Each instalment of a purchase says which (#576), with the purchase's note.
          const page = yield* withPurchases(caller.userId, searched);

          return searchText(page, input, {
            account: found === undefined ? undefined : named(found),
            subject: subject?.path,
            merchant: merchant?.name,
            category: category === undefined ? undefined : input.category?.trim(),
          });
        }).pipe(
          Effect.catchTags({
            LineSearchRefused: (refused) => {
              const { message, example } = SEARCH_REFUSALS[refused.reason];

              return Effect.fail(
                new ToolRefusal({
                  message,
                  example: call(
                    refused.reason === "cursor"
                      ? { ...searchArguments(input), after: undefined }
                      : example,
                  ),
                }),
              );
            },
            // A failure of the database is Gousset's, not the caller's: the door says so.
            QueryFailed: Effect.die,
          }),
        );
      }

      case "show": {
        const { line } = input;

        if (line === undefined || line.trim() === "") {
          return Effect.fail(
            new ToolRefusal({
              message: "show needs the line's handle, as search gives it after each line.",
              example: call({ action: "search", text: "corner cafe" }),
            }),
          );
        }

        return Effect.gen(function* () {
          const [detail, transfer, paid, expenses] = yield* Effect.all([
            showLine(caller.userId, line.trim()).pipe(
              Effect.flatMap((shown) => withLinePurchase(caller.userId, shown)),
            ),
            lineTransferOf(caller.userId, line.trim()),
            lineMerchant(caller.userId, line.trim()),
            lineExpensesOf(caller.userId, line.trim()),
          ]);

          const paidBack =
            detail.payback === null
              ? null
              : yield* subjectPathOf(caller.userId, benchmarkCurrency(caller), detail.payback);

          return showText(detail, transfer, paid, expenses, paidBack, caller.origin);
        }).pipe(
          Effect.catchTags({
            LineNotFound: () => Effect.fail(UNKNOWN_LINE(line)),
            QueryFailed: Effect.die,
          }),
        );
      }

      case "pair": {
        return pairRun(input, caller.userId, benchmarkCurrency(caller));
      }

      case "classify": {
        if (input.kind !== "transfer") {
          return classifyAction(caller.userId, benchmarkCurrency(caller), input, input.kind);
        }

        if (input.category !== undefined) {
          return Effect.fail(
            new ToolRefusal({
              message:
                "A transfer moves money between two of the user's accounts: it has no category. Leave category out, or classify the line as an expense or an income.",
              example: call({
                action: "classify",
                line: input.line ?? "<a handle>",
                kind: "transfer",
              }),
            }),
          );
        }

        if ((input.line?.trim() ?? "") === "") {
          return Effect.fail(
            new ToolRefusal({
              message:
                "classify needs the line's handle and its kind: transfer, with the other side's handle as other (or none for its only candidate).",
              example: call({ action: "classify", line: "<a handle>", kind: "transfer" }),
            }),
          );
        }

        return pairRun(input, caller.userId, benchmarkCurrency(caller));
      }

      case "unpair": {
        return unpairRun(input, caller.userId);
      }

      case "link": {
        return linkRun(input, caller.userId, benchmarkCurrency(caller));
      }

      case "unlink": {
        return unlinkRun(input, caller.userId);
      }

      case "split": {
        return splitRun(input, caller.userId, benchmarkCurrency(caller));
      }

      case "note": {
        return noteRun(input, caller.userId);
      }

      case "refuse_refund": {
        return refuseRefundRun(input, caller.userId);
      }

      case "delete_receipt": {
        return deleteReceiptRun(input, caller.userId);
      }
    }
  },
});
