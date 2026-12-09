import {
  MAX_RULES,
  RuleJobs,
  accountNamed,
  createRule,
  deleteRule,
  editRule,
  listRules,
  moveRule,
  showRule,
  startApplyToPast,
  subjectNamed,
} from "@gousset/core";
import type {
  AccountStore,
  CategoryStore,
  Merchants,
  RuleAccount,
  RuleDetail,
  RuleJobOutcome,
  RuleMerchant,
  RuleReach,
  RuleSummary,
  RuleTransferAccount,
} from "@gousset/core";
import {
  CONDITION_FIELDS,
  Condition,
  MAX_CONDITIONS,
  MAX_LABEL_TEXT,
} from "@gousset/core/rule-values";
import type { ConditionField, Conditions, OPERATORS_OF } from "@gousset/core/rule-values";
import type { QueryFailed, UserData } from "@gousset/db/user-data";
import { Duration, Effect, Option, Result, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import { named } from "./accounts";
import { namedCategory, pathText } from "./categories";
import { merchantNamed } from "./merchants";

/** Every operator a condition may take; which field takes which is checked by `Condition`. */
const OPERATORS = [
  "contains",
  "startsWith",
  "endsWith",
  "eq",
  "notContains",
  "neq",
  "between",
  "gte",
  "lte",
  "gt",
  "lt",
] as const;

const Scalar = Schema.Union([Schema.String, Schema.Number]);

/** A condition as a caller writes it: an account or a merchant by its name, not its id. */
const WrittenCondition = Schema.Struct({
  field: Schema.Literals(CONDITION_FIELDS).annotate({
    description: "merchant: eq, and its name as merchants lists it. See help about conditions.",
  }),
  operator: Schema.Literals(OPERATORS),
  value: Schema.Union([Scalar, Schema.Array(Scalar)]),
  institution: Schema.optional(Schema.String),
});

export type WrittenCondition = typeof WrittenCondition.Type;

const RulesInput = Schema.Struct({
  action: Schema.Literals(["list", "show", "create", "edit", "disable", "delete", "apply_to_past"]),
  // The description says what the tool is for; each field's detail is in the help (#550), the
  // fields here say what a call needs.
  rule: Schema.optional(
    Schema.String.annotate({ description: "The rule's id, after Id: in list." }),
  ),
  conditions: Schema.optional(
    Schema.Array(WrittenCondition).check(Schema.isMaxLength(MAX_CONDITIONS)),
  ),
  merchant: Schema.optional(Schema.NullOr(Schema.String)),
  category: Schema.optional(
    Schema.NullOr(Schema.String.annotate({ description: '"Parent > Child"; null clears.' })),
  ),
  kind: Schema.optional(Schema.Literals(["expense", "income"])),
  subject: Schema.optional(
    Schema.NullOr(
      Schema.String.annotate({
        description: "create, edit: its path or name, not archived; null clears.",
      }),
    ),
  ),
  transfer: Schema.optional(
    Schema.NullOr(
      Schema.String.annotate({
        description:
          "create, edit: in place of merchant, category and subject, the account kept by its balance its lines are transfers with, by name; null clears.",
      }),
    ),
  ),
  enabled: Schema.optional(Schema.Boolean),
  place: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_RULES }))),
  from_correction: Schema.optional(Schema.Boolean),
  include_by_hand: Schema.optional(Schema.Boolean),
});

type RulesInput = typeof RulesInput.Type;

type Encoded = typeof RulesInput.Encoded;

const encodeInput = Schema.encodeSync(RulesInput);

const CREATE_EXAMPLE = {
  action: "create",
  conditions: [
    { field: "label", operator: "contains", value: "GREENMARKET" },
    { field: "account", operator: "eq", value: "Current account" },
    { field: "amount", operator: "between", value: [10, 20] },
  ],
  merchant: "Greenmarket",
  category: "Groceries",
} as const satisfies Encoded;

/** The sentences of the description that moved to the help (#550), each word for word. */
const INTRO_HELP =
  "Rules classify lines by themselves: conditions a line must all meet, and a merchant, a category or both to set; tried in order, the first that applies wins.";

const NEW_LINES_HELP =
  "They classify each new line; lines already there change only with `apply_to_past`, which leaves earlier rules' lines, and hand-classified ones unless `include_by_hand: true`.";

const READS_HELP =
  "`list`: in order, each a sentence ending with its id; `show`: one, with its effect on the lines already there.";

const SUBJECT_HELP =
  "A rule may also match the line's merchant (a `merchant` condition) and attach a `subject`, both by name: every rule a line meets attaches its subject.";

const WRITES_HELP = "Writes (write scope):";

const CREATE_HELP =
  '`create` (`conditions`; `merchant`, `category` ("Parent > Child"; `kind` when both kinds have the name) or both, by name; `from_correction: true` after a correction)';

const EDIT_HELP =
  "`edit` one by `rule` (its id): `conditions` (replaced whole), `merchant` or `category` (null clears), `enabled`, `place` (from 1)";

const DISABLE_HELP = "`disable` turns one off";

const APPLY_HELP = "`apply_to_past` waits up to 15 s and answers how many lines changed";

