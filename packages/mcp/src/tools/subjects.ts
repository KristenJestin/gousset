import {
  MAX_ATTACHED,
  MAX_PAYBACK_LINES,
  MAX_SUBJECTS,
  accountNamed,
  attachPayback,
  attachSubject,
  createSubject,
  deleteSubject,
  editSubject,
  lineExpensesOf,
  listSubjects,
  pathOf,
  paybacksWaiting,
  refuseProposals,
  showSubject,
  subjectDeletion,
  subjectMerchantsPreview,
  subjectNamed,
  subjectReceipts,
} from "@gousset/core";
import type {
  AccountStore,
  Expenses,
  Merchants,
  Money,
  PaybackAttachment,
  PaybackLine,
  PaybackRefused,
  PaybackSettings,
  PaybackState,
  PaybackWaiting,
  SubjectAccountBalance,
  SubjectAttachment,
  SubjectDeleted,
  SubjectDeletion,
  SubjectDetail,
  SubjectExpense,
  SubjectHeadline,
  SubjectList,
  SubjectListed,
  SubjectName,
  SubjectNotDeletable,
  SubjectPayback,
  SubjectReceipt,
  SubjectRecord,
  SubjectRefused,
  SubjectRuleFate,
  SubjectSaved,
} from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";
import { minorDigits } from "@gousset/import";
import { Effect, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import type { Caller } from "../tool";
import { amount, named } from "./accounts";
import { benchmarkCurrency, pathText } from "./categories";
import { merchantNamed } from "./merchants";
import { RECEIPT_TYPES, sizeText } from "./receipt-words";
import { ruleText } from "./rules";

// The subjects family (v0.5, #37; docs/vision.md, "Subjects"): what the money is spent for, beside
// its category. Every figure, proposal and refusal is the core's (`@gousset/core`'s subjects); the
// tool names subjects, accounts and merchants by name and answers in words.

/** What each field's description said before it shrank to what a call needs (#388): the help has it, word for word. */
const FIELD_HELP = {
  subject:
    'show, edit, attach, attach_payback, delete: the subject, by its path ("House > Garden shed") or its own name, any case.',
  waiting: "list: true gives only what the user still waits to be paid back for, with how much.",
  period: 'show: a year (2026; the current one if left out), or "all" for all time.',
  after:
    "show: its receipts after this one, exactly as the result's next call gives it. Never made up.",
  name: "create: its name; edit: its new name. 1 to 100 characters, no >.",
  parent:
    "create, edit: the subject it goes under, by path or name; null (edit) moves it to the top.",
  value:
    'create, edit: what it is worth, a decimal from 0 in currency ("12000", "8500.50"); null clears it.',
  currency: "With value: its ISO 4217 code; the user's own currency if left out.",
  loans:
    "create, edit: the loan accounts it is bought with (a home loan and a zero-rate one), as accounts lists them; edit replaces them all, [] removes every one. A loan is never a linked account too.",
  loan: "create, edit: one loan, as loans with it alone (kept for a release); null is loans []. Never with loans.",
  starts_on:
    "create, edit: the first day of its dates, YYYY-MM-DD (a trip, a renovation); null clears its dates.",
  ends_on:
    "create, edit: its last day, YYYY-MM-DD, on or after starts_on; left out or null, it goes on.",
  accounts:
    'create, edit: the accounts linked to it, as accounts lists them ("Name (Institution)" when two share a name); edit replaces them all, [] unlinks every one.',
  merchants:
    "create, edit: its merchants, as merchants lists them: a rule each attaches it to their expenses to come; edit replaces them all.",
  attach_past:
    "create, edit, with merchants: true attaches the past expenses of each merchant given too, those it had included.",
  payback_from:
    'create, edit: who pays it back ("Example Corp", a friend, an insurer), 1 to 100 characters: the option "paid back"; null turns it off and clears its days.',
  payback_asked_on:
    "create, edit, with payback_from: the day the user asked to be paid back, YYYY-MM-DD; null clears it.",
  payback_settled_on:
    "create, edit, with payback_from: the day the user marked it paid back by hand, whatever came back, YYYY-MM-DD; null clears it.",
  archived:
    "edit: true archives it (it keeps its expenses and gets no new one), false restores it.",
  expenses: "attach: expenses, by the id show writes after expense:.",
  lines:
    "attach: lines, by the handle lines search gives: each line's expense (every share of a split line). attach_payback: lines coming in that pay the subject back, by handle.",
  remove: "attach, attach_payback: true takes them off the subject.",
  decline:
    "attach: true declines a dated subject's proposals: never proposed for it again, unless attached by hand.",
};

const Names = Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_ATTACHED));

const SubjectsInput = Schema.Struct({
  action: Schema.Literals([
    "list",
    "show",
    "create",
    "edit",
    "attach",
    "attach_payback",
    "delete",
  ]).annotate({ description: "See the description." }),
  subject: Schema.optional(Schema.String.annotate({ description: "By path or name; any case." })),
  waiting: Schema.optional(Schema.Boolean),
  period: Schema.optional(
    Schema.Union([Schema.Literal("all"), Schema.Int]).annotate({
      description: 'show: a year, or "all"; this year if left out.',
    }),
  ),
  after: Schema.optional(Schema.String.annotate({ description: "show: as the result gives it." })),
  name: Schema.optional(
    Schema.String.annotate({ description: "create: its name; edit: its new name." }),
  ),
  parent: Schema.optional(
    Schema.NullOr(
      Schema.String.annotate({ description: "A subject by path or name; null (edit): the top." }),
    ),
  ),
  value: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: 'A decimal ("8500.50"); null clears.' })),
  ),
  currency: Schema.optional(Schema.String),
  loans: Schema.optional(Names.annotate({ description: "Loan accounts; edit replaces them all." })),
  loan: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: "Kept for a release: use loans." })),
  ),
  starts_on: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: "YYYY-MM-DD; null clears its dates." })),
  ),
  ends_on: Schema.optional(Schema.NullOr(Schema.String.annotate({ description: "YYYY-MM-DD." }))),
  accounts: Schema.optional(
    Names.annotate({ description: "Linked accounts; edit replaces them all." }),
  ),
  merchants: Schema.optional(
    Names.annotate({ description: "Its merchants; edit replaces them all." }),
  ),
  attach_past: Schema.optional(Schema.Boolean),
  payback_from: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: "Who pays it back; null turns it off." })),
  ),
  payback_asked_on: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: "YYYY-MM-DD." })),
  ),
  payback_settled_on: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: "YYYY-MM-DD." })),
  ),
  archived: Schema.optional(Schema.Boolean),
  expenses: Schema.optional(
    Names.annotate({ description: "attach: the ids show writes after expense:." }),
  ),
  lines: Schema.optional(Names.annotate({ description: "Handles lines search gives." })),
  remove: Schema.optional(Schema.Boolean),
  decline: Schema.optional(Schema.Boolean),
});

type SubjectsInput = typeof SubjectsInput.Type;

type Encoded = typeof SubjectsInput.Encoded;

const encodeInput = Schema.encodeSync(SubjectsInput);

const CREATE_EXAMPLE = {
  action: "create",
  name: "Van",
  merchants: ["Fuelstop"],
  attach_past: true,
} as const satisfies Encoded;

const DATED_EXAMPLE = {
  action: "create",
  name: "Alps 2026",
  starts_on: "2026-07-01",
  ends_on: "2026-07-14",
} as const satisfies Encoded;

const PAYBACK_EXAMPLE = {
  action: "attach_payback",
  subject: "Riverton trip",
  lines: ["<a handle show gave>"],
} as const satisfies Encoded;

/** The sentences of the description that moved to the help (#388), each word for word. */
const INTRO_HELP =
  "What the user's money is spent for, beside its category: subjects they make (Van, House > Garden shed, Alps 2026), nested at any depth, archived or deleted.";

const COUNTS_HELP =
  "An expense has zero, one or several; it counts whole in each, and once in a parent, which counts its children's expenses with its own: subjects' totals never add up.";

const OPTIONS_HELP =
  "A subject may have a value (what it is worth, and the loans it is bought with), dates (a trip, a renovation), and be paid back by someone else (a work trip, a shared holiday, a claim).";

const LIST_HELP =
  "`list`: the tree, each subject by its path, with its options and its figure: this year's cost and per month, or with dates its cost in all; paid back, where it stands (to ask, asked, partly paid back, paid back), spent, paid back and the difference, all time.";

const WAITING_HELP =
  "`list` with `waiting: true`: only what the user still waits to be paid back for, with how much.";

const SHOW_HELP =
  '`show` one (`subject`) for `period` (a year, the current one by default, or "all"): total, month by month, by category, its loans and other accounts with their balances, its value, what is owed and owned, children, latest expenses, its receipts (no file; `after` reads on); with dates, the proposals: the expenses of its period not attached yet; paid back, its payback lines and the candidates: lines coming in that may pay it back.';

const CONFIRM_HELP =
  "A proposal or a candidate is the user's to confirm: never attach one without their yes.";

