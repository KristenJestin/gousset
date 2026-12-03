import type { MonthFlag, MonthFlags } from "../month";

// Where the planned payments' flags go among the month's (#281). Pure and free of the database, so
// that the review's page merges them too.

/** The kinds of flags the planned ones come before: the benefit credits', then the imports'. */
const AFTER_PLANNED: ReadonlySet<MonthFlag["kind"]> = new Set(["expiring", "not-imported"]);

/**
 * The month's flags with the planned ones in their place: after the drifts and the subscriptions',
 * before the benefit credits and the accounts not imported.
 */
export function withPlannedFlags(flags: MonthFlags, planned: ReadonlyArray<MonthFlag>): MonthFlags {
  const at = flags.flags.findIndex((flag) => AFTER_PLANNED.has(flag.kind));
  const cut = at === -1 ? flags.flags.length : at;

  return {
    month: flags.month,
    flags: [...flags.flags.slice(0, cut), ...planned, ...flags.flags.slice(cut)],
  };
}
