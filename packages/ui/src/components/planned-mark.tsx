import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

import { useUiMessages } from "../hooks/use-ui-messages";
import { tooltipClasses } from "../lib/overlay-classes";
import { Icon } from "./icon";

export type PlannedMarkProps = {
  /** The planned payment's name. */
  payment: string;
  /** The day its occurrence was due, already worded ("Mar 1"). */
  day: string;
  /**
   * Paid with the amount changed: the gap ("+€53.40") and what was planned ("€2,150.00"), already
   * written; left out when the line paid what was planned.
   */
  change?: { gap: string; expected: string };
};

/**
 * What a row of a list says of a line that paid a planned payment's occurrence (#454): the icon of
 * planned payments, small and muted, named "Planned: Phone - Mobileco, Mar 1" (with "· +€53.40 on
 * €2,150.00" when the amount differs), which a tooltip also shows on hover and on keyboard focus.
 * It opens nothing of its own: a press on it is the row's.
 *
 * Motion: none; the mark is static, and comes and goes with its row. Its tooltip fades in 150 ms,
 * as every tooltip does, cut under reduced motion.
 */
export function PlannedMark({ payment, day, change }: PlannedMarkProps) {
  const messages = useUiMessages().planned;
  const said = messages.mark(payment, day);

  const label =
    change === undefined ? said : messages.markChanged(said, change.gap, change.expected);

  return (
    <Tooltip type="label">
      <TooltipTrigger
        aria-label={label}
        render={
          <span
            data-slot="planned-mark"
            role="img"
            tabIndex={0}
            className="flex shrink-0 rounded-sm text-muted-foreground"
          />
        }
      >
        <Icon name="planned" size="sm" />
      </TooltipTrigger>
      <TooltipContent className={tooltipClasses}>{label}</TooltipContent>
    </Tooltip>
  );
}
