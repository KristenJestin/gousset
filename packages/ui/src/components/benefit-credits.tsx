import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import { formatMoney } from "../lib/money";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { Icon } from "./icon";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** A credit with something left on it, in the order the issuer uses them. */
export type BenefitCredit = {
  id: string;
  /**
   * The day it was credited, already worded ("Dec 1, 2026"); for the opening balance, which is no
   * line, the page's words ("Balance when the account was added").
   */
  credited: string;
  /** What was credited. */
  amount: Money;
  /** What is left of it. */
  left: Money;
  /** Its expiry day, already worded ("Feb 28, 2027"); `null` when it does not expire. */
  expires: string | null;
  /** Its expiry day is past: still counted in the balance, until the issuer takes it back. */
  expired: boolean;
};

export type BenefitCreditsProps = {
  /** The credits with something left, in order of use: the first is the next one used. */
  credits: ReadonlyArray<BenefitCredit>;
  /** Spent beyond what the credits held: a warning line. */
  uncovered?: Money;
};

/** An amount of the table, as it is written there, never rolling. */
function Cell({ value, className }: { value: Money; className?: string }) {
  return (
    <td className={cn("p-2 text-right", className)}>
      <Amount value={value} size="sm" roll={false} />
    </td>
  );
}

/**
 * A benefit account's credits (#509; docs/prototypes/1.0/02-account.html, decision 6), in their
 * order of use, as dates and what is left of each: one table, the day credited, the amount, what
 * is left and its expiry ("Expired on Oct 31, still counted" once past), in a column from a tablet
 * up, under the day on a phone. When it
 * expires is said once in the first block, not on each row; no button per row: a credit's expiry
 * is set in the account's details. Spending beyond every credit is a warning line above.
 *
 * Motion: none.
 */
export function BenefitCredits({ credits, uncovered }: BenefitCreditsProps) {
  const messages = useUiMessages().accounts;
  const locale = usePageLanguage();

  return (
    <div data-slot="benefit-credits" className="flex flex-col gap-3">
      {uncovered === undefined ? null : (
        <p className="flex min-h-5 items-center gap-1.5 text-sm text-destructive">
          <Icon name="warning" size="sm" />
          {messages.creditsUncovered(formatMoney(uncovered, { locale }))}
        </p>
      )}
      {credits.length === 0 ? (
        <p className="flex h-10 items-center text-sm text-muted-foreground">
          {messages.creditsEmpty}
        </p>
      ) : (
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="p-2 text-left font-normal">
                {messages.creditsCredited}
              </th>
              <th scope="col" className="p-2 text-right font-normal">
                {messages.creditsAmount}
              </th>
              <th scope="col" className="p-2 text-right font-normal">
                {messages.creditsLeft}
              </th>
              <th scope="col" className="p-2 text-left font-normal max-sm:hidden">
                {messages.creditsExpiresColumn}
              </th>
            </tr>
          </thead>
          <tbody>
            {credits.map((credit) => {
              const expiry =
                credit.expires === null
                  ? messages.creditsNoExpiry
                  : credit.expired
                    ? messages.creditsExpiredOn(credit.expires)
                    : credit.expires;

              const tone = credit.expired ? "text-foreground" : "text-muted-foreground";

              return (
                <tr key={credit.id} data-slot="benefit-credit" className="border-t">
                  <td className="p-2">
                    {credit.credited}
                    {/* On a phone the column gives way: each credit's expiry under its day. */}
                    <span
                      data-slot="benefit-credit-expiry"
                      className={cn("block text-xs sm:hidden", tone)}
                    >
                      {credit.expires === null
                        ? messages.creditsNeverExpires
                        : credit.expired
                          ? expiry
                          : messages.creditsExpiresOn(credit.expires)}
                    </span>
                  </td>
                  <Cell value={credit.amount} />
                  <Cell value={credit.left} className="font-medium" />
                  <td className={cn("p-2 max-sm:hidden", tone)}>{expiry}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * `BenefitCredits` on its way: the head and `credits` rows, at the same heights, two lines a row on
 * a phone (the day, its expiry under it).
 */
export function BenefitCreditsSkeleton({ credits = 2 }: { credits?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        <div className="flex h-8 items-center gap-3">
          <Skeleton className="h-3 w-16" />
        </div>
        {Array.from({ length: credits }, (_, row) => (
          <div key={row} className="flex h-13 items-center gap-3 sm:h-9">
            <div className="flex shrink-0 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-3 w-28 sm:hidden" />
            </div>
            <Skeleton className="h-3.5 min-w-0 flex-1" />
            <Skeleton className="h-3.5 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