const USE_HELP = 'Use it for "what did the van cost this year?" or "what did the Alps trip cost?".';

const CREATE_HELP =
  "Writes (write scope): `create` (`name`; `parent`, `value` with `currency`, `loans`, `starts_on`, `ends_on`, `accounts`, `merchants`)";

const EDIT_HELP =
  "`edit` one by `subject`: only what it is given changes, null clears, `loans`, `accounts` and `merchants` replace the whole list, `archived` archives or restores it.";

const MERCHANTS_HELP =
  '`merchants`: a rule "merchant is" each attaches the subject to their expenses to come; `attach_past: true` attaches their past ones too.';

const ATTACH_HELP =
  "`attach` `expenses` (the ids show writes) or `lines` (handles lines search gives) to `subject`; `remove: true` takes them off; `decline: true` declines proposals, remembered: never proposed for it again unless attached by hand.";

const PAYBACK_HELP =
  '`payback_from` (who pays it back) turns "paid back" on, null off; `payback_asked_on`, `payback_settled_on` (paid back by hand) are days.';

const ATTACH_PAYBACK_HELP = `\`attach_payback\` \`lines\` (handles of lines coming in, at most ${MAX_PAYBACK_LINES}) to \`subject\`: what pays it back, no income then; \`remove: true\` detaches them, each an income again.`;

const NAMING_HELP =
  'Name subjects by path ("House > Garden shed") or by their own name when only one has it, merchants as `merchants` lists them, accounts as `accounts` does.';

const REFUSED_HELP = `Refused, saying what to do: an unknown or ambiguous name, a sibling's name or one holding ">", a subject under itself or one of its descendants, an archived parent, an expense attached to an archived subject, a value with more decimals than its currency, a loan that is no loan account, \`loan\` with \`loans\`, an end before the start or without one, an income (only expenses have subjects), over ${MAX_ATTACHED} expenses at once, ${MAX_SUBJECTS} subjects; as payback, a line going out, held, split, linked, a transfer's side, of another currency or paying back another subject, a subject without the option, "paid back" turned off while lines pay it back.`;

const DELETE_HELP =
  "delete (a write): deletes a subject for good, only on the user's word, and frees its name: its expenses lose it and keep their category, its declined proposals and account links go, the rules that attach only it are deleted, the others lose it and keep the rest; the answer names each rule. Refused while a subject is within it (delete or move it first) or lines pay it back (detach them first). show says first what keeps it, or what goes with it. To keep its expenses and rules, archive it instead (edit with archived: true).";

const EXAMPLES_HELP = `Examples: ${JSON.stringify(CREATE_EXAMPLE)} · ${JSON.stringify(DATED_EXAMPLE)} · ${JSON.stringify(PAYBACK_EXAMPLE)} · {"action":"show","subject":"House > Garden shed","period":"all"} · {"action":"attach","subject":"Alps 2026","expenses":["<an id show gave>"]} · {"action":"edit","subject":"Garden shed","parent":null}`;

/** Each field of an action with the text it had in the listing. */
const fieldsHelp = (names: ReadonlyArray<keyof typeof FIELD_HELP>) =>
  names.map((name) => `${name}: ${FIELD_HELP[name]}`).join("\n");

const CREATE_FIELDS = [
  "name",
  "parent",
  "value",
  "currency",
  "loans",
  "loan",
  "starts_on",
  "ends_on",
  "accounts",
  "merchants",
  "attach_past",
  "payback_from",
  "payback_asked_on",
  "payback_settled_on",
] as const;

const DESCRIPTION = `What the user's money is spent for, beside its category: subjects they make (Van, House > Garden shed, Alps 2026), nested at any depth, with an optional value, dates and payback. An expense counts whole in each subject it has: subjects' totals never add up.

\`list\` gives the tree with each figure (\`waiting: true\`: what the user waits to be paid back for); \`show\` one subject, for a \`period\` (a year or "all"): its costs, accounts, value, children, receipts, proposals and payback. A proposal or a candidate is the user's to confirm: never attach one without their yes. For a month by subject, \`month\` \`spending\` with \`by: "subject"\`; for a subject's lines, \`lines\` \`search\` with \`subject\`; to share a line between subjects, \`lines\` \`split\` with each share's \`subjects\`.

Writes need the write scope: \`create\` (\`name\`, then its dates, value, loans, accounts, merchants, payback), \`edit\` (only what is given; null clears), \`attach\` (\`expenses\` or \`lines\`; \`remove\`, \`decline\`), \`attach_payback\` (\`lines\` coming in), \`delete\` (only on the user's word). Name a subject by its path ("House > Garden shed") or its own name. Refused, saying what to do: an unknown or ambiguous name, a sibling's name, a subject under itself, an income. Detail and fields: {"action":"help","about":"create"}.

Example: ${JSON.stringify(DATED_EXAMPLE)}`;

const call = (input: Encoded) => `subjects ${JSON.stringify(input)}`;

const refuse = (message: string, example: Encoded) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

const LIST_CALL = { action: "list" } as const satisfies Encoded;

/** A name as the caller gave it, cut so that one long argument never fills an error. */
const clip = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);

const quoted = (label: string) => (label === "" ? "(no label)" : `"${label}"`);

/** Sums in other currencies, never converted; nothing when there are none. */
const elsewhereText = (elsewhere: ReadonlyArray<Money>) =>
  elsewhere.length === 0
    ? ""
    : `, and ${elsewhere.map(amount).join(" + ")} in another currency, not converted`;

const datesText = (startsOn: string, endsOn: string | null) =>
  endsOn === null ? `from ${startsOn}, ongoing` : `from ${startsOn} to ${endsOn}`;

/** A subject's figure in the list: this year's and per month, or with dates in all. */
function headlineText(headline: SubjectHeadline): string {
  switch (headline.kind) {
    case "monthly": {
      const perMonth =
        headline.perMonth === null
          ? ""
          : `, ${amount(headline.perMonth)} a month over ${headline.months} month(s)`;

      return `${amount(headline.total)}${elsewhereText(headline.elsewhere)} in ${headline.year}${perMonth}`;
    }

    case "dated": {
      return `${datesText(headline.startsOn, headline.endsOn)}: ${amount(headline.total)}${elsewhereText(headline.elsewhere)} in all`;
    }
  }
}

/** Its value, loans and linked accounts, in words; its dates too unless `withDates` is false. */
function optionsOf(
  subject: Pick<SubjectRecord, "value" | "loans" | "accounts" | "startsOn" | "endsOn">,
  withDates: boolean,
): ReadonlyArray<string> {
  const loans = subject.loans.map(named).join(", ");

  return [
    ...(subject.value === null ? [] : [`worth ${amount(subject.value)}`]),
    ...(subject.loans.length === 0
      ? []
      : [`bought with the loan${subject.loans.length === 1 ? "" : "s"} ${loans}`]),
    ...(withDates && subject.startsOn !== null
      ? [`dates ${datesText(subject.startsOn, subject.endsOn)}`]
      : []),
    ...(subject.accounts.length === 0
      ? []
      : [`linked to ${subject.accounts.map(named).join(", ")}`]),
  ];
}

const archivedText = (archived: boolean) => (archived ? " (archived)" : "");

const subjectsCount = (count: number) => (count === 1 ? "1 subject" : `${count} subjects`);

/** A group (#300): a subject with subjects within, whose figure counts theirs with its own. */
const groupText = (within: number) =>
  within === 0 ? "" : ` (a group of ${subjectsCount(within)}, its figure counting theirs)`;

/** A month `YYYY-MM` before `year`'s first: a subject that cost nothing that year, and did before. */
const before = (month: string | null, year: number): month is string =>
  month !== null && month < `${year}-01`;

/**
 * A subject's figure in the list: with nothing this year but expenses before, when it last cost
 * (#300), never a mere zero; otherwise its headline.
 */
function figureText(subject: Pick<SubjectListed, "headline" | "lastExpense">): string {
  const { headline, lastExpense } = subject;

  return headline.kind === "monthly" && before(lastExpense, headline.year)
    ? `nothing in ${headline.year}, last expense ${lastExpense}`
    : headlineText(headline);
}

/** Who pays a subject back, and the days the user asked and settled it. */
const settingsText = (settings: PaybackSettings) =>
  `paid back by ${settings.from}${settings.askedOn === null ? "" : `, asked on ${settings.askedOn}`}${settings.settledOn === null ? "" : `, settled by hand on ${settings.settledOn}`}`;

const STATE_WORDS = {
  paid_back: "paid back",
  partly: "partly paid back",
  asked: "asked",
  to_ask: "to ask",
} as const satisfies { readonly [State in PaybackState]: string };