const CONDITION_HELP = `A condition is {"field","operator","value"}: label (contains, startsWith, endsWith, eq, notContains; any case); account (eq, neq; by name as \`accounts\` lists it, with "institution" when two share it); amount (eq, neq, gte, lte, gt, lt, between; no sign, in the account's currency: 12.5 for 12.50); direction (eq: "out", "in"); day of the month (eq, gte, lte, between; 1 to 31); date (eq, gte, lte, between; YYYY-MM-DD). between takes [low, high], both included. At most ${MAX_CONDITIONS}.`;

const REFUSED_HELP = `Refused, saying what to do: no or too many conditions, a malformed value, an unknown or ambiguous name, nothing set, an archived category, an unknown id, ${MAX_RULES} rules.`;

/** What each field's description said before it shrank to what a call needs (#550). */
const MERCHANT_CONDITION_HELP =
  'merchant: the line\'s merchant, eq and its name as merchants lists it: {"field":"merchant","operator":"eq","value":"Fuelstop"}. The others: see the description.';

const SUBJECT_FIELD_HELP = `create, edit: the subject it attaches, by its path or its own name, not archived; null clears. Example: ${JSON.stringify({ action: "create", conditions: [{ field: "merchant", operator: "eq", value: "Fuelstop" }], subject: "House > Garden shed" })}`;

const TRANSFER_FIELD_HELP = `create, edit: in place of merchant, category and subject, the account kept by its balance (a PEA) its lines are transfers with: Gousset makes its side, as lines pair does. By name as accounts lists it; null clears. Example: ${JSON.stringify({ action: "create", conditions: [{ field: "label", operator: "contains", value: "TRANSFER TO NORTHBROKER" }], transfer: "PEA (NorthBroker)" })}`;

const DESCRIPTION = `Rules classify lines by themselves: conditions a line must all meet, and what to set (a merchant, a category, a subject or a transfer), tried in order, the first that applies wins. They classify each new line; lines already there change only with \`apply_to_past\`.

Use it so lines like one are classified alike from now on: \`lines\` \`classify\` proposes the exact create call.

\`list\` gives the rules in order, each ending with its id; \`show\` one, with its effect on the lines already there. Writes need the write scope: \`create\` (\`conditions\`, and \`merchant\`, \`category\`, \`subject\` or \`transfer\`, by name), \`edit\` one by its id \`rule\` (\`conditions\` replaced whole), \`disable\`, \`delete\`, \`apply_to_past\` (how many lines changed).

A condition is {"field","operator","value"} on label, merchant, account, amount, direction, day or date, at most ${MAX_CONDITIONS}; each field's operators and values: {"action":"help","about":"conditions"}. Refused, saying what to do: no or too many conditions, a malformed value, an unknown or ambiguous name, nothing set, an unknown id, ${MAX_RULES} rules. Detail and fields: {"action":"help","about":"create"}.

Example: ${JSON.stringify(CREATE_EXAMPLE)}`;

const call = (input: Encoded) => `rules ${JSON.stringify(input)}`;

const refuse = (message: string, example: Encoded) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

const LIST_CALL = { action: "list" } as const satisfies Encoded;

const lines = (count: number) => (count === 1 ? "1 line" : `${count} lines`);

/** An id as the caller gave it, cut so that one long argument never fills an error. */
const clip = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);

const LABEL_WORDS = {
  contains: "contains",
  startsWith: "starts with",
  endsWith: "ends with",
  eq: "is",
  notContains: "does not contain",
} as const satisfies { readonly [Operator in (typeof OPERATORS_OF.label)[number]]: string };

const COMPARED = {
  eq: "is",
  neq: "is not",
  gte: "is at least",
  lte: "is at most",
  gt: "is over",
  lt: "is under",
} as const;

const ON_DAY = { eq: "is", gte: "is on or after", lte: "is on or before" } as const;

/** One condition in words, its account and its merchant by name. */
function conditionText(
  each: Condition,
  accounts: ReadonlyArray<RuleAccount>,
  merchants: ReadonlyArray<RuleMerchant>,
): string {
  switch (each.field) {
    case "label": {
      return `label ${LABEL_WORDS[each.operator]} "${each.value}"`;
    }

    case "merchant": {
      const found = merchants.find((named) => named.id === each.value);

      return `merchant is ${found === undefined ? "a merchant deleted since" : found.name}`;
    }

    case "account": {
      const found = accounts.find((account) => account.id === each.value);
      const name = found === undefined ? "an account deleted since" : named(found);

      return `account ${each.operator === "eq" ? "is" : "is not"} ${name}`;
    }

    case "amount": {
      return each.operator === "between"
        ? `amount is between ${each.value[0]} and ${each.value[1]}`
        : `amount ${COMPARED[each.operator]} ${each.value}`;
    }

    case "direction": {
      return each.value === "out" ? "money leaves the account" : "money comes in";
    }

    case "day": {
      return each.operator === "between"
        ? `day of the month is between ${each.value[0]} and ${each.value[1]}`
        : `day of the month ${COMPARED[each.operator]} ${each.value}`;
    }

    case "date": {
      return each.operator === "between"
        ? `date is between ${each.value[0]} and ${each.value[1]}`
        : `date ${ON_DAY[each.operator]} ${each.value}`;
    }
  }
}

