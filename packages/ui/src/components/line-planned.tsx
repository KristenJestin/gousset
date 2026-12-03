import type { ReactNode } from "react";
import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";

export type LinePlannedProps = {
  /** The planned payment's name, a link to its page (the app's router link). */
  payment: ReactNode;
  /** The occurrence's own day, worded ("15 Mar."). */
  day: string;
  /** What was expected, and the gap when the line's amount differs ("about €640 expected · +€12.10"). */
  expected?: string;
  /** Unlinks the line; resolves once done, the page reading the line again. */
  onUnlink: () => Promise<void>;
};

/**
 * What a line paid (#282; docs/wireframes, screen 16), a block of its detail: "Pays Car insurance,
 * planned on 15 Mar.", what was expected and the gap, and Unlink, which leaves the occurrence late
 * (or to come) and the line as it was. Left out for a line that paid none.
 *
 * Motion: none of its own; Unlink's button is busy while it is sent (`Button`).
 */
export function LinePlanned({ payment, day, expected, onUnlink }: LinePlannedProps) {
  const messages = useUiMessages().planned;
  const [busy, setBusy] = useState(false);

  const unlink = async () => {
    setBusy(true);

    try {
      await onUnlink();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-slot="line-planned"
      aria-label={messages.linePlanned}
      className="flex flex-col gap-2 border-t pt-4 text-sm"
    >
      <h3 className="text-muted-foreground">{messages.linePlanned}</h3>
      <p className="text-foreground">
        {messages.pays} {payment}
        {messages.plannedOn(day)}
      </p>
      {expected === undefined ? null : <p className="text-muted-foreground">{expected}</p>}
      <div>
        <Button variant="secondary" size="sm" loading={busy} onClick={() => void unlink()}>
          {messages.unlink}
        </Button>
      </div>
    </section>
  );
}
