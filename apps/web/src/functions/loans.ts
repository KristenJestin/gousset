import { MAX_SCHEDULE_TEXT, loanSchedule, readLoanSchedule, setLoanSchedule } from "@gousset/core";
import type { ScheduleRefused } from "@gousset/core";
import { AccountId } from "@gousset/core/account-values";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

// A loan's amortization schedule on its page (#286; docs/data-model.md, "A loan's schedule"): read,
// a pasted table or a bank's file read before it is kept, and kept. The MCP door's `accounts`
// `schedule` and `show` call the same logic.

/** Why a schedule was refused, for the page to say, with the row it names when it names one. */
export type ScheduleRefusal = {
  readonly ok: false;
  readonly code: "SCHEDULE_REFUSED";
  readonly reason: ScheduleRefused["reason"];
  readonly row: number | null;
  readonly detail: string | null;
};

const notFound = () => Effect.succeed({ ok: false as const, code: "ACCOUNT_NOT_FOUND" as const });

const scheduleRefused = (refusal: ScheduleRefused) =>
  Effect.succeed<ScheduleRefusal>({
    ok: false,
    code: "SCHEDULE_REFUSED",
    reason: refusal.reason,
    row: refusal.row ?? null,
    detail: refusal.detail ?? null,
  });

// Twice what the logic reads: a text past `MAX_SCHEDULE_TEXT` gets its refusal, said on the page,
// and nothing larger reaches it.
const ScheduleText = Schema.String.check(Schema.isMaxLength(MAX_SCHEDULE_TEXT * 2));

// `midLoan`: the user's word that the table starts mid-loan (#396), for one with no number column.
const ScheduleInput = Schema.Struct({
  accountId: AccountId,
  text: ScheduleText,
  midLoan: Schema.Boolean,
});

/** A loan's schedule as of today, or null with none; an account the user lacks as a code. */
export const getLoanSchedule = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ accountId: AccountId })))
  .handler(({ data, context }) =>
    runCore(
      loanSchedule(context.owner, data.accountId).pipe(
        Effect.map((schedule) => ({ ok: true as const, schedule })),
        Effect.catchTags({ AccountNotFound: notFound }),
      ),
    ),
  );

/** The bank's table read and checked, nothing kept: what the page shows before it is saved. */
export const readSchedule = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ScheduleInput))
  .handler(({ data, context }) =>
    runCore(
      readLoanSchedule(context.owner, data.accountId, data.text, data.midLoan).pipe(
        Effect.map((read) => ({ ok: true as const, read })),
        Effect.catchTags({ AccountNotFound: notFound, ScheduleRefused: scheduleRefused }),
      ),
    ),
  );

/**
 * Keeps the bank's table as the loan's schedule, in place of the one before: the lines paying its
 * instalments are split, and those it freed are named.
 */
export const saveSchedule = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ScheduleInput))
  .handler(({ data, context }) =>
    runCore(
      setLoanSchedule(context.owner, data.accountId, data.text, data.midLoan).pipe(
        Effect.map(({ schedule, freed }) => ({
          ok: true as const,
          count: schedule.instalments.length,
          freed,
        })),
        Effect.catchTags({ AccountNotFound: notFound, ScheduleRefused: scheduleRefused }),
      ),
    ),
  );