/** Why a rule's transfer account makes none now, in words. */
const STOPPED = {
  kept_by_lines:
    "kept by its lines now: it makes no transfer until it is kept by its balance again",
  closed: "closed now: it makes no transfer until it is reopened",
  deleted:
    "as its account was deleted: it makes none until edit gives it one kept by its balance as transfer",
} as const satisfies { readonly [Why in NonNullable<RuleTransferAccount["stopped"]>]: string };

/** What a rule sets and attaches, in words. */
function effectText(rule: RuleSummary): string {
  const { category, subject, transfer } = rule;

  if (transfer !== null) {
    const to = transfer.account === null ? "no account" : named(transfer.account);
    const stopped = transfer.stopped === null ? "" : `, ${STOPPED[transfer.stopped]}`;

    return `transfer with ${to}${stopped}`;
  }

  const set = [
    ...(rule.merchant === null ? [] : [`merchant ${rule.merchant.name}`]),
    ...(category === null
      ? []
      : [
          `category ${pathText(category)}${category.archived ? " (archived: it classifies nothing new)" : ""}`,
        ]),
    ...(subject === null
      ? []
      : [
          `attach subject ${subject.path}${subject.archived ? " (archived: it gets nothing new)" : ""}`,
        ]),
  ];

  return set.length === 0 ? "nothing: its merchant, category and subject are gone" : set.join(", ");
}

/**
 * One rule as a sentence: "1. If label contains "GREENMARKET", then merchant Greenmarket, category
 * Groceries. On. Classified 12 lines. Id: …"; one that attaches a subject "Changed" its lines.
 */
export function ruleText(
  rule: RuleSummary,
  accounts: ReadonlyArray<RuleAccount>,
  merchants: ReadonlyArray<RuleMerchant> = [],
): string {
  const conditions = rule.conditions.children.map((each) =>
    conditionText(each, accounts, merchants),
  );

  const used = `${rule.subject === null ? "Classified" : "Changed"} ${lines(rule.appliedCount)}`;

  return `${rule.place}. If ${conditions.join(" and ")}, then ${effectText(rule)}. ${rule.enabled ? "On" : "Off"}. ${used}. Id: ${rule.id}`;
}

/** What a rule would do to the lines already there. */
export function reachText(reach: RuleReach): string {
  return `It applies to ${lines(reach.lines)} already there; ${reach.toChange} would change; ${reach.byHand} were classified otherwise by hand, which apply_to_past leaves alone unless include_by_hand is true. Lines an earlier rule applies to are not counted: they stay that rule's.`;
}

const applyCall = (rule: string) => call({ action: "apply_to_past", rule });

/** A rule with what it would do, and the call that applies it to the lines already there. */
function detailText(detail: RuleDetail): string {
  return [
    ruleText(detail, detail.accounts, detail.merchants),
    reachText(detail.reach),
    `To apply it to the lines already there: ${applyCall(detail.id)}`,
  ].join("\n");
}

function listText(
  rules: ReadonlyArray<RuleSummary>,
  accounts: ReadonlyArray<RuleAccount>,
  merchants: ReadonlyArray<RuleMerchant>,
) {
  if (rules.length === 0) {
    return `The user has no rule yet. A rule classifies lines by itself; make one with: ${call(CREATE_EXAMPLE)}`;
  }

  return [
    `${rules.length} rule(s), in the order they are tried: the first whose conditions a line meets, and which applies to it, classifies it; every rule a line meets attaches its subject. Each ends with its id, which show, edit, disable, delete and apply_to_past take.`,
    rules.map((rule) => ruleText(rule, accounts, merchants)).join("\n"),
  ].join("\n\n");
}

/** What each field takes, and a condition of it that is valid. */
const FIELD_HELP = {
  label: {
    text: `label takes contains, startsWith, endsWith, eq or notContains, and a text of 1 to ${MAX_LABEL_TEXT} characters, any case.`,
    example: { field: "label", operator: "contains", value: "GREENMARKET" },
  },
  merchant: {
    text: "merchant takes eq and the merchant's name as merchants lists it (any case): the line's merchant, the one set on it or the one its label names, never a payment intermediary.",
    example: { field: "merchant", operator: "eq", value: "Fuelstop" },
  },
  account: {
    text: "account takes eq or neq, and the account's name as accounts lists it (any case), with institution when two accounts share the name.",
    example: { field: "account", operator: "eq", value: "Current account" },
  },
  amount: {
    text: "amount takes eq, neq, gte, lte, gt or lt and a number from 0, or between and [low, high] going upwards: the line's amount without its sign, in its account's currency (12.5 for 12.50).",
    example: { field: "amount", operator: "between", value: [10, 20] },
  },
  direction: {
    text: 'direction takes eq and "out" (money leaves the account) or "in" (money comes in).',
    example: { field: "direction", operator: "eq", value: "out" },
  },
  day: {
    text: "day, the day of the month the line was booked, takes eq, gte or lte and a whole number from 1 to 31, or between and [first, last] going upwards.",
    example: { field: "day", operator: "between", value: [1, 5] },
  },
  date: {
    text: "date, the day the line was booked, takes eq, gte or lte and a day that exists, YYYY-MM-DD, or between and [from, to] going upwards.",
    example: { field: "date", operator: "gte", value: "2026-01-01" },
  },
} as const satisfies {
  readonly [Field in ConditionField]: {
    readonly text: string;
    readonly example: WrittenCondition;
  };
};

