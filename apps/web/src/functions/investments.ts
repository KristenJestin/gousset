import {
  accountTotal,
  correctInvestmentOperation,
  deleteHandPrice,
  deleteInvestmentOperation,
  enterHandPrice,
  enterInvestmentOperation,
  investmentHistories,
  investmentOperations,
  investmentsOverview,
} from "@gousset/core";
import type {
  AccountTotal,
  Annualised,
  ContributionStep,
  Gain,
  HistoryPoint,
  InvestmentAccount,
  Money,
  OperationRead,
  PositionRead,
} from "@gousset/core";
import { AccountId, Day } from "@gousset/core/account-values";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

/**
 * Why an operation was refused, as a code for the interface to translate (`OperationRefused`'s
 * reasons, the other errors' tags); `text` is what an `InvalidQuantity` was given, so that the
 * page says it under the field that holds it. A failure of the server itself is thrown.
 */
export type OperationRefusalCode =
  | "ACCOUNT_NOT_FOUND"
  | "NOT_AN_INVESTMENT_ACCOUNT"
  | "KEPT_BY_BALANCE"
  | "OPERATION_NOT_FOUND"
  | "INVALID_ISIN"
  | "INVALID_QUANTITY"
  | "SIGN"
  | "AMOUNT"
  | "FEES"
  | "DAY"
  | "QUANTITY_REQUIRED"
  | "QUANTITY_NOT_ALLOWED"
  | "SECURITY_REQUIRED"
  | "SECURITY_NOT_ALLOWED"
  | "CURRENCY"
  | "EMPLOYER_NOT_DEPOSIT";

const refused = (code: OperationRefusalCode, text?: string) =>
  Effect.succeed({ ok: false as const, code, text });

const REASON_CODES = {
  sign: "SIGN",
  amount: "AMOUNT",
  fees: "FEES",
  day: "DAY",
  quantity_required: "QUANTITY_REQUIRED",
  quantity_not_allowed: "QUANTITY_NOT_ALLOWED",
  security_required: "SECURITY_REQUIRED",
  security_not_allowed: "SECURITY_NOT_ALLOWED",
  currency: "CURRENCY",
  employer_not_deposit: "EMPLOYER_NOT_DEPOSIT",
} as const;

const ACCOUNT_CODES = { kind: "NOT_AN_INVESTMENT_ACCOUNT", balance: "KEPT_BY_BALANCE" } as const;

/**
 * An operation as the page sends it (`OperationInput`): only its shape is checked here, so that
 * what does not hold together (a day off the calendar, a zero amount, a typo in an ISIN) comes back
 * from `@gousset/core` as a refusal the page words, rather than as a failed request.
 */
const OperationFields = Schema.Struct({
  kind: Schema.Literals(["deposit", "withdrawal", "purchase", "sale", "dividend", "fee"]),
  bookedOn: Schema.String,
  amountMinor: Schema.Number,
  isin: Schema.NullOr(Schema.String),
  securityName: Schema.NullOr(Schema.String),
  quantity: Schema.NullOr(Schema.String),
  unitPrice: Schema.NullOr(Schema.String),
  feesMinor: Schema.Number,
  /** A deposit the employer paid (#530). */
  paidByEmployer: Schema.Boolean,
});

type OperationFields = typeof OperationFields.Type;

/** Entered by hand: no value day, the account's currency for a new security, no broker's text. */
const inputOf = (fields: OperationFields) => ({
  ...fields,
  valueOn: null,
  securityCurrency: null,
  label: null,
});

const done = (operation: OperationRead) => ({ ok: true as const, operation });

/** What an operation entered or corrected is refused for, from the errors of `@gousset/core`. */
const writeRefusals = {
  NotAnInvestmentAccount: (refusal: { readonly reason: "kind" | "balance" }) =>
    refused(ACCOUNT_CODES[refusal.reason]),
  OperationRefused: (refusal: { readonly reason: keyof typeof REASON_CODES }) =>
    refused(REASON_CODES[refusal.reason]),
  InvalidIsin: () => refused("INVALID_ISIN"),
  InvalidQuantity: (refusal: { readonly text: string }) =>
    refused("INVALID_QUANTITY", refusal.text),
};

/**
 * An investment account as the page shows it: with its total value, or what keeps it from one, and
 * its value over time with its net contributions beneath it (#399).
 */
export type ShownInvestmentAccount = InvestmentAccount & {
  readonly total: AccountTotal<PositionRead>;
  readonly history: ReadonlyArray<HistoryPoint>;
  /** What was put in over time, which its chart draws alone while its value is unknown (#511). */
  readonly contributions: ReadonlyArray<ContributionStep>;
};

/** The returns over the investment accounts of one currency, naming those left out (#252). */
export type ShownOverall = {
  readonly currency: string;
  readonly contributed: Money;
  /** What the employers paid in (#530). */
  readonly employer: Money;
  readonly gain: Gain;
  readonly annualised: Annualised;
  /** The names of the accounts of the currency whose gain is not told. */
  readonly leftOut: ReadonlyArray<string>;
  /** The value over time of every account of the currency, their contributions beneath (#399). */
  readonly history: ReadonlyArray<HistoryPoint>;
};

/**
 * The investments page: the user's investment accounts, open and closed, each with its cash, its
 * open positions at cost and at their latest price, its total value (#251), its net contributions,
 * gain and annualised return (#252), its value over time (#399); the returns over them and their
 * value over time, per currency; and today, the day every figure is read on and an operation or a
 * price entered starts from.
 */
