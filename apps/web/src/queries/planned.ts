import { keepPreviousData, queryOptions } from "@tanstack/react-query";

import {
  getLinkableLines,
  getPlannedPayment,
  getPlannedPayments,
  getPlannedPreview,
} from "@/functions/planned";

import { plannedKeys } from "./planned-keys";

// Kept in `invalidate`, which loads no server function, so that it can be tested alone.
export { invalidatePlanned } from "./invalidate";

/** What the preview of a schedule being typed reads. */
export type PreviewSchedule = Parameters<typeof getPlannedPreview>[0]["data"];

/** The queries of the planned payments' screens and of their sheet. */
export const plannedQueries = {
  /** Every planned payment of the user's, with its next and its latest occurrence. */
  list: () => queryOptions({ queryKey: plannedKeys.list(), queryFn: () => getPlannedPayments() }),
  /** A planned payment's page; one the user does not have comes back as `{ ok: false, code }`. */
  detail: (plannedId: string) =>
    queryOptions({
      queryKey: plannedKeys.detail(plannedId),
      queryFn: () => getPlannedPayment({ data: { plannedId } }),
    }),
  /** The lines near the occurrence of `day` that may be linked to it, the nearest first. */
  linkable: (plannedId: string, day: string) =>
    queryOptions({
      queryKey: plannedKeys.linkable(plannedId, day),
      queryFn: () => getLinkableLines({ data: { plannedId, day } }),
    }),
  /**
   * The next occurrences of the schedule being typed; none asked while it is incomplete (`null`).
   * The last answer stays on screen while the next one loads.
   */
  preview: (schedule: PreviewSchedule | null) =>
    queryOptions({
      queryKey: plannedKeys.preview(
        schedule === null
          ? []
          : [
              schedule.rhythm,
              schedule.every,
              schedule.dayRule,
              schedule.shift,
              schedule.startsOn,
              schedule.endsOn,
              schedule.count,
            ],
      ),
      queryFn: () =>
        schedule === null ? Promise.resolve(null) : getPlannedPreview({ data: schedule }),
      enabled: schedule !== null,
      placeholderData: keepPreviousData,
    }),
};
