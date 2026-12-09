import {
  accountDeletion,
  closeAccount as closeCoreAccount,
  createAccount as createCoreAccount,
  deleteAccount as deleteCoreAccount,
  editAccount as editCoreAccount,
  forgetIdentifier,
  noteBalance,
  removeBalance,
  reopenAccount as reopenCoreAccount,
  setCreditExpiry as setCoreCreditExpiry,
  showAccountAtValue,
  valuedAccounts,
} from "@gousset/core";
import type { AccountDeletion, MovementHoldsReceipts, NamingRule } from "@gousset/core";
import type { AccountHolding } from "@gousset/core/account-values";
import {
  AccountId,
  AccountInput,
  CreditExpiryInput,
  Day,
  MAX_LINES,
  NotedBalanceInput,
} from "@gousset/core/account-values";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

/**
 * Why a write or a read of an account was refused, as a code for the interface to translate. A
 * failure of the server itself is thrown, not answered with a code.
 */
export type AccountRefusalCode =
  | "ACCOUNT_NOT_FOUND"
  | "CURRENCY_LOCKED"
  | "SETTLES_INTO_REQUIRED"
  | "SETTLES_INTO_ONLY_FOR_A_CARD"
  | "SETTLES_INTO_NOT_AN_OPEN_CURRENT_ACCOUNT"
  | "ACCOUNT_ALREADY_CLOSED"
  | "ACCOUNT_NOT_CLOSED"
  | "ACCOUNT_KEPT_BY_LINES"
  | "BALANCE_NOT_NOTED"
  | "DAY_RANGE_INVALID"
  | "LINE_NOT_FOUND"
  | "NOT_A_CREDIT"
  | "EXPIRY_BEFORE_CREDIT"
  | "BALANCE_CATEGORY_UNKNOWN"
  | "BALANCE_CATEGORY_ARCHIVED"
  | "BALANCE_CATEGORY_VALUE_ACCOUNT"
  | "OWN_ENVELOPE_NEEDS_SAVINGS_OR_SECURITIES"
  | "ENVELOPE_VALUES_NEED_AN_ENVELOPE"
  | "BANK_NAME_BLANK"
  | "BANK_NAME_TOO_LONG"
  | "MOVEMENT_RECEIPTS";

const refused = (code: AccountRefusalCode) => Effect.succeed({ ok: false as const, code });

/**
 * Refused while balance movements the write would delete hold receipts (#347): which, by name and
 * their line's day, for the page to say which to delete first.
 */
const receiptsKept = (refusal: MovementHoldsReceipts) =>
  Effect.succeed({
    ok: false as const,
    code: "MOVEMENT_RECEIPTS" as const,
    receipts: refusal.receipts.map(({ fileName, bookedOn }) => ({ fileName, bookedOn })),
  });

const SETTLEMENT_CODES = {
  required: "SETTLES_INTO_REQUIRED",
  only_a_card: "SETTLES_INTO_ONLY_FOR_A_CARD",
  not_open_current: "SETTLES_INTO_NOT_AN_OPEN_CURRENT_ACCOUNT",
} as const;

const BALANCE_CATEGORY_CODES = {
  unknown: "BALANCE_CATEGORY_UNKNOWN",
  archived: "BALANCE_CATEGORY_ARCHIVED",
  value_account: "BALANCE_CATEGORY_VALUE_ACCOUNT",
} as const;

const ENVELOPE_CODES = {
  own_needs_savings_or_securities: "OWN_ENVELOPE_NEEDS_SAVINGS_OR_SECURITIES",
  no_envelope: "ENVELOPE_VALUES_NEED_AN_ENVELOPE",
} as const;

/** A bank's name refused when the bank is made with the account (#209), by its reason. */
const BANK_NAME_CODES = { blank: "BANK_NAME_BLANK", too_long: "BANK_NAME_TOO_LONG" } as const;

/**
 * The accounts page: the four groups with their totals per currency, then the closed accounts, each
 * at its worth (#491): an investment account at its positions' value with its cash.
 */
export const getAccounts = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .handler(({ context }) => runCore(valuedAccounts(context.owner)));