/** The call a refusal of conditions gives: the same create or edit, with one valid condition. */
type Retry = (conditions: ReadonlyArray<WrittenCondition>) => Encoded;

/** Condition `index` cannot be read: what its field takes. */
function conditionRefusal(
  written: ReadonlyArray<WrittenCondition>,
  index: number,
  retry: Retry,
): Effect.Effect<never, ToolRefusal> {
  const each = written[index];

  if (each === undefined) {
    return refuse(
      "The rule's conditions cannot be read: give conditions again, in full.",
      retry([FIELD_HELP.label.example]),
    );
  }

  const help = FIELD_HELP[each.field];

  return refuse(
    `Condition ${index + 1} (${each.field} ${each.operator}) cannot be read: ${help.text}`,
    retry([help.example]),
  );
}

const decodeCondition = Schema.decodeUnknownOption(Condition);

/**
 * The conditions as qnot's group, each account and merchant named by its id (`ids`, by index), or
 * the index of the first condition that cannot be read.
 */
export function groupOf(
  written: ReadonlyArray<WrittenCondition>,
  ids: ReadonlyArray<string | undefined>,
): Result.Result<Conditions, number> {
  const children: Array<Condition> = [];

  for (const [index, each] of written.entries()) {
    const byName = each.field === "account" || each.field === "merchant";

    const decoded = decodeCondition({
      kind: "rule",
      field: each.field,
      operator: each.operator,
      value: byName ? (ids[index] ?? each.value) : each.value,
    });

    if (Option.isNone(decoded)) {
      return Result.fail(index);
    }

    children.push(decoded.value);
  }

  return Result.succeed({ kind: "group", combinator: "and", children });
}

const isText = Schema.is(Schema.String);

/** The id of each account and merchant a condition names, by index; undefined for the others. */
function idsOf(owner: string, written: ReadonlyArray<WrittenCondition>) {
  return Effect.forEach(
    written,
    (
      each,
      index,
    ): Effect.Effect<string | undefined, ToolRefusal | QueryFailed, AccountStore | Merchants> => {
      const { value } = each;

      if (each.field === "merchant" && isText(value)) {
        return merchantNamed(owner, value.trim()).pipe(
          Effect.map((found): string | undefined => found.id),
        );
      }

      if (each.field !== "account" || !isText(value)) {
        return Effect.succeed(undefined);
      }

      const institution = each.institution?.trim();

      return accountNamed(owner, value.trim(), institution).pipe(
        Effect.map((found): string | undefined => found.id),
        Effect.catchTags({
          AccountNameUnknown: (unknown) =>
            Effect.fail(
              new ToolRefusal({
                message:
                  unknown.accounts.length === 0
                    ? "The user has no account in Gousset yet: a condition on the account names none."
                    : `Condition ${index + 1}: no account of the user's is named "${clip(unknown.name)}"${institution === undefined ? "" : ` at "${clip(institution)}"`}. Their accounts: ${unknown.accounts.map(named).join(", ")}. Name one as written here (any case), the bank in brackets as institution.`,
                example: `accounts ${JSON.stringify({ action: "list" })}`,
              }),
            ),
          AccountNameAmbiguous: (ambiguous) =>
            Effect.fail(
              new ToolRefusal({
                message: `Condition ${index + 1}: several accounts of the user's are named "${clip(ambiguous.name)}": ${ambiguous.matches.map(named).join(", ")}. Add institution, the bank written in brackets, to the condition.`,
                example: `accounts ${JSON.stringify({ action: "list" })}`,
              }),
            ),
        }),
      );
    },
  );
}

/** The written conditions as qnot's group, or the refusal to give. */
function conditionsOf(owner: string, written: ReadonlyArray<WrittenCondition>, retry: Retry) {
  return Effect.gen(function* () {
    const ids = yield* idsOf(owner, written);
    const group = groupOf(written, ids);

    return Result.isSuccess(group)
      ? group.success
      : yield* conditionRefusal(written, group.failure, retry);
  });
}