/** Where a paid-back subject stands, with its days. */
function stateText(payback: {
  readonly state: PaybackState;
  readonly askedOn: string | null;
  readonly settledOn?: string | null;
}): string {
  const { settledOn = null, askedOn } = payback;

  switch (payback.state) {
    case "paid_back": {
      return settledOn === null ? "paid back" : `paid back, settled by hand on ${settledOn}`;
    }

    case "asked": {
      return `asked on ${askedOn ?? "a day not given"}, nothing back yet`;
    }

    case "partly":
    case "to_ask": {
      return STATE_WORDS[payback.state];
    }
  }
}

/** Paid back less spent, its sign written: positive when more came back than it cost. */
const signed = (money: Money) => (money.minor > 0 ? `+${amount(money)}` : amount(money));

const paybackFiguresText = (payback: SubjectPayback) =>
  `spent ${amount(payback.spent)}, paid back ${amount(payback.paidBack)}, difference ${signed(payback.difference)}`;

/** The call that detaches `lineIds` from the subject at `path`: each an income again. */
export const detachPaybackCall = (path: string, lineIds: ReadonlyArray<string>) =>
  call({ action: "attach_payback", subject: path, lines: [...lineIds], remove: true });

/** A subject's path, by its id, as the list reads its parents; its own name once it is gone. */
export function subjectPathOf(owner: string, currency: string, subject: SubjectName) {
  return listSubjects(owner, currency).pipe(
    Effect.map((list) => pathOf(list.subjects, subject.id) || subject.name),
    Effect.catchTag("QueryFailed", Effect.die),
  );
}

/** The tree, each subject by its path, its figure and its options. */
export function listText(list: SubjectList): string {
  if (list.subjects.length === 0) {
    return `The user has no subject yet. A subject is what money is spent for (a van, a house, a trip); make one with: ${call(CREATE_EXAMPLE)}`;
  }

  const [first] = list.subjects;

  const rows = list.subjects.map((subject) => {
    const options = [
      ...optionsOf(subject, false),
      ...(subject.payback === null
        ? []
        : [
            `${settingsText(subject.payback)}: ${STATE_WORDS[subject.payback.state]}, ${paybackFiguresText(subject.payback)}`,
          ]),
    ];

    return `- ${pathOf(list.subjects, subject.id)}${archivedText(subject.archived)}${groupText(subject.within)}: ${figureText(subject)}${options.length === 0 ? "" : `; ${options.join("; ")}`}`;
  });

  return [
    `${list.subjects.length} subject(s), in ${list.currency}, read on ${list.today}, each by its path, a parent before its children. A parent counts its children's expenses with its own, each once; an expense on several subjects counts whole in each, so the figures never add up.`,
    rows.join("\n"),
    `One subject's costs, month by month and by category: ${call({ action: "show", subject: first === undefined ? "Van" : pathOf(list.subjects, first.id), period: "all" })}`,
  ].join("\n\n");
}

/** An expense as show lists it, with the id attach takes. */
const expenseText = (expense: SubjectExpense) =>
  `- ${expense.happenedOn}, ${expense.merchant ?? "no merchant"}, ${quoted(expense.label)}, in ${pathText(expense.category)}: ${amount(expense.net)}; expense: ${expense.entryId}`;

const balanceText = (account: SubjectAccountBalance) =>
  `${named(account)}${account.closedOn === null ? "" : ", closed"}, balance ${amount(account.balance)}`;

function periodText(detail: SubjectDetail): string {
  return detail.period.kind === "year"
    ? `${detail.period.year} (${detail.period.from} to ${detail.period.to})`
    : `all time, to ${detail.period.to}`;
}

/** What a dated subject proposes, never attached without the user's yes; nothing without dates. */
function proposalsText(detail: SubjectDetail, path: string): ReadonlyArray<string> {
  const { proposals } = detail;

  if (proposals === null) {
    return [];
  }

  const [first] = proposals.expenses;

  if (first === undefined) {
    return ["Proposals: no expense of its period waits to be attached."];
  }

  const more =
    proposals.more === 0
      ? []
      : [`And ${proposals.more} more: attach or decline these, then show it again.`];

  return [
    [
      `Proposals: ${proposals.expenses.length + proposals.more} expense(s) of its period attached neither to it nor to a subject within it, the oldest first. They are the user's to confirm: never attach one without the user's yes.`,
      ...proposals.expenses.map(expenseText),
      ...more,
      `Once the user says yes: ${call({ action: "attach", subject: path, expenses: [first.entryId] })}; one the user says is not for it: ${call({ action: "attach", subject: path, expenses: [first.entryId], decline: true })}`,
    ].join("\n"),
  ];
}

/** A line that pays a subject back, or may, with the handle attach_payback takes. */
const paybackLineText = (line: PaybackLine) =>
  `- ${line.bookedOn}, ${named(line.account)}: ${amount(line.amount)}, ${quoted(line.label)}; line: ${line.lineId}`;

/** A paid-back subject's figures, its payback lines and its candidates; nothing without the option. */
function paybackText(detail: SubjectDetail, path: string): ReadonlyArray<string> {
  const { payback } = detail;

  if (payback === null) {
    return [];
  }

  const [line] = payback.lines;
  const [candidate] = payback.candidates;
  const below = payback.through.reduce((sum, each) => sum + each.paidBack.minor, 0);

  // Its paid back counts the payback lines of the subjects within it (#346), named each with its
  // own lines' sum (#357) and listed on theirs.
  const within =
    payback.through.length === 0
      ? ""
      : ` Of what came back, ${amount({ minor: below, currency: detail.currency })} pays back subjects within it, by lines of their own: ${payback.through.map((each) => `${[path, ...each.names].join(" > ")} ${amount(each.paidBack)} (${counted(each.lines, "line")})`).join("; ")}. Show one to read its lines.`;

  return [
    `Paid back by ${payback.from}, all time, in ${detail.currency}: ${paybackFiguresText(payback)} (paid back less spent). State: ${stateText(payback)}.${within}`,
    line === undefined
      ? "No line pays it back yet."
      : [
          "Its payback lines, oldest first (booked on, account: amount, label; the handle attach_payback takes):",
          ...payback.lines.map(paybackLineText),
          `To detach one: ${detachPaybackCall(path, [line.lineId])}`,
        ].join("\n"),
    candidate === undefined
      ? "No line coming in may pay it back: none of the user's currency since its start, or its first expense, that is an income of its own."
      : [
          `Candidates: ${payback.candidates.length} line(s) coming in that may pay it back, the payer's words first, then the newest. They are the user's to confirm: never attach one without the user's yes.`,
          ...payback.candidates.map(paybackLineText),
          `Once the user says yes: ${call({ action: "attach_payback", subject: path, lines: [candidate.lineId] })}`,
        ].join("\n"),
  ];
}

/** What the user still waits to be paid back for, with how much, in the order the core gives. */
export function waitingText(waiting: ReadonlyArray<PaybackWaiting>, currency: string): string {
  const [first] = waiting;

  if (first === undefined) {
    return `The user waits to be paid back for nothing: no subject paid back by someone else is to ask, asked or partly paid back, archived ones aside. A subject is paid back with: ${call({ action: "edit", subject: "Riverton trip", payback_from: "Example Corp" })}`;
  }

  return [
    `The user waits to be paid back for ${waiting.length} subject(s), in ${currency}: those to ask first, then those asked, by the day they were, then those partly paid back.`,
    waiting
      .map(
        (each) =>
          `- ${each.path}, by ${each.from}: waits for ${amount(each.waiting)} (spent ${amount(each.spent)}, paid back ${amount(each.paidBack)}); ${stateText(each)}`,
      )
      .join("\n"),
    `One subject's payback lines and candidates: ${call({ action: "show", subject: first.path, period: "all" })}`,
  ].join("\n\n");
}

/** The most receipts `show` lists at once; `after` reads on. */
const RECEIPTS_SHOWN = 30;

/**
 * A page of a subject's receipts (#217), its expenses' and its payback lines', from the `start`th:
 * name, type, size, the line, and where the user gets each, or all in one zip; never their bytes,
 * which MCP does not carry. `origin`, the app's address, makes each a link; when more remain, the
 * next call reads them.
 */
export function receiptsText(
  receipts: ReadonlyArray<SubjectReceipt>,
  start: number,
  subject: { readonly id: string; readonly path: string },
  origin: string | undefined,
): ReadonlyArray<string> {
  if (receipts.length === 0) {
    return [];
  }

  const shown = receipts.slice(start, start + RECEIPTS_SHOWN);
  const last = shown.at(-1);

  const which =
    start === 0
      ? `(${receipts.length})`
      : `${start + 1} to ${start + shown.length} of ${receipts.length}`;

  return [
    [
      `Its receipts ${which}, its expenses' and its payback lines', by the lines' days. MCP carries no file: the user downloads them in Gousset, signed in, each at its address or all in one zip at ${origin ?? ""}/api/subjects/${subject.id}/receipts:`,
      ...shown.map(
        (receipt) =>
          `- ${receipt.fileName}, ${RECEIPT_TYPES[receipt.mediaType]}, ${sizeText(receipt.size)}, of the line of ${receipt.bookedOn} ${JSON.stringify(receipt.label)} (line: ${receipt.lineId}): ${origin ?? ""}/api/receipts/${receipt.id}`,
      ),
      ...(start + shown.length >= receipts.length || last === undefined
        ? []
        : [
            `More receipts remain. Read them with: ${call({ action: "show", subject: subject.path, after: last.id })}`,
          ]),
    ].join("\n"),
  ];
}