const AccountPage = Schema.Struct({
  accountId: AccountId,
  /** Lines older than this one, as a page's `olderBefore` gave it. */
  before: Schema.optional(AccountId),
  // 0 reads no line: the page reads its lines by month (#509).
  limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_LINES }))),
  from: Schema.optional(Day),
  to: Schema.optional(Day),
});

/**
 * An account's page: its settings, balance today and what it is worth (#491), lines newest first
 * with the balance after each, its balance day by day, and the check against its latest statement
 * balance. An account the user does not have, or days a chart cannot cover, come back as a code.
 */
export const getAccount = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(AccountPage))
  .handler(({ data, context }) => {
    const { accountId, ...view } = data;

    return runCore(
      showAccountAtValue(context.owner, accountId, view).pipe(
        Effect.map((account) => ({ ok: true as const, account })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          DayRangeRefused: () => refused("DAY_RANGE_INVALID"),
        }),
      ),
    );
  });

/**
 * Creates an account, at the user's bank of that name, made when they have none (#209); a card's
 * current account that is not right, a category for its movements that is none of the user's or
 * archived, or a new bank's name too long, comes back as a code.
 */
export const createAccount = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(AccountInput))
  .handler(({ data, context }) =>
    runCore(
      createCoreAccount(context.owner, data).pipe(
        Effect.map((account) => ({ ok: true as const, id: account.id })),
        Effect.catchTags({
          SettlementRefused: (refusal) => refused(SETTLEMENT_CODES[refusal.reason]),
          BalanceCategoryRefused: (refusal) => refused(BALANCE_CATEGORY_CODES[refusal.reason]),
          EnvelopeRefused: (refusal) => refused(ENVELOPE_CODES[refusal.reason]),
          InstitutionNameRefused: (refusal) => refused(BANK_NAME_CODES[refusal.reason]),
        }),
      ),
    ),
  );

/**
 * Changes an account's settings, all at once. Refused with a code: an account the user does not
 * have, a new currency once it has a line or a balance, a card's current account that is not right,
 * a category for its movements that is none of the user's or archived (unless it has it already),
 * kept by its lines while its movements hold receipts, a new bank's name too long (#209).
 */
export const editAccount = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId, settings: AccountInput })),
  )
  .handler(({ data, context }) =>
    runCore(
      editCoreAccount(context.owner, data.accountId, data.settings).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          CurrencyLocked: () => refused("CURRENCY_LOCKED"),
          SettlementRefused: (refusal) => refused(SETTLEMENT_CODES[refusal.reason]),
          BalanceCategoryRefused: (refusal) => refused(BALANCE_CATEGORY_CODES[refusal.reason]),
          EnvelopeRefused: (refusal) => refused(ENVELOPE_CODES[refusal.reason]),
          InstitutionNameRefused: (refusal) => refused(BANK_NAME_CODES[refusal.reason]),
          MovementHoldsReceipts: receiptsKept,
          // The form sends no IBAN: the page only forgets one (`forgetAccountIdentifier`).
          IbanTaken: Effect.die,
        }),
      ),
    ),
  );

/** Forgets the IBAN or the number imported files recognise an account by (#458). */
export const forgetAccountIdentifier = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({ accountId: AccountId, which: Schema.Literals(["iban", "number"]) }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      forgetIdentifier(context.owner, data.accountId, data.which).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTag("AccountNotFound", () => refused("ACCOUNT_NOT_FOUND")),
      ),
    ),
  );

/** Closes an account on a day: it keeps its lines and leaves the totals. */
export const closeAccount = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId, closedOn: Day })))
  .handler(({ data, context }) =>
    runCore(
      closeCoreAccount(context.owner, data.accountId, data.closedOn).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          AccountAlreadyClosed: () => refused("ACCOUNT_ALREADY_CLOSED"),
        }),
      ),
    ),
  );

/** A rule an account's deletion changes, as its confirmation names it (#287). */
export type DeletionRuleView = {
  readonly id: string;
  /** What it sets: its merchant, its category and its subject, those it has. */
  readonly sets: ReadonlyArray<string>;
  /** In their place, the account its lines are transfers with (#214), by name. */
  readonly transfer: string | null;
  /** `turned_off`, or `condition_dropped`: it loses its condition leaving the account out. */
  readonly fate: NamingRule["fate"];
};