/** The subject named `name` (its path, or its name alone), or the refusal to give. */
function subjectOf(owner: string, name: string, encoded: Encoded) {
  return subjectNamed(owner, name.trim()).pipe(
    Effect.catchTags({
      SubjectNameUnknown: (unknown) => {
        const [first] = unknown.close;

        return first === undefined
          ? Effect.fail(
              new ToolRefusal({
                message: `No subject of the user's is named "${clip(unknown.name)}". The user makes subjects in Gousset; name one as "Parent > Child" or by its own name, or leave subject out.`,
                example: call({ ...encoded, subject: undefined }),
              }),
            )
          : refuse(
              `No subject of the user's is named "${clip(unknown.name)}". Close: ${unknown.close.join(", ")}. Call again with one of them, as it is written.`,
              { ...encoded, subject: first },
            );
      },
      SubjectNameAmbiguous: (ambiguous) =>
        refuse(
          `Several subjects are named "${clip(ambiguous.name)}": ${ambiguous.matches.join(", ")}. Name one by its path, as written here.`,
          { ...encoded, subject: ambiguous.matches[0] ?? ambiguous.name },
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * The account named `name` for a rule's transfer: as accounts lists it, "PEA (NorthBroker)" too,
 * its institution in brackets; or the refusal to give.
 */
function transferAccountOf(owner: string, name: string, encoded: Encoded) {
  const written = name.trim();
  const bracketed = /^(.+?) \(([^()]+)\)$/.exec(written);

  const found = accountNamed(owner, written).pipe(
    Effect.catchTag("AccountNameUnknown", (unknown) =>
      bracketed === null
        ? Effect.fail(unknown)
        : accountNamed(owner, bracketed[1] ?? "", bracketed[2]),
    ),
  );

  return found.pipe(
    Effect.catchTags({
      AccountNameUnknown: (unknown) =>
        Effect.fail(
          new ToolRefusal({
            message:
              unknown.accounts.length === 0
                ? "The user has no account in Gousset yet: a transfer names one of theirs."
                : `No account of the user's is named "${clip(written)}". Their accounts: ${unknown.accounts.map(named).join(", ")}. Name one as written here (any case).`,
            example: `accounts ${JSON.stringify({ action: "list" })}`,
          }),
        ),
      AccountNameAmbiguous: (ambiguous) =>
        refuse(
          `Several accounts of the user's are named "${clip(ambiguous.name)}": ${ambiguous.matches.map(named).join(", ")}. Name one with its institution in brackets, as written here.`,
          {
            ...encoded,
            transfer: named(ambiguous.matches[0] ?? { name: written, institution: null }),
          },
        ),
    }),
  );
}

/** Where a rule's merchant, category, subject and transfer come from: the caller's names. */
function effectOf(owner: string, input: RulesInput, encoded: Encoded) {
  return Effect.gen(function* () {
    const { merchant, category, subject, transfer } = input;

    const merchantId =
      merchant === undefined || merchant === null
        ? merchant
        : (yield* merchantNamed(owner, merchant.trim())).id;

    const categoryId =
      category === undefined || category === null
        ? category
        : (yield* namedCategory(owner, category, input.kind, (name, kind) =>
            call({ ...encoded, category: name, kind }),
          )).id;

    const subjectId =
      subject === undefined || subject === null
        ? subject
        : (yield* subjectOf(owner, subject, encoded)).id;

    const transferAccountId =
      transfer === undefined || transfer === null
        ? transfer
        : (yield* transferAccountOf(owner, transfer, encoded)).id;

    return { merchantId, categoryId, subjectId, transferAccountId };
  });
}

const NOT_FOUND = (rule: string) =>
  refuse(
    `No rule of the user's has the id "${clip(rule)}". list gives each rule's id, after Id:.`,
    LIST_CALL,
  );

/** The refusals of a rule's conditions and effect, as core gives them, saying what to do. */
function refusalsOf(input: RulesInput, encoded: Encoded, retry: Retry) {
  const written = input.conditions ?? [];

  return {
    RuleConditionsRefused: (refused: {
      readonly reason: "empty" | "too_many" | "invalid" | "unknown_account" | "unknown_merchant";
      readonly index: number | null;
    }) => {
      switch (refused.reason) {
        case "empty": {
          return refuse(
            "A rule needs at least one condition: give conditions, every one a line must meet.",
            retry([FIELD_HELP.label.example]),
          );
        }

        case "too_many": {
          return refuse(
            `A rule has at most ${MAX_CONDITIONS} conditions: keep those that tell its lines apart.`,
            retry(written.slice(0, MAX_CONDITIONS)),
          );
        }

        case "invalid": {
          return conditionRefusal(written, refused.index ?? -1, retry);
        }

        case "unknown_account": {
          return Effect.fail(
            new ToolRefusal({
              message: `Condition ${(refused.index ?? 0) + 1} names an account the user no longer has: name one of their accounts as accounts lists it.`,
              example: `accounts ${JSON.stringify({ action: "list" })}`,
            }),
          );
        }

        case "unknown_merchant": {
          return Effect.fail(
            new ToolRefusal({
              message: `Condition ${(refused.index ?? 0) + 1} names a merchant the user no longer has: name one as merchants lists it.`,
              example: `merchants ${JSON.stringify({ action: "list" })}`,
            }),
          );
        }
      }
    },
    RuleEffectRefused: (refused: {
      readonly reason:
        | "nothing_set"
        | "category_archived"
        | "merchant_intermediary"
        | "subject_archived"
        | "transfer_with_other"
        | "transfer_kept_by_lines"
        | "transfer_closed"
        | "transfer_account_missing";
    }) => {
      switch (refused.reason) {
        case "nothing_set": {
          return refuse(
            "A rule sets a merchant, a category or a subject: give one of them (by name), and never clear them all; or, in their place, a transfer.",
            { ...encoded, merchant: undefined, category: "Groceries" },
          );
        }

        case "transfer_with_other": {
          return refuse(
            "A transfer has no expense: a rule with transfer sets no merchant, category nor subject. Leave them out.",
            { ...encoded, merchant: undefined, category: undefined, subject: undefined },
          );
        }

        case "transfer_kept_by_lines": {
          return refuse(
            `"${clip(input.transfer ?? "")}" is kept by its lines: its own statement has its side of a transfer, which the import pairs. Name an account kept by its balance, or classify the lines instead.`,
            { ...encoded, transfer: "PEA" },
          );
        }

        case "transfer_closed": {
          return Effect.fail(
            new ToolRefusal({
              message: `"${clip(input.transfer ?? "")}" is closed: no transfer goes to it now. Reopen it, or name an account in use.`,
              example: `accounts ${JSON.stringify({ action: "reopen", name: input.transfer ?? "" })}`,
            }),
          );
        }

        case "transfer_account_missing": {
          return refuse(
            "This rule makes transfers, and its account was deleted: it stays off until it is given another. Name an account kept by its balance as transfer, or give a category instead.",
            { action: "edit", rule: input.rule ?? "", transfer: "PEA" },
          );
        }

        case "subject_archived": {
          return refuse(
            `"${clip(input.subject ?? "")}" is archived: it gets no new expense. Choose a subject in use, or restore it in Gousset.`,
            { ...encoded, subject: "Van" },
          );
        }

        case "category_archived": {
          return Effect.fail(
            new ToolRefusal({
              message: `"${clip(input.category ?? "")}" is archived: it classifies nothing new. Restore it, or choose a category in use.`,
              example: `categories ${JSON.stringify({ action: "archive", category: input.category ?? "", restore: true })}`,
            }),
          );
        }

        case "merchant_intermediary": {
          return refuse(
            `"${clip(input.merchant ?? "")}" is a payment intermediary, never who was paid: name the shop or person paid through it, as the label says after its name.`,
            { ...encoded, merchant: "Pixelplay" },
          );
        }
      }
    },
    MerchantNotFound: () =>
      Effect.fail(
        new ToolRefusal({
          message:
            "The merchant is gone: it was just merged away. Find the name it goes by now, then call again with it.",
          example: `merchants ${JSON.stringify({ action: "list" })}`,
        }),
      ),
    CategoryNotFound: () =>
      Effect.fail(
        new ToolRefusal({
          message:
            "The category is gone: it was just merged away or deleted. Find the name it goes by now, then call again with it.",
          example: `categories ${JSON.stringify({ action: "list" })}`,
        }),
      ),
    SubjectNotFound: () =>
      refuse("The subject is gone. Call again with a subject the user has, or without one.", {
        ...encoded,
        subject: undefined,
      }),
    AccountNotFound: () =>
      Effect.fail(
        new ToolRefusal({
          message:
            "The transfer's account is gone: it was just deleted. List the accounts again, then call again with one of them.",
          example: `accounts ${JSON.stringify({ action: "list" })}`,
        }),
      ),
  };
}

function create(owner: string, input: RulesInput) {
  const written = input.conditions;
  const encoded = encodeInput(input);

  if (written === undefined) {
    return refuse(
      "create needs conditions, every one a line must meet, and merchant, category or subject (one or more), or transfer, by name.",
      CREATE_EXAMPLE,
    );
  }

  const retry: Retry = (conditions) => ({ ...encoded, conditions });
  const refusals = refusalsOf(input, encoded, retry);

  return Effect.gen(function* () {
    const conditions = yield* conditionsOf(owner, written, retry);
    const effect = yield* effectOf(owner, input, encoded);

    const made = yield* createRule(owner, {
      conditions,
      merchantId: effect.merchantId ?? null,
      categoryId: effect.categoryId ?? null,
      subjectId: effect.subjectId ?? null,
      transferAccountId: effect.transferAccountId ?? null,
      createdFrom: input.from_correction === true ? "correction" : "user",
    });

    return `Created this rule, tried after the user's other rules; it classifies the lines imported from now on:\n${detailText(made)}`;
  }).pipe(
    Effect.catchTags({
      ...refusals,
      TooManyRules: (many) =>
        refuse(
          `The user has ${many.limit} rules, the most there may be: edit one of them instead, or delete one on Gousset's Rules page.`,
          LIST_CALL,
        ),
      QueryFailed: Effect.die,
    }),
  );
}

function edit(owner: string, input: RulesInput) {
  const rule = input.rule?.trim() ?? "";
  const encoded = encodeInput(input);

  if (rule === "") {
    return refuse("edit needs rule: the rule's id, as list writes it after Id:.", LIST_CALL);
  }

  const changes =
    input.conditions !== undefined ||
    input.merchant !== undefined ||
    input.category !== undefined ||
    input.subject !== undefined ||
    input.transfer !== undefined ||
    input.enabled !== undefined;

  if (!changes && input.place === undefined) {
    return refuse(
      "edit needs what changes: conditions (replaced whole), merchant, category, subject or transfer (null clears), enabled, or place.",
      { action: "edit", rule, place: 1 },
    );
  }

  const retry: Retry = (conditions) => ({ ...encoded, conditions });
  const refusals = refusalsOf(input, encoded, retry);
  const written = input.conditions;

  return Effect.gen(function* () {
    if (changes) {
      const conditions =
        written === undefined ? undefined : yield* conditionsOf(owner, written, retry);

      const effect = yield* effectOf(owner, input, encoded);

      yield* editRule(owner, rule, {
        conditions,
        merchantId: effect.merchantId,
        categoryId: effect.categoryId,
        subjectId: effect.subjectId,
        transferAccountId: effect.transferAccountId,
        enabled: input.enabled,
      });
    }

    if (input.place !== undefined) {
      yield* moveRule(owner, rule, input.place);
    }

    const detail = yield* showRule(owner, rule);

    return `Changed this rule; the lines it classified before stay as they are:\n${detailText(detail)}`;
  }).pipe(
    Effect.catchTags({
      ...refusals,
      RuleNotFound: () => NOT_FOUND(rule),
      QueryFailed: Effect.die,
    }),
  );
}

function disable(owner: string, input: RulesInput) {
  const rule = input.rule?.trim() ?? "";

  if (rule === "") {
    return refuse("disable needs rule: the rule's id, as list writes it after Id:.", LIST_CALL);
  }

  const encoded = encodeInput(input);

  return editRule(owner, rule, { enabled: false }).pipe(
    Effect.map(
      (detail) =>
        `Turned off: ${ruleText(detail, detail.accounts, detail.merchants)}\nIt classifies no new line until it is turned on again (${call({ action: "edit", rule: detail.id, enabled: true })}); the lines it classified keep their category.`,
    ),
    Effect.catchTags({
      ...refusalsOf(input, encoded, (conditions) => ({ action: "edit", rule, conditions })),
      RuleNotFound: () => NOT_FOUND(rule),
      QueryFailed: Effect.die,
    }),
  );
}

/** Deletes a rule; the lines it classified keep their category and merchant. */
function remove(owner: string, input: RulesInput) {
  const rule = input.rule?.trim() ?? "";

  if (rule === "") {
    return refuse("delete needs rule: the rule's id, as list writes it after Id:.", LIST_CALL);
  }

  return Effect.gen(function* () {
    const detail = yield* showRule(owner, rule);

    yield* deleteRule(owner, detail.id);

    return `Deleted: ${ruleText(detail, detail.accounts, detail.merchants)}\nThe lines it classified keep their category, merchant and subjects. To only stop it, turn a rule off instead: ${call({ action: "disable", rule: "…" })}`;
  }).pipe(Effect.catchTags({ RuleNotFound: () => NOT_FOUND(rule), QueryFailed: Effect.die }));
}

/** How often, and how many times, apply_to_past reads its job again: 15 seconds at most. */
const POLL = Duration.millis(500);
const SETTLE_POLLS = 30;

/** Reads the job again until it is over, for 15 seconds at most. */
function settle(owner: string, jobId: string) {
  return Effect.gen(function* () {
    const jobs = yield* RuleJobs;
    let outcome: RuleJobOutcome = yield* jobs.outcome(owner, jobId);

    for (let poll = 0; poll < SETTLE_POLLS && outcome.state === "running"; poll += 1) {
      yield* Effect.sleep(POLL);
      outcome = yield* jobs.outcome(owner, jobId);
    }

    return outcome;
  });
}

/** What applying a rule to the past did, by hand-classified lines too. */
function appliedText(
  detail: RuleDetail,
  changed: number,
  includeByHand: boolean,
  byHand: number,
): string {
  const account = detail.transfer?.account ?? null;

  const now =
    account !== null
      ? `a transfer with ${named(account)}`
      : detail.subject === null
        ? "classified by the rule"
        : "classified by it or attached to its subject";

  const done = `Applied rule ${detail.place} to the lines already there: ${lines(changed)} changed, each now ${now}.`;

  if (byHand === 0) {
    return done;
  }

  return includeByHand
    ? `${done} Among them, ${lines(byHand)} the user had classified otherwise by hand.`
    : `${done} ${lines(byHand)} the user classified otherwise by hand ${byHand === 1 ? "was" : "were"} left alone; to change them too: ${call({ action: "apply_to_past", rule: detail.id, include_by_hand: true })}`;
}

function applyToPast(owner: string, input: RulesInput) {
  const rule = input.rule?.trim() ?? "";
  const includeByHand = input.include_by_hand === true;

  if (rule === "") {
    return refuse(
      "apply_to_past needs rule: the rule's id, as list writes it after Id:.",
      LIST_CALL,
    );
  }

  return Effect.gen(function* () {
    const before = yield* showRule(owner, rule);
    const jobId = yield* startApplyToPast(owner, before.id, includeByHand);
    const outcome = yield* settle(owner, jobId);

    switch (outcome.state) {
      case "done": {
        return appliedText(before, outcome.changed, includeByHand, before.reach.byHand);
      }

      case "running": {
        return `Rule ${before.place} is still being applied to the lines already there after 15 seconds: it goes on in Gousset's background jobs. In a moment, show it: what would still change goes down to 0 once it is done. ${call({ action: "show", rule: before.id })}`;
      }

      case "failed": {
        return yield* refuse(
          "Applying the rule to the lines already there failed in Gousset's background job: no line changed. Try again; if it keeps failing, tell the administrator of this Gousset installation.",
          { action: "apply_to_past", rule: before.id, include_by_hand: input.include_by_hand },
        );
      }
    }
  }).pipe(
    Effect.catchTags({
      RuleNotFound: () => NOT_FOUND(rule),
      RuleJobUnavailable: () =>
        refuse(
          "Gousset's background jobs did not answer: no line changed. Try again in a moment.",
          { action: "apply_to_past", rule, include_by_hand: input.include_by_hand },
        ),
      QueryFailed: Effect.die,
    }),
  );
}

/**
 * The one sentence `lines` `classify` and `merchants` `assign` end with: the exact call that makes a
 * rule of the correction, setting its category or its merchant. Its condition is `words`
 * (`ruleWords`: the cleaned merchant name, the intermediary through who was paid, or the label);
 * none for a line of no label, or an intermediary's line that names no one after it (null).
 */
export function proposedRule(
  words: string | null,
  sets: { readonly category: string } | { readonly merchant: string },
): string | undefined {
  const text = (words ?? "").slice(0, MAX_LABEL_TEXT);

  if (text === "") {
    return undefined;
  }

  const lead =
    "category" in sets
      ? "To classify lines like it this way from now on"
      : `To give lines like it ${sets.merchant} as merchant from now on`;

  return `${lead}, propose this rule to the user: ${call({
    action: "create",
    conditions: [{ field: "label", operator: "contains", value: text }],
    ...sets,
    from_correction: true,
  })}`;
}

/**
 * The rules family (docs/mcp.md, "Tools"; #25): read, made, changed, turned off and applied to
 * the lines already there, with the write scope.
 */
export const rulesTool = defineTool<
  RulesInput,
  Encoded,
  UserData | RuleJobs | AccountStore | Merchants | CategoryStore
>({
  name: "rules",
  title: "Rules",
  description: DESCRIPTION,
  // A repeated create makes a second rule.
  idempotent: false,
  input: RulesInput,
  example: CREATE_EXAMPLE,
  access: {
    list: "read",
    show: "read",
    create: "write",
    edit: "write",
    disable: "write",
    delete: "write",
    apply_to_past: "write",
  },
  help: {
    actions: {
      list: {
        line: "the rules in order, each a sentence ending with its id (reads).",
        detail: [INTRO_HELP, NEW_LINES_HELP, READS_HELP, SUBJECT_HELP].join("\n\n"),
        example: LIST_CALL,
      },
      show: {
        line: "one rule, with its effect on the lines already there (reads).",
        detail: [READS_HELP, SUBJECT_HELP].join("\n\n"),
        example: { action: "show", rule: "<an id list gave>" },
      },
      create: {
        line: "a rule: conditions, and a merchant, a category, a subject or a transfer to set (writes).",
        detail: [
          `${WRITES_HELP} ${CREATE_HELP}.`,
          SUBJECT_HELP,
          CONDITION_HELP,
          REFUSED_HELP,
          `conditions: ${MERCHANT_CONDITION_HELP}`,
          `subject: ${SUBJECT_FIELD_HELP}`,
          `transfer: ${TRANSFER_FIELD_HELP}`,
        ].join("\n\n"),
        example: CREATE_EXAMPLE,
      },
      edit: {
        line: "changes one rule by its id: conditions, what it sets, enabled, place (writes).",
        detail: [
          `${WRITES_HELP} ${EDIT_HELP}.`,
          SUBJECT_HELP,
          CONDITION_HELP,
          REFUSED_HELP,
          `conditions: ${MERCHANT_CONDITION_HELP}`,
          `subject: ${SUBJECT_FIELD_HELP}`,
          `transfer: ${TRANSFER_FIELD_HELP}`,
        ].join("\n\n"),
        example: { action: "edit", rule: "<an id list gave>", place: 1 },
      },
      disable: {
        line: "turns one rule off (writes).",
        detail: `${WRITES_HELP} ${DISABLE_HELP}.`,
        example: { action: "disable", rule: "<an id list gave>" },
      },
      delete: {
        line: "deletes one rule (writes).",
        example: { action: "delete", rule: "<an id list gave>" },
      },
      apply_to_past: {
        line: "applies a rule to the lines already there, and answers how many changed (writes).",
        detail: [`${WRITES_HELP} ${APPLY_HELP}.`, NEW_LINES_HELP].join("\n\n"),
        example: { action: "apply_to_past", rule: "<an id list gave>" },
      },
    },
    fields: {
      conditions: [CONDITION_HELP, MERCHANT_CONDITION_HELP].join("\n\n"),
      subject: SUBJECT_FIELD_HELP,
      transfer: TRANSFER_FIELD_HELP,
    },
  },
  run: (input, caller) => {
    const owner = caller.userId;

    switch (input.action) {
      case "list": {
        return listRules(owner).pipe(
          Effect.map((list) => listText(list.rules, list.accounts, list.merchants)),
          Effect.catchTags({ QueryFailed: Effect.die }),
        );
      }

      case "show": {
        const rule = input.rule?.trim() ?? "";

        if (rule === "") {
          return refuse("show needs rule: the rule's id, as list writes it after Id:.", LIST_CALL);
        }

        return showRule(owner, rule).pipe(
          Effect.map(detailText),
          Effect.catchTags({ RuleNotFound: () => NOT_FOUND(rule), QueryFailed: Effect.die }),
        );
      }

      case "create": {
        return create(owner, input);
      }

      case "edit": {
        return edit(owner, input);
      }

      case "disable": {
        return disable(owner, input);
      }

      case "delete": {
        return remove(owner, input);
      }

      case "apply_to_past": {
        return applyToPast(owner, input);
      }
    }
  },
});
