import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

import { useUiMessages } from "../hooks/use-ui-messages";
import { tooltipClasses } from "../lib/overlay-classes";

/**
 * What a row of a list says in place of a category for a trade's cash line (#455: a purchase, a
 * sale, a dividend, a fee): "Investment", muted, named "Investment: counts in no month's figure",
 * which a tooltip also shows on hover and on keyboard focus. It is no category: no icon, no colour,
 * no filter. It opens nothing of its own: a press on it is the row's.
 *
 * Motion: none; the word is static, and comes and goes with its row. Its tooltip fades in 150 ms,
 * as every tooltip does, cut under reduced motion.
 */
export function InvestmentMark() {
  const messages = useUiMessages().operations;
  const label = messages.investmentMarkLabel;

  return (
    <Tooltip type="label">
      <TooltipTrigger
        aria-label={label}
        render={
          <span
            data-slot="investment-mark"
            role="img"
            tabIndex={0}
            className="flex shrink-0 rounded-sm text-muted-foreground"
          />
        }
      >
        {messages.investment}
      </TooltipTrigger>
      <TooltipContent className={tooltipClasses}>{label}</TooltipContent>
    </Tooltip>
  );
}
