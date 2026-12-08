import type { ReactNode } from "react";

import { AccountPart } from "./account-headline";

export type AccountQuestionProps = {
  /** What happened, already worded: "€1,200.00 was on it when it closed". */
  title: string;
  /** The question, already worded: "No transfer out of it was found. Did it go to one of…". */
  question: string;
  /** Its answers: the page's main action first (a `ButtonLink` or a `Button`), then the other. */
  answers: ReactNode;
};

/**
 * A question the first block of an account's page asks (#509; docs/prototypes/1.0/02-account.html,
 * decision 9): a closed account with money left on it says where it went, or asks, with its
 * answers; the first is the page's one primary action. No motion.
 */
export function AccountQuestion({ title, question, answers }: AccountQuestionProps) {
  return (
    <AccountPart label={title}>
      <div data-slot="account-question" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">{title}</span>
          <span className="text-sm text-soft-foreground">{question}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">{answers}</div>
      </div>
    </AccountPart>
  );
}
