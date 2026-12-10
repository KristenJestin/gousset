import type { LineCashMove, LineTrade, LineTransferSide } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { formatQuantity } from "@gousset/ui/lib/money";

import { institutionAvatar } from "./institution-logo";

// How the lists of lines and a line's detail read an operation's cash line (#455, #482).

/** The operation in the page's words: "Purchase · 20 units", "Dividend". */
function tradeLabel({ kind, quantity }: LineTrade, locale: string): string {
  const word = {
    purchase: m.uiInvestmentsKindPurchase,
    sale: m.uiInvestmentsKindSale,
    dividend: m.uiInvestmentsKindDividend,
    fee: m.uiInvestmentsKindFee,
  }[kind]();

  if (quantity === null) {
    return word;
  }

  const said = { kind: word, quantity: formatQuantity(quantity, locale) };

  return new Intl.PluralRules(locale).select(Number(quantity)) === "one"
    ? m.operationsTradeUnit(said)
    : m.operationsTradeUnits(said);
}

/** What a row or a detail takes of a trade: its words, its security's name, its broker's look. */
export function tradeReading(trade: LineTrade, locale: string) {
  return {
    label: tradeLabel(trade, locale),
    trade: { security: trade.security?.name },
    avatar: trade.broker === null ? undefined : institutionAvatar(trade.broker),
  };
}

/**
 * What a row or a detail takes of a deposit or a withdrawal (#482): its word, its broker's look,
 * and the other account of its transfer, `nameOf` naming it, or that none is paired yet.
 */
export function cashMoveReading(
  { kind, broker, other }: LineCashMove,
  nameOf: (account: NonNullable<LineCashMove["other"]>) => string,
) {
  const { word, side } = {
    deposit: { word: m.uiInvestmentsKindDeposit, side: m.operationsCashFrom },
    withdrawal: { word: m.uiInvestmentsKindWithdrawal, side: m.operationsCashTo },
  }[kind];

  return {
    label: word(),
    cashMove: {
      transfer: other === null ? m.operationsCashUnpaired() : side({ account: nameOf(other) }),
      paired: other !== null,
    },
    avatar: broker === null ? undefined : institutionAvatar(broker),
  };
}

/**
 * What a row takes of a paired transfer's side on any other account (#557): the other account,
 * "to Stock savings plan" or "from Everyday account", under its label. The label stays the bank's.
 */
export function transferSideReading(
  { direction, other }: LineTransferSide,
  nameOf: (account: LineTransferSide["other"]) => string,
) {
  const side = direction === "to" ? m.operationsCashTo : m.operationsCashFrom;

  return { cashMove: { transfer: side({ account: nameOf(other) }), paired: true } };
}
