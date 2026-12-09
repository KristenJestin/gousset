import { AccountPart, ShareBar } from "./account-headline";
import { Button } from "./button";

export type AccountEnvelopeProps = {
  /** The envelope's name: "Livret A", "PEA". */
  name: string;
  /** What counts against the cap, of the cap, already worded: "€18,250.00 of €22,950.00". */
  amounts: string;
  /** That share of the cap, 0 to 1, for the bar; null without a cap or a figure to count. */
  share: number | null;
  /** Under the bar on the left, already worded: "€4,700.00 left under its cap". */
  left?: string;
  /** Under the bar on the right, already worded: "opened May 4, 2015". */
  right?: string;
  /** What the envelope implies, under the rest: "Before 5 years, a withdrawal closes the plan." */
  note?: string;
  /**
   * Without an opening date, no rule is stated from nowhere: the part asks for the date instead
   * ("Its key date counts from the day it opened."), with the button that sets it.
   */
  missingOpening?: { text: string; actionLabel: string; onAction: () => void };
};

/**
 * An account's tax envelope in its first block (#509; docs/prototypes/1.0/02-account.html,
 * decision 7): its name and what counts of its cap, a bar in the set-aside teal (data, not the
 * accent), what is left under the cap, and its key date counted from the day it opened, then what
 * the envelope implies. With no opening date, it asks for it instead of stating a rule. No motion.
 */
export function AccountEnvelope({
  name,
  amounts,
  share,
  left,
  right,
  note,
  missingOpening,
}: AccountEnvelopeProps) {
  return (
    <AccountPart label={name}>
      <div data-slot="account-envelope" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="text-sm font-medium">{name}</span>
          <span data-slot="account-envelope-amounts" className="text-sm tabular-nums">
            {amounts}
          </span>
        </div>
        {share === null ? null : <ShareBar share={share} label={amounts} />}
        {left === undefined && right === undefined ? null : (
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {left === undefined ? null : <span>{left}</span>}
            {right === undefined ? null : <span data-slot="account-envelope-key">{right}</span>}
          </div>
        )}
        {note === undefined ? null : <p className="text-xs text-muted-foreground">{note}</p>}
        {missingOpening === undefined ? null : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="text-sm text-soft-foreground">{missingOpening.text}</span>
            <Button variant="secondary" size="sm" onClick={missingOpening.onAction}>
              {missingOpening.actionLabel}
            </Button>
          </div>
        )}
      </div>
    </AccountPart>
  );
}