/** An account's deletion as its page asks before it (#287): what it holds, the rules changed. */
export type AccountDeletionView = {
  readonly name: string;
  /** None: it may be deleted. */
  readonly holdings: ReadonlyArray<AccountHolding>;
  readonly rules: ReadonlyArray<DeletionRuleView>;
};

function deletionView(deletion: AccountDeletion): AccountDeletionView {
  return {
    name: deletion.account.name,
    holdings: deletion.holdings,
    rules: deletion.rules.map(({ rule, fate }) => ({
      id: rule.id,
      sets: [
        ...(rule.merchant === null ? [] : [rule.merchant.name]),
        ...(rule.category === null ? [] : [rule.category.name]),
        ...(rule.subject === null ? [] : [rule.subject.path]),
      ],
      transfer: rule.transfer?.account?.name ?? null,
      fate,
    })),
  };
}

const AccountOnly = Schema.Struct({ accountId: AccountId });

/**
 * What an account holds and the rules that name it, which its page reads before deleting it: one
 * that holds anything is refused there, with what it holds, before any confirmation (#287).
 */
export const getAccountDeletion = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(AccountOnly))
  .handler(({ data, context }) =>
    runCore(
      accountDeletion(context.owner, data.accountId).pipe(
        Effect.map((deletion) => ({ ok: true as const, deletion: deletionView(deletion) })),
        Effect.catchTags({ AccountNotFound: () => refused("ACCOUNT_NOT_FOUND") }),
      ),
    ),
  );

/**
 * Deletes an account that holds nothing, and turns off the rules that name it (#287). One that holds
 * anything comes back with what it holds; one the user does not have, as a code.
 */
export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(AccountOnly))
  .handler(({ data, context }) =>
    runCore(
      deleteCoreAccount(context.owner, data.accountId).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          AccountNotEmpty: (refusal) =>
            Effect.succeed({
              ok: false as const,
              code: "ACCOUNT_NOT_EMPTY" as const,
              holdings: refusal.holdings,
            }),
        }),
      ),
    ),
  );

/** Reopens a closed account. */
export const reopenAccount = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId })))
  .handler(({ data, context }) =>
    runCore(
      reopenCoreAccount(context.owner, data.accountId).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          AccountNotClosed: () => refused("ACCOUNT_NOT_CLOSED"),
        }),
      ),
    ),
  );

/**
 * Notes the balance at the end of a day on an account kept by its balance: one a day, so a balance
 * already noted that day is corrected (#274).
 */
export const noteAccountBalance = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(NotedBalanceInput))
  .handler(({ data, context }) =>
    runCore(
      noteBalance(context.owner, data.accountId, data.day, data.balanceMinor).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          AccountKeptByLines: () => refused("ACCOUNT_KEPT_BY_LINES"),
        }),
      ),
    ),
  );

/** Removes the balance noted on a day, with its movement (#274), unless it holds a receipt (#347). */
export const removeAccountBalance = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId, day: Day })))
  .handler(({ data, context }) =>
    runCore(
      removeBalance(context.owner, data.accountId, data.day).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
          AccountKeptByLines: () => refused("ACCOUNT_KEPT_BY_LINES"),
          BalanceNotNoted: () => refused("BALANCE_NOT_NOTED"),
          MovementHoldsReceipts: receiptsKept,
        }),
      ),
    ),
  );

/**
 * Sets the day a benefit account's credit expires, or takes it away with `null`. Refused with a
 * code: a line the user does not have, a line that is no credit, a day before the one credited.
 */
export const setCreditExpiry = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(CreditExpiryInput))
  .handler(({ data, context }) =>
    runCore(
      setCoreCreditExpiry(context.owner, data.lineId, data.expiresOn).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags({
          LineNotFound: () => refused("LINE_NOT_FOUND"),
          NotACredit: () => refused("NOT_A_CREDIT"),
          ExpiryBeforeCredit: () => refused("EXPIRY_BEFORE_CREDIT"),
        }),
      ),
    ),
  );
