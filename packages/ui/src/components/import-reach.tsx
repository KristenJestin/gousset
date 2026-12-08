import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { Icon } from "./icon";
import type { IconName } from "./icon";

export type ImportReachRow = {
  id: string;
  /** The account's name. */
  name: string;
  /** Its kind's icon: `bank`, `card`, `savings`… */
  icon: IconName;
  /**
   * How far it is imported, worded: "Dec 6", "nothing yet"; or what it asks for instead: "its
   * schedule", "by hand", in the quiet text.
   */
  reach: string;
  /** Its statements stop before today: the day on the warning's fill. */
  behind?: boolean;
  /** It asks for no statement (kept by its schedule or by hand): said quietly. */
  quiet?: boolean;
};

export type ImportReachProps = {
  /** What the list holds, for screen readers ("Your accounts, imported to"). */
  label: string;
  rows: ReadonlyArray<ImportReachRow>;
  /** Under the rows: the accounts closed this month, which ask for nothing more. */
  foot?: ReactNode;
};

/**
 * How far each account is imported (#510, decision 4), the Overview's status line opened: one row
 * per account, its kind's icon, its name and the last day its statements reach, those behind
 * first, their day on the warning's amber fill (one fact, one look); then the accounts that ask
 * for no statement, quiet. It draws no block: the page puts it in one, beside the files on a wide
 * screen and under them on a phone.
 *
 * Motion: none.
 */
export function ImportReach({ label, rows, foot }: ImportReachProps) {
  return (
    <div className="flex flex-col">
      <ul aria-label={label} data-slot="import-reach" className="flex flex-col">
        {rows.map((row) => (
          <li
            key={row.id}
            data-slot="import-reach-row"
            data-behind={row.behind === true ? true : undefined}
            className="flex min-h-11 items-center gap-3 border-b text-sm last:border-b-0"
          >
            <span className="flex shrink-0 text-muted-foreground">
              <Icon name={row.icon} />
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                row.behind === true && "font-medium text-foreground",
                row.quiet === true && "text-soft-foreground",
              )}
            >
              {row.name}
            </span>
            {row.behind === true ? (
              <span
                data-slot="warn-mark"
                className="shrink-0 rounded-sm bg-warning px-1.5 py-px font-medium text-warning-foreground tabular-nums"
              >
                {row.reach}
              </span>
            ) : (
              <span
                className={cn(
                  "shrink-0 tabular-nums",
                  row.quiet === true ? "text-xs text-muted-foreground" : "text-soft-foreground",
                )}
              >
                {row.reach}
              </span>
            )}
          </li>
        ))}
      </ul>
      {foot === undefined ? null : (
        <p data-slot="import-reach-foot" className="border-t pt-3 text-xs text-muted-foreground">
          {foot}
        </p>
      )}
    </div>
  );
}
