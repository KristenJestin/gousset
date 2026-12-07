import type { LineTrade } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { formatQuantity } from "@gousset/ui/lib/money";

import { institutionAvatar } from "./institution-logo";

// How the lists of lines and a line's detail read a trade's cash line (#455).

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