export const getInvestments = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .handler(({ context }) =>
    runCore(
      Effect.gen(function* () {
        const overview = yield* investmentsOverview(context.owner);
        const histories = yield* investmentHistories(context.owner);

        const shown = overview.accounts.map((account): ShownInvestmentAccount => {
          const own = histories.accounts.find((each) => each.accountId === account.id);

          return {
            ...account,
            total: accountTotal(account),
            history: own?.history.points ?? [],
            contributions: own?.contributions ?? [],
          };
        });

        const overall = overview.overall.map((each): ShownOverall => ({
          currency: each.currency,
          contributed: each.contributed,
          employer: each.employer,
          gain: each.gain,
          annualised: each.annualised,
          leftOut: each.leftOut.map((account) => account.name),
          history: histories.overall.find((one) => one.currency === each.currency)?.points ?? [],
        }));

        return { day: overview.day, accounts: shown, overall };
      }),
    ),
  );

const OperationPageInput = Schema.Struct({
  accountId: AccountId,
  /** The operation the page before ended on, as its `next` gave it. */
  after: Schema.NullOr(Schema.String),
  /** The period of the month or the year the page unfolds (#511), both days included. */
  from: Schema.optional(Day),
  to: Schema.optional(Day),
});

/**
 * A page of an account's operations, newest first, within a period when one is given, with its
 * operations counted by month; an account the user does not have, a code.
 */
export const getInvestmentOperations = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(OperationPageInput))
  .handler(({ data, context }) =>
    runCore(
      investmentOperations(context.owner, data.accountId, {
        after: data.after,
        from: data.from,
        to: data.to,
      }).pipe(
        Effect.map((page) => ({ ok: true as const, page })),
        Effect.catchTags({ AccountNotFound: () => refused("ACCOUNT_NOT_FOUND") }),
      ),
    ),
  );

/** Enters an operation by hand on an investment account kept by its lines; a refusal, a code. */
export const enterOperation = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId, operation: OperationFields })),
  )
  .handler(({ data, context }) =>
    runCore(
      enterInvestmentOperation(context.owner, data.accountId, inputOf(data.operation)).pipe(
        Effect.map(done),
        Effect.catchTags({
          ...writeRefusals,
          AccountNotFound: () => refused("ACCOUNT_NOT_FOUND"),
        }),
      ),
    ),
  );

/** Corrects an operation and its line together; a refusal, a code. */
export const correctOperation = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({ operationId: Schema.String, operation: OperationFields }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      correctInvestmentOperation(context.owner, data.operationId, inputOf(data.operation)).pipe(
        Effect.map(done),
        Effect.catchTags({
          ...writeRefusals,
          OperationNotFound: () => refused("OPERATION_NOT_FOUND"),
        }),
      ),
    ),
  );

/**
 * Why a price entered by hand was refused, as a code for the interface to translate: a security
 * the user no longer has, a day off the calendar or after today, a price that is no exact decimal
 * above zero, a price to delete that no longer exists. A failure of the server itself is thrown.
 */
export type PriceRefusalCode =
  | "SECURITY_NOT_FOUND"
  | "DAY"
  | "FUTURE"
  | "INVALID_PRICE"
  | "PRICE_NOT_FOUND";

const priceRefused = (code: PriceRefusalCode) => Effect.succeed({ ok: false as const, code });

const DAY_CODES = { day: "DAY", future: "FUTURE" } as const;

/** A price as the page sends it: checked by `@gousset/core`, which words what does not hold. */
const HandPriceFields = Schema.Struct({
  securityId: Schema.String,
  day: Schema.String,
  price: Schema.String,
});

/**
 * Enters a price by hand for one of the user's securities (#251), whether prices are fetched or
 * not; it replaces that day's. A refusal, a code.
 */
export const enterPrice = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(HandPriceFields))
  .handler(({ data, context }) =>
    runCore(
      enterHandPrice(context.owner, data.securityId, { day: data.day, price: data.price }).pipe(
        Effect.map((price) => ({ ok: true as const, price })),
        Effect.catchTags({
          SecurityNotFound: () => priceRefused("SECURITY_NOT_FOUND"),
          HandPriceRefused: (refusal) => priceRefused(DAY_CODES[refusal.reason]),
          InvalidQuantity: () => priceRefused("INVALID_PRICE"),
        }),
      ),
    ),
  );

/** Deletes the price entered by hand of a day; one that no longer exists, a code. */
export const deletePrice = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ securityId: Schema.String, day: Schema.String })),
  )
  .handler(({ data, context }) =>
    runCore(
      deleteHandPrice(context.owner, data.securityId, data.day).pipe(
        Effect.map((price) => ({ ok: true as const, price })),
        Effect.catchTags({
          SecurityNotFound: () => priceRefused("SECURITY_NOT_FOUND"),
          HandPriceNotFound: () => priceRefused("PRICE_NOT_FOUND"),
        }),
      ),
    ),
  );

/** Deletes an operation and its line; one the user does not have, a code. */
export const deleteOperation = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ operationId: Schema.String })))
  .handler(({ data, context }) =>
    runCore(
      deleteInvestmentOperation(context.owner, data.operationId).pipe(
        Effect.map(done),
        Effect.catchTags({ OperationNotFound: () => refused("OPERATION_NOT_FOUND") }),
      ),
    ),
  );
