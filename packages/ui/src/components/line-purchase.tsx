import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";

export type LinePurchaseProps = {
  /**
   * Which instalment the line pays, already worded, a link to the purchase (the app's router link):
   * "Instalment 2 of 3 · NordTech", or "Instalment 2 · NordTech" when the count is unknown.
   */
  instalment: ReactNode;
  /** How far the purchase is paid and its total so far, worded ("3 paid · count unknown · €123.90"). */
  paid: string;
};

/**
 * The purchase paid in instalments a line pays one of (#576), a block of its detail: which
 * instalment, a link that opens the purchase, and how far it is paid with its total so far. The
 * note and the receipts the detail shows beside it are the purchase's. Left out for every other
 * line.
 *
 * Motion: none of its own; it comes and goes with the detail.
 */
export function LinePurchase({ instalment, paid }: LinePurchaseProps) {
  const messages = useUiMessages().planned;

  return (
    <section
      data-slot="line-purchase"
      aria-label={messages.linePurchase}
      className="flex flex-col gap-2 border-t pt-4 text-sm"
    >
      <h3 className="text-muted-foreground">{messages.linePurchase}</h3>
      <p className="text-foreground">{instalment}</p>
      <p className="text-muted-foreground">{paid}</p>
    </section>
  );
}
