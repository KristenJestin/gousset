import {
  account,
  entry,
  entryPart,
  instalmentPlan,
  loanInstalment,
  merchant,
  merchantAlias,
  statementLine,
} from "@gousset/db/schema/ledger";
import { plannedPaymentMatch } from "@gousset/db/schema/planned";
import type { UserTransaction } from "@gousset/db/user-data";
import { and, eq, gte, inArray, isNotNull, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { lookOf } from "../look";
import type { Look } from "../look";
import { merchantKey } from "../merchants/labels";
import { logoShaOf } from "../merchants/look-columns";
import { instalmentNumberOf, namesCreditIntermediary } from "./instalments";
import type { ChargeInstalment, InstalmentCharge, InstalmentMark } from "./instalments";

// What subscriptions are detected from (#34; docs/data-model.md, v0.4): the user's expenses, read
// in a transaction of theirs, each as one charge of one merchant in one currency. Nothing is stored:
// a split, a link, a merge, a moved cleaned label or a rule shows in the next read.

/** One payment of an expense, as the read gives it, before its expense is made one charge. */
export type ChargePart = {
  readonly entryId: string;
  /** The statement line it was paid by: shares of one split line pay one bill. */
  readonly lineId: string;
  readonly happenedOn: string;
  /** The expense's own merchant (a rule's, or the user's behind an intermediary); null for none. */
  readonly entryMerchantId: string | null;
  readonly amountMinor: number;
  readonly label: string;
  readonly counterpartyName: string | null;
  readonly source: "import" | "manual" | "balance" | "counterpart";
  readonly currency: string;
  /**
   * The count of the instalment plan the user marked from this expense (#269), or "unknown" (#576);
   * null for none.
   */
  readonly marked: InstalmentMark | null;
  /** The user said the series this expense starts is no instalment plan (#269). */
  readonly refused: boolean;
  /** Its line pays a planned payment's occurrence (#279): the expense shows as planned (#280). */
  readonly planned: boolean;
  /** Its line pays a loan's schedule instalment (#286): it shows as the loan's (#508). */
  readonly paysInstalment: boolean;
};

/** A merchant as the charges name it. */
export type ChargeMerchant = {
  readonly name: string;
  readonly intermediary: boolean;
  readonly dismissed: boolean;
  /** How it is shown (#204). */
  readonly look: Look;
};

/** An expense made a charge, with the lines it was paid by. */
type EntryCharge = { readonly charge: InstalmentCharge; readonly lines: ReadonlyArray<string> };

/**
 * The charges of one merchant and currency that share a payment line made one: a line split into
 * several expenses pays one bill. Their amounts added up, the earliest day, the smallest entry id;
 * in the order each first comes.
 */
function joinedByLine(made: ReadonlyArray<EntryCharge>): ReadonlyArray<InstalmentCharge> {
  const parent = made.map((_, index) => index);

  const root = (index: number): number => {
    let at = index;

    while (parent[at] !== undefined && parent[at] !== at) {
      at = parent[at] ?? at;
    }

    return at;
  };

  const byLine = new Map<string, number>();

  for (const [index, { charge, lines }] of made.entries()) {
    for (const line of lines) {
      const key = JSON.stringify([line, charge.merchantId, charge.currency]);
      const other = byLine.get(key);

      if (other === undefined) {
        byLine.set(key, index);
      } else {
        parent[root(index)] = root(other);
      }
    }
  }

  const joined = new Map<number, InstalmentCharge>();

  for (const [index, { charge }] of made.entries()) {
    const at = root(index);
    const known = joined.get(at);

    joined.set(
      at,
      known === undefined
        ? charge
        : {
            ...known,
            id: charge.id < known.id ? charge.id : known.id,
            day: charge.day < known.day ? charge.day : known.day,
            amountMinor: known.amountMinor + charge.amountMinor,
            lineIds: [...new Set([...(known.lineIds ?? []), ...(charge.lineIds ?? [])])],
            instalment: joinedInstalment(known.instalment, charge.instalment),
          },
    );
  }

  return [...joined.values()];
}

/**
 * What two expenses joined by a line say of instalments: the user's answer on either, whichever
 * comes first (#269); a number either label gives; a credit intermediary only when both name one.
 */
function joinedInstalment(
  first: ChargeInstalment | undefined,
  second: ChargeInstalment | undefined,
): ChargeInstalment | undefined {
  const numbered = first?.numbered ?? second?.numbered ?? null;
  const viaCredit = first?.viaCredit === true && second?.viaCredit === true;
  const marked = first?.marked ?? second?.marked ?? null;
  const refused = first?.refused === true || second?.refused === true;

  return numbered === null && !viaCredit && marked === null && !refused
    ? undefined
    : { numbered, viaCredit, marked, refused };
}

/**
 * Each expense made one charge, from its payments (its refunds are left out: a subscription is
 * what is billed):
 *
 * - its merchant is its own `merchant_id`, else the one its payment lines' cleaned labels name; an
 *   expense whose lines name several merchants, or none, is no one's, and left out;
 * - an intermediary is no one paid (#30): an expense whose merchant is one is left out, unless its
 *   own `merchant_id` names who was paid;
 * - a merchant the user dismissed (`subscription_dismissed`) is left out, every series of it;
 * - an expense paid by a movement of a balance (`source = balance`, #31) is left out: that line is a
 *   difference of balances, not a payment the bank billed;
 * - so is one paid in several currencies;
 * - so is one whose line pays a planned payment's occurrence (#280): a series made planned, or
 *   declared, shows once, as planned, and no longer as a subscription;
 * - so is one whose line pays a loan's schedule instalment (#286): it is still to come as the
 *   loan's (#508), never twice;
 * - the charges of one merchant and currency that share a payment line are one (`joinedByLine`): a
 *   split line is one bill, not one per share;
 * - each says what its labels and the user say of instalments (#269, `instalmentOf`).
 */
export function chargesOf(
  parts: ReadonlyArray<ChargePart>,
  merchantOfAlias: ReadonlyMap<string, string>,
  merchants: ReadonlyMap<string, ChargeMerchant>,
): ReadonlyArray<InstalmentCharge> {
  const byEntry = new Map<string, Array<ChargePart>>();
  // Each label cleaned once: three years of payments repeat the same few shops.
  const keys = new Map<string, string | null>();

  const keyOf = (part: ChargePart) => {
    const text = JSON.stringify([part.label, part.counterpartyName]);
    const cached = keys.get(text);

    if (cached !== undefined) {
      return cached;
    }

    const key = merchantKey(part.label, part.counterpartyName);

    keys.set(text, key);

    return key;
  };

  for (const part of parts) {
    const known = byEntry.get(part.entryId);

    if (known === undefined) {
      byEntry.set(part.entryId, [part]);
    } else {
      known.push(part);
    }
  }

  const made = [...byEntry].flatMap(([entryId, payments]): ReadonlyArray<EntryCharge> => {
    const [first] = payments;

    if (
      first === undefined ||
      payments.some((part) => part.source === "balance" || part.planned || part.paysInstalment)
    ) {
      return [];
    }

    const currencies = new Set(payments.map((part) => part.currency));
    const own = first.entryMerchantId === null ? undefined : merchants.get(first.entryMerchantId);

    // The expense's own merchant counts when it is no intermediary, as a line's does (#30).
    const ownId = own === undefined || own.intermediary ? null : first.entryMerchantId;

    const labelIds = new Set(
      payments.map((part) => {
        const key = keyOf(part);

        return key === null ? null : (merchantOfAlias.get(key) ?? null);
      }),
    );

    const [labelId = null] = labelIds;
    const merchantId = ownId ?? (labelIds.size === 1 ? labelId : null);
    const chosen = merchantId === null ? undefined : merchants.get(merchantId);
    const [currency] = currencies;

    if (
      merchantId === null ||
      chosen === undefined ||
      chosen.intermediary ||
      chosen.dismissed ||
      currency === undefined ||
      currencies.size > 1
    ) {
      return [];
    }

    const amountMinor = payments.reduce((sum, part) => sum + part.amountMinor, 0);

    return amountMinor > 0
      ? [
          {
            charge: {
              id: entryId,
              merchantId,
              merchant: chosen.name,
              look: chosen.look,
              day: first.happenedOn,
              amountMinor,
              currency,
              lineIds: [...new Set(payments.map((part) => part.lineId))],
              instalment: instalmentOf(payments),
            },
            lines: payments.map((part) => part.lineId),
          },
        ]
      : [];
  });

  return joinedByLine(made);
}

/**
 * What an expense's payments say of instalments (#269): the number its first payment's label gives
 * (`n/N`), whether every payment's label names a known credit intermediary, and the user's answer
 * (a plan marked, or no plan); nothing when none says anything.
 */
function instalmentOf(payments: ReadonlyArray<ChargePart>): ChargeInstalment | undefined {
  const [first] = payments;
  const numbered = first === undefined ? null : instalmentNumberOf(first.label);
  const marked = first?.marked ?? null;
  const refused = first?.refused === true;

  const viaCredit = payments.every((part) =>
    namesCreditIntermediary(`${part.label} ${part.counterpartyName ?? ""}`),
  );

  return numbered === null && !viaCredit && marked === null && !refused
    ? undefined
    : { numbered, viaCredit, marked, refused };
}

/**
 * Whether one of `paid` is of the merchant and currency of one of `marked` (#576): a plan is read
 * from one merchant's charges in one currency, so a charge of none of the marked plans' first
 * charges' can be an instalment of no purchase.
 */
export function meetsAMarkedSeries(
  marked: ReadonlyArray<InstalmentCharge>,
  paid: ReadonlyArray<InstalmentCharge>,
): boolean {
  const groups = new Set(
    marked.map((charge) => JSON.stringify([charge.merchantId, charge.currency])),
  );

  return paid.some((charge) => groups.has(JSON.stringify([charge.merchantId, charge.currency])));
}

/**
 * Whether one of the lines `lineIds` pays an expense of the merchant and currency of a series the
 * user marked a plan (#576), from `range`'s charges: only then can it pay an instalment of a
 * purchase, and the whole detection be worth reading. Each side is read as the detection reads it
 * (`chargesIn`), from the marked expenses and from those the lines pay, so it never says no to a
 * line the detection would put in a purchase.
 */
export async function meetsAMarkedSeriesIn(
  transaction: UserTransaction,
  range: { readonly from: string; readonly to: string },
  lineIds: ReadonlyArray<string>,
): Promise<boolean> {
  if (lineIds.length === 0) {
    return false;
  }

  const marked = await chargesIn(
    transaction,
    range,
    or(isNotNull(instalmentPlan.count), eq(instalmentPlan.countUnknown, true)),
  );

  if (marked.length === 0) {
    return false;
  }

  const paidBy = transaction
    .select({ id: entryPart.entryId })
    .from(entryPart)
    .where(and(inArray(entryPart.lineId, [...lineIds]), eq(entryPart.role, "payment")));

  return meetsAMarkedSeries(marked, await chargesIn(transaction, range, inArray(entry.id, paidBy)));
}

/**
 * The user's expenses that happened from `from` to `to`, both included, as charges (`chargesOf`), in
 * `owner`'s transaction, in the order of their ids: the same read gives the same charges. An answer
 * on instalments with no count, nor a count unknown (#576), is a series the user said is no plan
 * (#269). `only` narrows the expenses read, each still read whole.
 */
export async function chargesIn(
  transaction: UserTransaction,
  range: { readonly from: string; readonly to: string },
  only?: SQL,
): Promise<ReadonlyArray<InstalmentCharge>> {
  const rows = await transaction
    .select({
      entryId: entry.id,
      lineId: entryPart.lineId,
      happenedOn: entry.happenedOn,
      entryMerchantId: entry.merchantId,
      amountMinor: entryPart.amountMinor,
      label: statementLine.label,
      counterpartyName: statementLine.counterpartyName,
      source: statementLine.source,
      currency: account.currency,
      count: instalmentPlan.count,
      countUnknown: instalmentPlan.countUnknown,
      answered: instalmentPlan.firstEntryId,
      planned: sql<boolean>`exists (select 1 from ${plannedPaymentMatch} paid where paid.line_id = ${statementLine.id})`,
      paysInstalment: sql<boolean>`exists (select 1 from ${loanInstalment} due where due.line_id = ${statementLine.id})`,
    })
    .from(entry)
    .innerJoin(entryPart, and(eq(entryPart.entryId, entry.id), eq(entryPart.role, "payment")))
    .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
    .innerJoin(account, eq(account.id, statementLine.accountId))
    .leftJoin(instalmentPlan, eq(instalmentPlan.firstEntryId, entry.id))
    .where(
      and(
        eq(entry.kind, "expense"),
        gte(entry.happenedOn, range.from),
        lte(entry.happenedOn, range.to),
        only,
      ),
    )
    .orderBy(entry.id, entryPart.id);

  if (rows.length === 0) {
    return [];
  }

  const parts = rows.map(({ answered, count, countUnknown, ...part }): ChargePart => {
    const marked = countUnknown === true ? "unknown" : count;

    return { ...part, marked, refused: answered !== null && marked === null };
  });

  const aliases = await transaction
    .select({ alias: merchantAlias.alias, merchantId: merchantAlias.merchantId })
    .from(merchantAlias);

  const merchants = await transaction
    .select({
      id: merchant.id,
      name: merchant.name,
      intermediary: merchant.isIntermediary,
      dismissed: merchant.subscriptionDismissed,
      color: merchant.color,
      logoSha: logoShaOf(merchant.id),
    })
    .from(merchant);

  return chargesOf(
    parts,
    new Map(aliases.map((row) => [row.alias, row.merchantId])),
    new Map(
      merchants.map(({ id, color, logoSha, ...row }) => [
        id,
        { ...row, look: lookOf(color, logoSha) },
      ]),
    ),
  );
}