/** A subject's page: its costs in the period, its options, its children, expenses and receipts. */
export function showText(
  detail: SubjectDetail,
  path: string,
  receipts: ReadonlyArray<SubjectReceipt> = [],
  origin?: string,
): string {
  const options = [
    ...(detail.value === null ? [] : [`Value: ${amount(detail.value)}.`]),
    // Its loans apart, then the other linked accounts: each account once (#295).
    ...(detail.loans.length === 0
      ? []
      : [
          `Loans: ${detail.loans.map(balanceText).join("; ")}.`,
          `Owed on its loans, their capital left: ${detail.owed.map(amount).join(" and ")}.`,
        ]),
    // What its owner owns in it, per currency, never converted (#286, #295).
    ...(detail.loans.length === 0 || detail.owned.length === 0
      ? []
      : [`Owned (value less owed): ${detail.owned.map(amount).join(" and ")}.`]),
    ...(detail.startsOn === null ? [] : [`Dates: ${datesText(detail.startsOn, detail.endsOn)}.`]),
    ...(detail.accounts.length === 0
      ? []
      : [
          `${detail.loans.length === 0 ? "Linked accounts" : "Other linked accounts"}: ${detail.accounts.map(balanceText).join("; ")}.`,
        ]),
    detail.merchants.length === 0
      ? "No merchant's rule attaches it."
      : `Its merchants, whose rule attaches it to their expenses: ${detail.merchants.map((merchant) => merchant.name).join(", ")}.`,
    ...(detail.otherRules === 0
      ? []
      : [
          `${detail.otherRules} other rule(s) attach it: rules ${JSON.stringify({ action: "list" })}.`,
        ]),
  ];

  const months =
    detail.months.length === 0
      ? []
      : [
          [
            "By month:",
            ...detail.months.map((each) => `- ${each.month}: ${amount(each.spent)}`),
          ].join("\n"),
        ];

  const categories =
    detail.categories.length === 0
      ? []
      : [
          [
            "By category, the largest first:",
            ...detail.categories.map(
              (each) => `- ${pathText(each.category)}: ${amount(each.spent)}`,
            ),
          ].join("\n"),
        ];

  const year = detail.period.kind === "year" ? detail.period.year : null;

  /** Nothing in the period: since when, or that it never cost (#300); nothing otherwise. */
  const lastText = (spent: Pick<SubjectDetail, "total" | "elsewhere" | "lastExpense">) => {
    if (spent.total.minor !== 0 || spent.elsewhere.length > 0) {
      return "";
    }

    if (spent.lastExpense === null) {
      return "; no expense yet";
    }

    return year !== null && before(spent.lastExpense, year)
      ? `; nothing in ${year}, last expense ${spent.lastExpense}`
      : "";
  };

  const { itself } = detail;

  // A group (#300) leads with its subjects within, each with its cost in the period, then its own
  // part: what lets the user read its figure as theirs.
  const children =
    detail.children.length === 0
      ? []
      : [
          [
            `A group of ${subjectsCount(detail.children.length)}. What each cost ${year === null ? "all time" : `in ${year}`}, an expense on several of them counted once in ${detail.name}:`,
            ...detail.children.map(
              (child) =>
                `- ${path} > ${child.name}${archivedText(child.archived)}: ${amount(child.total)}${elsewhereText(child.elsewhere)}${lastText(child)}`,
            ),
            ...(itself.total.minor === 0 && itself.elsewhere.length === 0
              ? []
              : [
                  `- ${path} itself, its expenses on none of them: ${amount(itself.total)}${elsewhereText(itself.elsewhere)}`,
                ]),
          ].join("\n"),
        ];

  const last =
    year !== null && detail.total.minor === 0 && before(detail.lastExpense, year)
      ? [
          `Nothing in ${year}; its last expense was in ${detail.lastExpense}: ${call({ action: "show", subject: path, period: Number(detail.lastExpense.slice(0, 4)) })}`,
        ]
      : [];

  const { latest, count } = detail.expenses;

  const expenses =
    latest.length === 0
      ? ["No expense in the period."]
      : [
          [
            `Its latest expenses, newest first (${latest.length} of ${count} in the period; day, merchant, label, category: net cost; the id attach takes):`,
            ...latest.map(expenseText),
          ].join("\n"),
        ];

  return [
    [
      `Subject: ${path}${archivedText(detail.archived)}. Period: ${periodText(detail)}, in ${detail.currency}.`,
      `Cost: ${amount(detail.total)}${elsewhereText(detail.elsewhere)}, its subjects within counted with it, each expense once.`,
      ...last,
      ...options,
    ].join("\n"),
    ...children,
    ...paybackText(detail, path),
    ...months,
    ...categories,
    ...expenses,
    ...receiptsText(receipts, 0, { id: detail.id, path }, origin),
    ...proposalsText(detail, path),
  ].join("\n\n");
}

