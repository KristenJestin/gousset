import { Result } from "effect";

import type { EntryKind } from "../category-store";
import { PlannedPaymentRefused } from "../errors";
import type { DayRule, Rhythm, Shift } from "./occurrences";

// What a planned payment's declaration must hold before it is kept (#278; docs/data-model.md, "v0.7:
// Planned payments"): the database's checks, said first here so that a refusal names its reason.

/** Exact, or approximate within a percentage of the amount or within an amount. */
export type Tolerance =
  | { readonly kind: "exact" }
  | { readonly kind: "percent"; readonly percent: number }
  | { readonly kind: "amount"; readonly minor: number };

/** A planned payment as the user declares it; its account, category and merchant by id. */
export type PlannedDeclaration = {
  readonly name: string;
  readonly accountId: string;
  readonly kind: EntryKind;
  /** More than 0, in minor units of the account's currency; the sign is the kind's. */
  readonly amountMinor: number;
  readonly tolerance: Tolerance;
  readonly categoryId: string | null;
  readonly merchantId: string | null;
  /** A text a line's label contains to pay it, read when no merchant is set (#279). */
  readonly labelPattern: string | null;
  readonly rhythm: Rhythm;
  readonly every: number;
  readonly dayRule: DayRule;
  readonly shift: Shift;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly count: number | null;
};

/** A name's longest. */
export const MAX_NAME = 120;

/** The most occurrences a count declares: a century of monthly payments. */
export const MAX_COUNT = 1200;

/** The most weeks, months or years between two occurrences. */
export const MAX_EVERY = 12;

const refused = (reason: PlannedPaymentRefused["reason"]) =>
  Result.fail(new PlannedPaymentRefused({ reason }));

/** The declaration, its name trimmed, or the first reason it cannot be kept. */
export function checkDeclaration(
  declared: PlannedDeclaration,
): Result.Result<PlannedDeclaration, PlannedPaymentRefused> {
  const name = declared.name.trim();
  const pattern = declared.labelPattern?.trim() ?? "";
  const { tolerance } = declared;

  if (name.length === 0 || name.length > MAX_NAME) {
    return refused("name");
  }

  if (!Number.isSafeInteger(declared.amountMinor) || declared.amountMinor <= 0) {
    return refused("amount");
  }

  if (
    (tolerance.kind === "percent" &&
      (!Number.isInteger(tolerance.percent) || tolerance.percent < 1 || tolerance.percent > 100)) ||
    (tolerance.kind === "amount" &&
      (!Number.isSafeInteger(tolerance.minor) || tolerance.minor <= 0))
  ) {
    return refused("tolerance");
  }

  if (pattern.length > MAX_NAME) {
    return refused("label_pattern");
  }

  if (!Number.isInteger(declared.every) || declared.every < 1 || declared.every > MAX_EVERY) {
    return refused("every");
  }

  if (declared.rhythm === "weekly" && declared.dayRule !== "start_day") {
    return refused("day_rule");
  }

  if (declared.dayRule === "last_business_day" && declared.shift !== "none") {
    return refused("shift");
  }

  if (
    (declared.endsOn !== null && declared.count !== null) ||
    (declared.endsOn !== null && declared.endsOn < declared.startsOn) ||
    (declared.count !== null &&
      (!Number.isInteger(declared.count) || declared.count < 1 || declared.count > MAX_COUNT))
  ) {
    return refused("end");
  }

  return Result.succeed({ ...declared, name, labelPattern: pattern.length === 0 ? null : pattern });
}

/**
 * Why a payment moved to another account cannot keep its amount: the amount, and a tolerance that
 * is an amount, are in minor units of the account's currency, so 9.99 EUR read in yen is 999 yen.
 * Another currency takes a new amount (and a new tolerance when the held one is an amount).
 */
export function checkAccountChange(
  held: { readonly currency: string; readonly tolerance: Tolerance },
  currency: string,
  change: Partial<PlannedDeclaration>,
): PlannedPaymentRefused["reason"] | null {
  if (held.currency === currency) {
    return null;
  }

  return change.amountMinor === undefined ||
    (held.tolerance.kind === "amount" && change.tolerance === undefined)
    ? "currency"
    : null;
}

/** Why a first day cannot be kept: after the day the payment was paused or ended. */
export function checkStart(
  startsOn: string,
  held: { readonly pausedSince: string | null; readonly endedOn: string | null },
): PlannedPaymentRefused["reason"] | null {
  return (held.pausedSince !== null && startsOn > held.pausedSince) ||
    (held.endedOn !== null && startsOn > held.endedOn)
    ? "start"
    : null;
}
