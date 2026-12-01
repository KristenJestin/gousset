// Which clear pairs the automatic pairing makes by itself (#211; docs/data-model.md, v0.3,
// `transfer`): an amount and a day alone are no proof that two lines are one transfer. The rules
// alone, on lines already read. Pure: no I/O.

import { issuerKey, namesIssuer } from "../expenses/top-up-match";
import { isCardPayment } from "../merchants/labels";
import type { Pair, PairableLine } from "./pairing";

/** A line as the automatic pairing weighs it: its texts, and the names of its account. */
export type WeighedLine = PairableLine & {
  readonly label: string;
  readonly counterpartyName: string | null;
  readonly accountName: string;
  readonly institution: string | null;
};

/** Whether a line's texts name the other line's account, by its name or its institution. */
function namesAccountOf(line: WeighedLine, other: WeighedLine): boolean {
  return [other.accountName, other.institution].some((name) => {
    const key = issuerKey(name);

    return key !== null && namesIssuer([line.label, line.counterpartyName], key);
  });
}

/**
 * Whether the automatic pairing may make a transfer of two lines that are each the other's only
 * candidate. Not with a card payment (a label read as one: `CB`, `CARTE`, `CARD PAYMENT`…), but a
 * deferred card's monthly debit, whose other side is on a card account. Not with money out of a
 * benefit account, a purchase as a rule. Either is one when one of the two lines names the other's
 * account or its issuer: a card paying the user's PayPal account ("CB PAYPAL *SHOP"), a works
 * council refund ("VIR PERKSHUB REFUND"). The user may still pair them by hand.
 */
export function pairsByItself(a: WeighedLine, b: WeighedLine): boolean {
  const [out, into] = a.amountMinor < 0 ? [a, b] : [b, a];

  if (namesAccountOf(out, into) || namesAccountOf(into, out)) {
    return true;
  }

  const card = (line: WeighedLine, other: WeighedLine) =>
    isCardPayment(line.label) && other.accountKind !== "card";

  return !card(out, into) && !card(into, out) && out.accountKind !== "benefit";
}

/**
 * The pairs of `pairs` the automatic pairing makes by itself (`pairsByItself`); the others wait for
 * the user, each line still offered the other.
 */
export function pairsMadeByItself(
  pairs: ReadonlyArray<Pair>,
  lines: ReadonlyArray<WeighedLine>,
): ReadonlyArray<Pair> {
  const byId = new Map(lines.map((line) => [line.id, line]));

  return pairs.filter((pair) => {
    const out = byId.get(pair.outLineId);
    const into = byId.get(pair.inLineId);

    return out !== undefined && into !== undefined && pairsByItself(out, into);
  });
}