/** The subject named `name`, or the refusal to give; `retry` writes the call again with a path. */
function subjectOf(owner: string, name: string, retry: (path: string) => Encoded) {
  return subjectNamed(owner, name.trim()).pipe(
    Effect.catchTags({
      SubjectNameUnknown: (unknown) => {
        const [first] = unknown.close;

        return first === undefined
          ? refuse(
              `No subject of the user's is named "${clip(unknown.name)}". Name one by its path ("House > Garden shed") or its own name, as list writes it.`,
              LIST_CALL,
            )
          : refuse(
              `No subject of the user's is named "${clip(unknown.name)}". Close: ${unknown.close.join(", ")}. Call again with one of them, as it is written.`,
              retry(first),
            );
      },
      SubjectNameAmbiguous: (ambiguous) =>
        refuse(
          `Several subjects are named "${clip(ambiguous.name)}": ${ambiguous.matches.join(", ")}. Name one by its path, as written here.`,
          retry(ambiguous.matches[0] ?? ambiguous.name),
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/** "Name (Institution)", as `accounts` writes an account whose name another shares. */
const WITH_INSTITUTION = /^(.+) \(([^()]+)\)$/;

/** The account a caller names, as `accounts` lists it, or the refusal to give. */
function accountOf(owner: string, written: string, field: string) {
  const text = written.trim();
  const split = WITH_INSTITUTION.exec(text);
  const accountsCall = `accounts ${JSON.stringify({ action: "list" })}`;

  return accountNamed(owner, text).pipe(
    Effect.catchTag("AccountNameUnknown", (unknown) =>
      split === null
        ? Effect.fail(unknown)
        : accountNamed(owner, split[1] ?? text, split[2] ?? undefined),
    ),
    Effect.catchTags({
      AccountNameUnknown: (unknown) =>
        Effect.fail(
          new ToolRefusal({
            message:
              unknown.accounts.length === 0
                ? `The user has no account in Gousset yet: ${field} names none.`
                : `${field}: no account of the user's is named "${clip(text)}". Their accounts: ${unknown.accounts.map(named).join(", ")}. Name one as written here.`,
            example: accountsCall,
          }),
        ),
      AccountNameAmbiguous: (ambiguous) =>
        Effect.fail(
          new ToolRefusal({
            message: `${field}: several accounts of the user's are named "${clip(ambiguous.name)}": ${ambiguous.matches.map(named).join(", ")}. Name one as written here, its institution in brackets.`,
            example: accountsCall,
          }),
        ),
    }),
  );
}

/** A decimal from 0; its minor units are the currency's. */
const DECIMAL = /^(\d{1,13})(?:[.,](\d+))?$/;

/** The value a caller writes, in minor units of `currency`, or undefined when it is none. */
function minorOf(written: string, currency: string): number | undefined {
  const match = DECIMAL.exec(written.trim());
  const digits = minorDigits(currency);
  const fraction = match?.[2] ?? "";

  return match === null || fraction.length > digits
    ? undefined
    : Number(`${match[1] ?? "0"}${fraction.padEnd(digits, "0")}`);
}

/** The value and its currency a create or an edit sets: left out, null, or in minor units. */
function valueOf(input: SubjectsInput, caller: Caller, encoded: Encoded) {
  const { value } = input;

  if (value === undefined) {
    return input.currency === undefined
      ? Effect.succeed(undefined)
      : refuse("currency goes with value: give the value too, a decimal in that currency.", {
          ...encoded,
          value: "12000",
        });
  }

  if (value === null) {
    return Effect.succeed({ valueMinor: null, valueCurrency: null });
  }

  const currency = (input.currency ?? benchmarkCurrency(caller)).trim().toUpperCase();
  const minor = minorOf(value, currency);
  const digits = minorDigits(currency);

  return minor === undefined
    ? refuse(
        `value is what the subject is worth in ${currency}: a decimal from 0 with at most ${digits} decimals, without sign nor currency ("12000"${digits > 0 ? `, "8500.${"5".padEnd(digits, "0")}"` : ""}).`,
        { ...encoded, value: "12000" },
      )
    : Effect.succeed({ valueMinor: minor, valueCurrency: currency });
}

/**
 * The loans a create or an edit names (#295): `loans`, or `loan` alone, the one-item shorthand kept
 * for a release; never both.
 */
function loansOf(owner: string, input: SubjectsInput, encoded: Encoded) {
  return Effect.gen(function* () {
    const { loan, loans } = input;

    if (loan !== undefined && loans !== undefined) {
      const { loan: _, ...rest } = encoded;

      return yield* refuse(
        "Give loans or loan, not both: loans lists every loan the subject is bought with, loan is one alone. Put them all in loans.",
        { ...rest, loans: [...new Set([...(loan === null ? [] : [loan]), ...loans])] },
      );
    }

    const written = loans ?? (loan === undefined ? undefined : loan === null ? [] : [loan]);

    if (written === undefined) {
      return undefined;
    }

    return yield* Effect.forEach(written, (each) =>
      accountOf(owner, each, loans === undefined ? "loan" : "loans").pipe(
        Effect.map((found) => found.id),
      ),
    );
  });
}

/** The ids of what a create or an edit names: its parent, loans, accounts and merchants. */
function namesOf(owner: string, input: SubjectsInput, caller: Caller, encoded: Encoded) {
  return Effect.gen(function* () {
    const { parent, accounts, merchants } = input;

    const parentId =
      parent === undefined || parent === null
        ? parent
        : (yield* subjectOf(owner, parent, (path) => ({ ...encoded, parent: path }))).id;

    const loanAccountIds = yield* loansOf(owner, input, encoded);

    const accountIds =
      accounts === undefined
        ? undefined
        : yield* Effect.forEach(accounts, (each) =>
            accountOf(owner, each, "accounts").pipe(Effect.map((found) => found.id)),
          );

    const merchantIds =
      merchants === undefined
        ? undefined
        : yield* Effect.forEach(merchants, (each) =>
            merchantNamed(owner, each.trim()).pipe(Effect.map((found) => found.id)),
          );

    const value = yield* valueOf(input, caller, encoded);

    return {
      parentId,
      loanAccountIds,
      accountIds,
      merchantIds,
      valueMinor: value?.valueMinor,
      valueCurrency: value?.valueCurrency,
      startsOn: input.starts_on,
      // starts_on null clears its dates, the end with them unless it is given (and then refused).
      endsOn: input.starts_on === null && input.ends_on === undefined ? null : input.ends_on,
      attachPast: input.attach_past,
    };
  });
}

/** Why a change of the subjects was refused, what to do, and the call to make instead. */
function subjectRefusal(
  refused: SubjectRefused,
  input: SubjectsInput,
  encoded: Encoded,
  caller: Caller,
) {
  const subject = input.subject ?? input.name ?? "Van";

  switch (refused.reason) {
    case "name": {
      return refuse(
        'A subject\'s name is 1 to 100 characters, without ">", which only writes a path ("House > Garden shed"): name a child by its own name, with parent.',
        { action: "create", name: "Garden shed", parent: "House" },
      );
    }

    case "parent_missing": {
      return refuse(
        "The parent is none of the user's subjects any more: list them again.",
        LIST_CALL,
      );
    }

    case "parent_archived": {
      return refuse(
        `"${clip(input.parent ?? "")}" is archived: an archived subject can no longer be a parent. Restore it first, or choose another parent.`,
        { action: "edit", subject: input.parent ?? "House", archived: false },
      );
    }

    case "cycle": {
      return refuse(
        `"${clip(subject)}" cannot go under itself nor under one of its own subjects within: choose a parent outside its branch, or null for the top level.`,
        { action: "edit", subject, parent: null },
      );
    }

    case "value": {
      return refuse(
        'value is a decimal from 0 with no more decimals than its currency has, and currency an ISO 4217 code ("EUR").',
        { ...encoded, value: "12000", currency: benchmarkCurrency(caller) },
      );
    }

    case "loan": {
      return Effect.fail(
        new ToolRefusal({
          message: `${JSON.stringify((input.loans ?? [input.loan ?? ""]).map(clip))}: one is no loan account of the user's. Name in loans only their accounts of kind loan, as accounts lists them, or [] for none.`,
          example: `accounts ${JSON.stringify({ action: "list" })}`,
        }),
      );
    }

    case "account": {
      return Effect.fail(
        new ToolRefusal({
          message: "A linked account is none of the user's any more: list their accounts again.",
          example: `accounts ${JSON.stringify({ action: "list" })}`,
        }),
      );
    }

    case "dates": {
      return refuse(
        "starts_on and ends_on are days that exist, YYYY-MM-DD; the end is on or after the start, and needs one.",
        { ...encoded, starts_on: "2026-07-01", ends_on: "2026-07-14" },
      );
    }

    case "too_many": {
      return refuse(
        `The user has ${MAX_SUBJECTS} subjects, archived ones included, the most there may be: edit one of them instead.`,
        LIST_CALL,
      );
    }

    case "archived": {
      return refuse(
        `"${clip(subject)}" is archived: it gets no new expense nor merchant. An expense may still be taken off it (attach with remove: true); to attach some, restore it first.`,
        { action: "edit", subject, archived: false },
      );
    }

    case "not_an_expense": {
      return refuse(
        "Only an expense has subjects: one of them is an income (money in). Leave it out.",
        { action: "show", subject },
      );
    }

    case "entries": {
      return refuse(`At most ${MAX_ATTACHED} expenses in one call: give them in parts.`, {
        ...encoded,
        expenses: (input.expenses ?? []).slice(0, MAX_ATTACHED),
      });
    }

    case "period": {
      return refuse('period is a year from 1900 to 9999, or "all" for all time.', {
        action: "show",
        subject,
        period: "all",
      });
    }

    case "payback": {
      return refuse(
        "payback_from, who pays the subject back, is 1 to 100 characters; payback_asked_on and payback_settled_on are days that exist, YYYY-MM-DD, and need payback_from, given now or before.",
        {
          ...encoded,
          payback_from: "Example Corp",
          payback_asked_on: undefined,
          payback_settled_on: undefined,
        },
      );
    }

    case "payback_lines": {
      // `edit` gives the call that detaches them (`paybackLinesRefusal`); this is the fallback.
      return refuse(
        `Lines pay "${clip(subject)}" back: detach them first, then turn "paid back" off; show lists them.`,
        { action: "show", subject, period: "all" },
      );
    }
  }
}

/** The refusals every change of a subject may meet, as the core gives them. */
function savingRefusals(input: SubjectsInput, encoded: Encoded, caller: Caller) {
  return {
    SubjectRefused: (refused: SubjectRefused) => subjectRefusal(refused, input, encoded, caller),
    SubjectNameTaken: (taken: { readonly name: string }) =>
      refuse(
        `A subject under the same parent is named "${clip(taken.name)}" already (any case): choose another name, or edit that one.`,
        LIST_CALL,
      ),
    MerchantNotFound: () =>
      Effect.fail(
        new ToolRefusal({
          message:
            "A merchant is gone: it was just merged away. Find the name it goes by now, then call again with it.",
          example: `merchants ${JSON.stringify({ action: "list" })}`,
        }),
      ),
    TooManyRules: (many: { readonly limit: number }) =>
      Effect.fail(
        new ToolRefusal({
          message: `The user has ${many.limit} rules, the most there may be, and each merchant of a subject is one: delete a rule they no longer need first.`,
          example: `rules ${JSON.stringify({ action: "list" })}`,
        }),
      ),
    QueryFailed: Effect.die,
  };
}

/** The subject's path once saved: the list reads its parents. */
function savedPath(owner: string, caller: Caller, saved: SubjectSaved) {
  return listSubjects(owner, benchmarkCurrency(caller)).pipe(
    Effect.map((list) => pathOf(list.subjects, saved.id) || saved.name),
  );
}

/** What a create or an edit did, and what its merchants' past expenses come to. */
function savedText(
  owner: string,
  caller: Caller,
  saved: SubjectSaved,
  input: SubjectsInput,
  lead: string,
) {
  return Effect.gen(function* () {
    const path = yield* savedPath(owner, caller, saved);

    const options = [
      ...optionsOf(saved, true),
      ...(saved.payback === null ? [] : [settingsText(saved.payback)]),
    ];

    const described = `${lead} the subject ${path}${archivedText(saved.archived)}${options.length === 0 ? "" : `: ${options.join("; ")}`}.`;

    const merchants = yield* Effect.forEach(input.merchants ?? [], (each) =>
      merchantNamed(owner, each.trim()),
    );

    if (merchants.length === 0) {
      return described;
    }

    const names = merchants.map((each) => each.name);
    const rules = `A rule "merchant is" for each of ${names.join(", ")} attaches it to their expenses to come.`;

    if (input.attach_past === true) {
      return `${described}\n${rules} ${saved.attached} past expense(s) of theirs attached now.`;
    }

    // What the call below would attach: neither the subject's already, nor declined for it.
    const preview = yield* subjectMerchantsPreview(
      owner,
      merchants.map((each) => each.id),
      benchmarkCurrency(caller),
      saved.id,
    );

    return `${described}\n${rules} Their past expenses stay as they are: ${preview.expenses} of them, ${amount(preview.total)}${elsewhereText(preview.elsewhere)}. To attach them too: ${call({ action: "edit", subject: path, merchants: names, attach_past: true })}`;
  });
}

/** The accounts given as linked that are its loans: a loan stays one, listed once (#295). */
function loansLinkedText(
  saved: SubjectSaved,
  accountIds: ReadonlyArray<string> | undefined,
): string {
  const both = saved.loans.filter((loan) => accountIds?.includes(loan.id) === true);

  return both.length === 0
    ? ""
    : `\n${both.map(named).join(", ")}: given in accounts too, kept as a loan only, listed once.`;
}

function create(owner: string, input: SubjectsInput, caller: Caller) {
  const name = input.name?.trim() ?? "";
  const encoded = encodeInput(input);

  if (name === "") {
    return refuse("create needs name: the subject's own name, 1 to 100 characters.", {
      ...encoded,
      name: "Van",
    });
  }

  return Effect.gen(function* () {
    const names = yield* namesOf(owner, input, caller, encoded);

    const made = yield* createSubject(owner, {
      name,
      parentId: names.parentId,
      valueMinor: names.valueMinor,
      valueCurrency: names.valueCurrency,
      loanAccountIds: names.loanAccountIds,
      startsOn: names.startsOn,
      endsOn: names.endsOn,
      accountIds: names.accountIds,
      paybackFrom: input.payback_from,
      paybackAskedOn: input.payback_asked_on,
      paybackSettledOn: input.payback_settled_on,
      merchantIds: names.merchantIds,
      attachPast: names.attachPast,
    });

    return `${yield* savedText(owner, caller, made, input, "Created")}${loansLinkedText(made, names.accountIds)}`;
  }).pipe(Effect.catchTags(savingRefusals(input, encoded, caller)));
}

function edit(owner: string, input: SubjectsInput, caller: Caller) {
  const subject = input.subject?.trim() ?? "";
  const encoded = encodeInput(input);

  if (subject === "") {
    return refuse("edit needs subject: its path or its own name, as list writes it.", LIST_CALL);
  }

  const changes = [
    input.name,
    input.parent,
    input.value,
    input.currency,
    input.loans,
    input.loan,
    input.starts_on,
    input.ends_on,
    input.accounts,
    input.merchants,
    input.archived,
    input.payback_from,
    input.payback_asked_on,
    input.payback_settled_on,
  ];

  if (changes.every((change) => change === undefined)) {
    return refuse(
      "edit needs what changes: name, parent, value, loans, starts_on, ends_on, accounts, merchants, archived, payback_from, payback_asked_on or payback_settled_on.",
      { action: "edit", subject, archived: true },
    );
  }

  return Effect.gen(function* () {
    const found = yield* subjectOf(owner, subject, (path) => ({ ...encoded, subject: path }));
    const names = yield* namesOf(owner, input, caller, encoded);

    const edited = yield* editSubject(owner, found.id, {
      name: input.name,
      parentId: names.parentId,
      valueMinor: names.valueMinor,
      valueCurrency: names.valueCurrency,
      loanAccountIds: names.loanAccountIds,
      startsOn: names.startsOn,
      endsOn: names.endsOn,
      accountIds: names.accountIds,
      paybackFrom: input.payback_from,
      paybackAskedOn: input.payback_asked_on,
      paybackSettledOn: input.payback_settled_on,
      merchantIds: names.merchantIds,
      attachPast: names.attachPast,
      archived: input.archived,
    });

    return `${yield* savedText(owner, caller, edited, input, "Changed")}${loansLinkedText(edited, names.accountIds)}`;
  }).pipe(
    Effect.catchTags({
      ...savingRefusals(input, encoded, caller),
      SubjectRefused: (refused) =>
        refused.reason === "payback_lines" && refused.subjectId !== undefined
          ? paybackLinesRefusal(owner, caller, refused.subjectId)
          : subjectRefusal(refused, input, encoded, caller),
      SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
    }),
  );
}

/** `1 rule`, `3 rules`. */
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

const LISTED = new Intl.ListFormat("en", { type: "conjunction" });

/** A subject's own name, from its path ("House > Garden shed" is Garden shed). */
const ownName = (path: string) => path.split(" > ").at(-1) ?? path;

/** What stands for things counted: "it" for one, "them" for more. */
const them = (count: number) => (count === 1 ? "it" : "them");

/** Its expenses, which a deletion detaches (`done`) or would. */
function expensesGoneText(expenses: number, done: boolean): string {
  if (expenses === 0) {
    return done ? "No expense was attached to it." : "No expense is attached to it.";
  }

  if (done) {
    return `Its ${counted(expenses, "expense")} lost it and keep${expenses === 1 ? "s its" : " their"} category.`;
  }

  return expenses === 1
    ? "Its 1 expense loses it and keeps its category."
    : `Its ${expenses} expenses lose it and keep their category.`;
}

/** The rules of one fate, each as `rules` list writes it. */
function rulesOf(deletion: SubjectDeleted, fate: SubjectRuleFate): ReadonlyArray<string> {
  const { accounts, merchants } = deletion.names;

  return deletion.rules.flatMap((each) =>
    each.fate === fate ? [`- ${ruleText(each.rule, accounts, merchants)}`] : [],
  );
}

/** Each rule a subject's deletion deletes or takes it off, as it was; `done` once deleted. */
function rulesGoneText(deletion: SubjectDeleted, done: boolean): ReadonlyArray<string> {
  const deleted = rulesOf(deletion, "deleted");
  const dropped = rulesOf(deletion, "subject_dropped");
  const attaches = deleted.length === 1 ? "attaches" : "attach";
  const keeps = dropped.length === 1 ? "keeps" : "keep";

  const deletedHead = done
    ? `Deleted ${counted(deleted.length, "rule")} that attached only it:`
    : `Its deletion would delete ${counted(deleted.length, "rule")} that ${attaches} only it:`;

  const takeOff = deleted.length === 0 ? "Its deletion would take" : "and take";

  const droppedHead = done
    ? `Took it off ${counted(dropped.length, "rule")}, which ${keeps} the rest:`
    : `${takeOff} it off ${counted(dropped.length, "rule")}, which ${keeps} the rest:`;

  return [
    ...(deleted.length === 0 ? [] : [deletedHead, ...deleted]),
    ...(dropped.length === 0 ? [] : [droppedHead, ...dropped]),
  ];
}

/** What keeps a subject, in sentences: the subjects within it, the lines paying it back. */
function keptText(kept: Pick<SubjectNotDeletable, "children" | "paybackLines">): string {
  const { children, paybackLines } = kept;

  const within = `${LISTED.format(children.map(ownName))} ${children.length === 1 ? "is" : "are"} within it. Delete or move ${them(children.length)} first.`;

  const paying = `${counted(paybackLines, "line")} pay${paybackLines === 1 ? "s" : ""} it back: show lists ${them(paybackLines)}; detach ${them(paybackLines)} first with attach_payback and remove: true.`;

  const sentences = [
    ...(children.length === 0 ? [] : [within]),
    ...(paybackLines === 0 ? [] : [paying]),
  ];

  return sentences.join(" ");
}

/**
 * What deleting a subject would do, as `show` ends with it (#301): what keeps it first, which
 * refuses it; otherwise the call that deletes it, what goes with it, each rule it changes, and
 * that archiving keeps them.
 */
function deletionText(deletion: SubjectDeletion): string {
  const { path } = deletion;

  if (deletion.children.length > 0 || deletion.paybackLines > 0) {
    return `Deleting it is refused: ${keptText(deletion)}`;
  }

  const rules = rulesGoneText(deletion, false);

  return [
    `Deleting it, for good and only on the user's word, frees its name: ${call({ action: "delete", subject: path })}`,
    expensesGoneText(deletion.expenses, false),
    ...(rules.length === 0 ? ["No rule attaches it."] : rules),
    `Archive it instead to keep its expenses and rules: ${call({ action: "edit", subject: path, archived: true })}`,
  ].join("\n");
}

/** What a deletion took with it: its expenses, its declined proposals, the rules it changed. */
function deletedText(deleted: SubjectDeleted): string {
  const declined =
    deleted.declined === 0
      ? []
      : [`Its ${counted(deleted.declined, "declined proposal")} went with it.`];

  return [
    `Deleted the subject ${deleted.path} for good; its name is free again.`,
    expensesGoneText(deleted.expenses, true),
    ...declined,
    ...rulesGoneText(deleted, true),
    `Read the subjects with: ${call(LIST_CALL)}`,
  ].join("\n");
}

/** Deletes a subject (#301), refused while a subject is within it or lines pay it back. */
function remove(owner: string, input: SubjectsInput) {
  const subject = input.subject?.trim() ?? "";
  const encoded = encodeInput(input);

  if (subject === "") {
    return refuse(
      "delete needs subject: the subject to delete, by its path or its own name, as list writes it.",
      LIST_CALL,
    );
  }

  return Effect.gen(function* () {
    const found = yield* subjectOf(owner, subject, (path) => ({ ...encoded, subject: path }));

    return deletedText(yield* deleteSubject(owner, found.id));
  }).pipe(
    Effect.catchTags({
      SubjectNotDeletable: (kept) => {
        const [child] = kept.children;

        return refuse(
          `${kept.path} cannot be deleted: ${keptText(kept)} Then delete it again; to keep it as it is, archive it instead.`,
          child === undefined
            ? { action: "show", subject: kept.path, period: "all" }
            : { action: "edit", subject: child, parent: null },
        );
      },
      SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
      QueryFailed: Effect.die,
    }),
  );
}

function show(owner: string, input: SubjectsInput, caller: Caller) {
  const subject = input.subject?.trim() ?? "";
  const encoded = encodeInput(input);

  if (subject === "") {
    return refuse("show needs subject: its path or its own name, as list writes it.", LIST_CALL);
  }

  return Effect.gen(function* () {
    const found = yield* subjectOf(owner, subject, (path) => ({ ...encoded, subject: path }));
    const { period } = input;
    const after = input.after?.trim();

    // The next page of its receipts alone: the rest of the page was read with the first.
    if (after !== undefined) {
      const receipts = yield* subjectReceipts(owner, found.id);
      const at = receipts.findIndex((receipt) => receipt.id === after);

      if (at === -1) {
        return yield* refuse(
          "after is a handle only a previous show's next call gives: copy it exactly, or leave it out to read the subject from its start.",
          { action: "show", subject: found.path, period: "all" },
        );
      }

      return receiptsText(receipts, at + 1, found, caller.origin).join("\n");
    }

    const detail = yield* showSubject(
      owner,
      found.id,
      benchmarkCurrency(caller),
      period === undefined ? undefined : period === "all" ? "all" : { year: period },
    );

    const receipts = yield* subjectReceipts(owner, found.id);
    const deletion = yield* subjectDeletion(owner, found.id);
    const page = showText(detail, found.path, receipts, caller.origin);

    return `${page}\n\n${deletionText(deletion)}`;
  }).pipe(
    Effect.catchTags({
      SubjectRefused: (refused) => subjectRefusal(refused, input, encoded, caller),
      SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
      QueryFailed: Effect.die,
    }),
  );
}

/** The expenses of the lines a caller names, by their handles. */
function expensesOfLines(owner: string, handles: ReadonlyArray<string>) {
  return Effect.forEach(handles, (handle) =>
    lineExpensesOf(owner, handle.trim()).pipe(
      Effect.flatMap(({ expenses }) =>
        expenses.length === 0
          ? Effect.fail(
              new ToolRefusal({
                message: `The line "${clip(handle)}" is part of no expense (held for review, of no amount, or a side of a transfer): only an expense has subjects.`,
                example: `lines ${JSON.stringify({ action: "show", line: handle })}`,
              }),
            )
          : Effect.succeed(expenses.map((expense) => expense.id)),
      ),
      Effect.catchTags({
        LineNotFound: () =>
          Effect.fail(
            new ToolRefusal({
              message: `No line of the user's has the handle "${clip(handle)}". Handles come from lines search.`,
              example: `lines ${JSON.stringify({ action: "search", text: "fuelstop" })}`,
            }),
          ),
        QueryFailed: Effect.die,
      }),
    ),
  ).pipe(Effect.map((each) => each.flat()));
}

function attachedText(done: SubjectAttachment, path: string, input: SubjectsInput): string {
  const unchanged = done.entries - done.changed;

  if (input.decline === true) {
    return `Declined ${done.changed} proposal(s) for ${path}${unchanged === 0 ? "" : ` (${unchanged} already were)`}: never proposed for it again, unless the user attaches one by hand.`;
  }

  if (input.remove === true) {
    return `Took ${done.changed} expense(s) off ${path}${unchanged === 0 ? "" : `; ${unchanged} were not on it`}. They no longer count in its cost.`;
  }

  return `Attached ${done.changed} expense(s) to ${path}${unchanged === 0 ? "" : `; ${unchanged} already were`}. Each counts whole in its cost, and once in each subject above it.`;
}

function attach(owner: string, input: SubjectsInput, caller: Caller) {
  const subject = input.subject?.trim() ?? "";
  const encoded = encodeInput(input);
  const expenses = input.expenses ?? [];
  const lines = input.lines ?? [];

  if (subject === "" || expenses.length + lines.length === 0) {
    return refuse(
      "attach needs subject, by path or name, and expenses (the ids show writes after expense:) or lines (handles lines search gives).",
      { action: "attach", subject: subject || "Van", expenses: ["<an id show gave>"] },
    );
  }

  if (input.remove === true && input.decline === true) {
    return refuse(
      "remove takes expenses off a subject; decline turns down its proposals: give one of them.",
      { ...encoded, remove: undefined },
    );
  }

  return Effect.gen(function* () {
    const found = yield* subjectOf(owner, subject, (path) => ({ ...encoded, subject: path }));
    const ofLines = yield* expensesOfLines(owner, lines);
    const ids = [...expenses.map((each) => each.trim()), ...ofLines];

    const done =
      input.decline === true
        ? yield* refuseProposals(owner, found.id, ids)
        : yield* attachSubject(owner, found.id, ids, { remove: input.remove === true });

    return attachedText(done, found.path, input);
  }).pipe(
    Effect.catchTags({
      SubjectRefused: (refused) => subjectRefusal(refused, input, encoded, caller),
      SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
      EntryNotFound: (missing) =>
        refuse(
          `No expense of the user's has the id "${clip(missing.entryId)}". Ids come from show, after expense:; a line's expense is named by its handle, with lines.`,
          { action: "show", subject },
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/** "Paid back" turned off while lines pay the subject back: the call that detaches them. */
function paybackLinesRefusal(owner: string, caller: Caller, subjectId: string) {
  return Effect.gen(function* () {
    const currency = benchmarkCurrency(caller);
    const detail = yield* showSubject(owner, subjectId, currency, "all");
    const path = yield* subjectPathOf(owner, currency, detail);
    const lines = (detail.payback?.lines ?? []).map((line) => line.lineId);
    const first = lines.slice(0, MAX_PAYBACK_LINES);

    const parts =
      lines.length > first.length
        ? ` ${lines.length} lines do: the call below detaches the first ${first.length}, show lists the others.`
        : "";

    return yield* Effect.fail(
      new ToolRefusal({
        message: `Lines pay "${clip(path)}" back: detach them first, then turn "paid back" off with payback_from null.${parts}`,
        example: detachPaybackCall(path, first),
      }),
    );
  }).pipe(
    Effect.catchTags({
      SubjectRefused: Effect.die,
      SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
      QueryFailed: Effect.die,
    }),
  );
}

/** A refusal whose helping call is another tool's. */
const failWith = (message: string, example: string) =>
  Effect.fail(new ToolRefusal({ message, example }));

/** Why lines cannot pay back the subject at `path`, what to do, and the call that helps. */
function paybackRefusal(
  owner: string,
  caller: Caller,
  refused: PaybackRefused,
  path: string,
  encoded: Encoded,
) {
  const handle = refused.lineId ?? "";
  const line = `The line "${clip(handle)}"`;
  const showLineCall = `lines ${JSON.stringify({ action: "show", line: handle })}`;
  const showCall = { action: "show", subject: path, period: "all" } as const;

  switch (refused.reason) {
    case "going_out": {
      return refuse(
        `${line} is money going out: only money coming in pays a subject back. If it is one of its expenses, attach it with attach.`,
        { action: "attach", subject: path, lines: [handle] },
      );
    }

    case "not_counted": {
      return failWith(
        `${line} is held for review as a near duplicate, or discarded: it is not counted, so it pays nothing back. The user decides on it first.`,
        `review ${JSON.stringify({ action: "list" })}`,
      );
    }

    case "zero_amount": {
      return refuse(
        `${line} moves no money: it pays nothing back. Show the subject for its candidates.`,
        showCall,
      );
    }

    case "made_from_balance": {
      return refuse(
        `${line} was made by Gousset from a balance the user noted: it stands for a month's movement, never for what pays a subject back.`,
        showCall,
      );
    }

    case "split": {
      return failWith(
        `${line} is split across several categories: put it back in one first (lines split with one share, as lines show writes it), then attach it.`,
        showLineCall,
      );
    }

    case "linked": {
      return failWith(
        `${line} is part of an expense with other lines (a refund, a payment in parts): unlink it first, then attach it.`,
        `lines ${JSON.stringify({ action: "unlink", line: handle })}`,
      );
    }

    case "transfer": {
      return failWith(
        `${line} is a side of a transfer between two of the user's accounts: unpair it first if it is no transfer, then attach it.`,
        `lines ${JSON.stringify({ action: "unpair", line: handle })}`,
      );
    }

    case "currency": {
      return refuse(
        `${line} is in another currency than the user's own, ${benchmarkCurrency(caller)}: what pays a subject back is counted in it. Show the subject for its candidates.`,
        showCall,
      );
    }

    case "other_subject": {
      return subjectPathOf(owner, benchmarkCurrency(caller), {
        id: refused.subjectId ?? "",
        name: "another subject",
      }).pipe(
        Effect.flatMap((other) =>
          failWith(
            `${line} pays back "${clip(other)}" already: a line pays back one subject. If it pays back "${clip(path)}" instead, detach it from "${clip(other)}" first, then attach it here.`,
            detachPaybackCall(other, [handle]),
          ),
        ),
      );
    }

    case "not_paid_back": {
      return refuse(
        `"${clip(path)}" is not paid back by anyone: turn the option on first, payback_from saying who pays it back.`,
        { action: "edit", subject: path, payback_from: "Example Corp" },
      );
    }

    case "archived": {
      return refuse(
        `"${clip(path)}" is archived: no line is attached to it any more, though one may still be detached (remove: true). Restore it first.`,
        { action: "edit", subject: path, archived: false },
      );
    }

    case "lines": {
      return refuse(`At most ${MAX_PAYBACK_LINES} lines in one call: give them in parts.`, {
        ...encoded,
        lines: (encoded.lines ?? []).slice(0, MAX_PAYBACK_LINES),
      });
    }
  }
}

function paybackAttachedText(
  done: PaybackAttachment,
  path: string,
  input: SubjectsInput,
  payback: SubjectPayback | null,
): string {
  const unchanged = done.lines - done.changed;

  const what =
    input.remove === true
      ? `Detached ${done.changed} line(s) from ${path}: each is an income of its own again, in its kind's fallback category${unchanged === 0 ? "" : `; ${unchanged} did not pay it back`}.`
      : `Attached ${done.changed} line(s) to ${path} as what pays it back${unchanged === 0 ? "" : `; ${unchanged} already did`}. Each is no income now: the subject classifies it.`;

  return payback === null
    ? what
    : `${what}\n${path} now: ${paybackFiguresText(payback)}; ${stateText(payback)}.`;
}

function attachPaybackRun(owner: string, input: SubjectsInput, caller: Caller) {
  const subject = input.subject?.trim() ?? "";
  const encoded = encodeInput(input);
  const lines = (input.lines ?? []).map((each) => each.trim());

  if (subject === "" || lines.length === 0) {
    return refuse(
      "attach_payback needs subject, by path or name, and lines: the handles of lines coming in that pay it back, as show lists its candidates or lines search gives them.",
      { ...PAYBACK_EXAMPLE, subject: subject || PAYBACK_EXAMPLE.subject },
    );
  }

  return Effect.gen(function* () {
    const found = yield* subjectOf(owner, subject, (path) => ({ ...encoded, subject: path }));
    const currency = benchmarkCurrency(caller);

    return yield* attachPayback(owner, found.id, lines, currency, {
      remove: input.remove === true,
    }).pipe(
      Effect.flatMap((done) =>
        listSubjects(owner, currency).pipe(
          Effect.map((list) =>
            paybackAttachedText(
              done,
              found.path,
              input,
              list.subjects.find((each) => each.id === found.id)?.payback ?? null,
            ),
          ),
        ),
      ),
      Effect.catchTags({
        PaybackRefused: (refused) => paybackRefusal(owner, caller, refused, found.path, encoded),
        LineNotFound: (missing) =>
          Effect.fail(
            new ToolRefusal({
              message: `No line of the user's has the handle "${clip(missing.lineId)}", or it is booked after today. Handles come from show's candidates or lines search.`,
              example: call({ action: "show", subject: found.path, period: "all" }),
            }),
          ),
        SubjectNotFound: () => refuse("The subject is gone: list the subjects again.", LIST_CALL),
      }),
    );
  }).pipe(Effect.catchTags({ QueryFailed: Effect.die }));
}

/**
 * The subjects family (docs/mcp.md, "Tools"; #37, #217): read, made, changed and archived,
 * expenses attached, taken off or declined, and the lines that pay one back, with the write scope.
 */
export const subjectsTool = defineTool<
  SubjectsInput,
  Encoded,
  UserData | AccountStore | Merchants | Expenses
>({
  name: "subjects",
  title: "Subjects",
  description: DESCRIPTION,
  // A repeated create is refused (a sibling has the name); a repeated attach changes nothing.
  idempotent: true,
  input: SubjectsInput,
  example: { action: "show", subject: "House > Garden shed", period: "all" },
  access: {
    list: "read",
    show: "read",
    create: "write",
    edit: "write",
    attach: "write",
    attach_payback: "write",
    delete: "write",
  },
  help: {
    actions: {
      list: {
        line: "the tree, each subject by its path with its options and its figure; waiting true, what the user waits to be paid back for (reads).",
        detail: [
          INTRO_HELP,
          COUNTS_HELP,
          OPTIONS_HELP,
          LIST_HELP,
          WAITING_HELP,
          USE_HELP,
          fieldsHelp(["waiting"]),
        ].join("\n\n"),
        example: { action: "list" },
      },
      show: {
        line: "one subject for a period: its costs, loans and accounts, value, owed and owned, children, expenses, receipts, proposals and payback (reads).",
        detail: [
          COUNTS_HELP,
          SHOW_HELP,
          CONFIRM_HELP,
          USE_HELP,
          NAMING_HELP,
          fieldsHelp(["subject", "period", "after"]),
        ].join("\n\n"),
        example: { action: "show", subject: "House > Garden shed", period: "all" },
      },
      create: {
        line: "makes a subject, with its parent, value, loans, dates, accounts, merchants, payback (writes).",
        detail: [
          `${CREATE_HELP}.`,
          MERCHANTS_HELP,
          PAYBACK_HELP,
          NAMING_HELP,
          REFUSED_HELP,
          EXAMPLES_HELP,
          fieldsHelp(CREATE_FIELDS),
        ].join("\n\n"),
        example: CREATE_EXAMPLE,
      },
      edit: {
        line: "changes one subject: only what it is given, null clears, archived archives or restores (writes).",
        detail: [
          EDIT_HELP,
          MERCHANTS_HELP,
          PAYBACK_HELP,
          NAMING_HELP,
          REFUSED_HELP,
          "It takes the fields of create (help about create), each as it is said there, and these:",
          fieldsHelp(["subject", "archived"]),
        ].join("\n\n"),
        example: { action: "edit", subject: "Garden shed", parent: null },
      },
      attach: {
        line: "attaches expenses or lines to a subject, takes them off, or declines its proposals (writes).",
        detail: [
          ATTACH_HELP,
          CONFIRM_HELP,
          NAMING_HELP,
          REFUSED_HELP,
          fieldsHelp(["subject", "expenses", "lines", "remove", "decline"]),
        ].join("\n\n"),
        example: { action: "attach", subject: "Alps 2026", expenses: ["<an id show gave>"] },
      },
      attach_payback: {
        line: "attaches the lines coming in that pay a subject back, or detaches them (writes).",
        detail: [
          ATTACH_PAYBACK_HELP,
          CONFIRM_HELP,
          NAMING_HELP,
          REFUSED_HELP,
          fieldsHelp(["subject", "lines", "remove"]),
        ].join("\n\n"),
        example: PAYBACK_EXAMPLE,
      },
      delete: {
        line: "deletes a subject with none within, for good, only on the user's word (writes).",
        detail: [DELETE_HELP, NAMING_HELP, fieldsHelp(["subject"])].join("\n\n"),
        example: { action: "delete", subject: "Alps 2026" },
      },
    },
    fields: FIELD_HELP,
  },
  run: (input, caller) => {
    const owner = caller.userId;

    switch (input.action) {
      case "list": {
        const currency = benchmarkCurrency(caller);

        return input.waiting === true
          ? paybacksWaiting(owner, currency).pipe(
              Effect.map((waiting) => waitingText(waiting, currency)),
              Effect.catchTags({ QueryFailed: Effect.die }),
            )
          : listSubjects(owner, currency).pipe(
              Effect.map(listText),
              Effect.catchTags({ QueryFailed: Effect.die }),
            );
      }

      case "show": {
        return show(owner, input, caller);
      }

      case "create": {
        return create(owner, input, caller);
      }

      case "edit": {
        return edit(owner, input, caller);
      }

      case "attach": {
        return attach(owner, input, caller);
      }

      case "attach_payback": {
        return attachPaybackRun(owner, input, caller);
      }

      case "delete": {
        return remove(owner, input);
      }
    }
  },
});
