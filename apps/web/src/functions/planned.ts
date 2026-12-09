import {
  MAX_COUNT,
  MAX_EVERY,
  MAX_NAME,
  createPlannedPayment,
  deletePlannedPayment,
  editPlannedPayment,
  endPlannedPayment,
  linkOccurrence,
  linkableLines,
  makeSubscriptionPlanned,
  pausePlannedPayment,
  plannedDeletion,
  plannedPaymentPage,
  plannedPayments,
  previewPlanned,
  resumePlannedPayment,
  skipOccurrence,
  unlinkOccurrence,
} from "@gousset/core";
import type { PlannedPaymentRefused } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { runCore } from "@/services";

import { signedIn, slowedInDevelopment } from "./month";

// The planned payments' screens (#282; docs/wireframes, screens 12 to 17): the list, a payment's
// page, its sheet and its actions, through the core functions MCP's `planned` calls. A refusal
// comes back as a code the page says under the field at fault; a failure of the server is thrown.

/** Why a planned payment was refused, core's reason, or that it is gone. */
export type PlannedRefusalCode = PlannedPaymentRefused["reason"] | "NOT_FOUND" | "SERIES_NOT_FOUND";

const refused = (code: PlannedRefusalCode) => Effect.succeed({ ok: false as const, code });

const refusals = {
  PlannedPaymentRefused: (refusal: PlannedPaymentRefused) => refused(refusal.reason),
  PlannedPaymentNotFound: () => refused("NOT_FOUND"),
};

/** An ISO day, `YYYY-MM-DD`. */
const Day = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/),
);

/** An id as the page gives it; one that names none is not found. */
const Id = Schema.String.check(Schema.isMaxLength(100));

const Minor = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }));

const Tolerance = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("exact") }),
  Schema.Struct({
    kind: Schema.Literal("percent"),
    percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  }),
  Schema.Struct({ kind: Schema.Literal("amount"), minor: Minor }),
]);

const Rhythm = Schema.Literals(["weekly", "monthly", "yearly"]);

/** What the occurrences are computed from, as the sheet holds it. */
const ScheduleInput = Schema.Struct({
  rhythm: Rhythm,
  every: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_EVERY })),
  dayRule: Schema.Literals(["start_day", "last_day", "last_business_day"]),
  shift: Schema.Literals(["none", "before", "after"]),
  startsOn: Day,
  endsOn: Schema.NullOr(Day),
  count: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_COUNT }))),
});

/** A whole declaration, as the sheet sends it; core checks it again. */
const Declaration = Schema.Struct({
  ...ScheduleInput.fields,
  // Twice core's longest: past it, core's own refusal is said, and nothing larger reaches it.
  name: Schema.String.check(Schema.isMaxLength(MAX_NAME * 2)),
  accountId: Id,
  kind: Schema.Literals(["expense", "income"]),
  amountMinor: Minor,
  tolerance: Tolerance,
  categoryId: Schema.NullOr(Id),
  merchantId: Schema.NullOr(Id),
  labelPattern: Schema.NullOr(Schema.String.check(Schema.isMaxLength(MAX_NAME * 2))),
});

const ByIdInput = Schema.Struct({ plannedId: Id });

const OnDayInput = Schema.Struct({ plannedId: Id, day: Day });

/** The user's planned payments, each with its next occurrence and the latest one due. */
export const getPlannedPayments = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .handler(({ context }) => runCore(plannedPayments(context.owner)));

/** A planned payment's page: its figures and its occurrences; a code when it is gone. */
export const getPlannedPayment = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ByIdInput))
  .handler(({ data, context }) =>
    runCore(
      plannedPaymentPage(context.owner, data.plannedId).pipe(
        Effect.map((page) => ({ ok: true as const, page })),
        Effect.catchTags({ PlannedPaymentNotFound: () => refused("NOT_FOUND") }),
      ),
    ),
  );

/** The next occurrences of the schedule being typed, nothing kept. */
export const getPlannedPreview = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ScheduleInput))
  .handler(({ data, context }) =>
    runCore(previewPlanned(context.owner, { ...data, endedOn: null })),
  );

const CreateInput = Schema.Struct({
  declaration: Declaration,
  /** A subscription detected from history it is made from (#280): its merchant and a day paid. */
  fromSubscription: Schema.NullOr(Schema.Struct({ merchantId: Id, paidOn: Day })),
});

/** Keeps a new planned payment, made from a subscription when one is named; its id. */
export const createPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(CreateInput))
  .handler(({ data, context }) => {
    const { declaration, fromSubscription } = data;

    if (fromSubscription === null) {
      return runCore(
        createPlannedPayment(context.owner, declaration).pipe(
          Effect.map((id) => ({ ok: true as const, id })),
          Effect.catchTags({
            PlannedPaymentRefused: (refusal) => refused(refusal.reason),
          }),
        ),
      );
    }

    return runCore(
      makeSubscriptionPlanned(
        context.owner,
        fromSubscription.merchantId,
        fromSubscription.paidOn,
        declaration,
      ).pipe(
        Effect.map((planned) => ({ ok: true as const, id: planned.id })),
        Effect.catchTags({
          PlannedPaymentRefused: (refusal) => refused(refusal.reason),
          SubscriptionSeriesNotFound: () => refused("SERIES_NOT_FOUND"),
        }),
      ),
    );
  });

const EditInput = Schema.Struct({
  plannedId: Id,
  declaration: Declaration,
  /** The day its amount and tolerance take effect (#449); none: every occurrence of the latest. */
  amountFrom: Schema.NullOr(Day),
});

/**
 * Changes a planned payment: the whole declaration as the sheet holds it, checked again; its amount
 * from a day when one is given.
 */
export const editPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(EditInput))
  .handler(({ data, context }) =>
    runCore(
      editPlannedPayment(
        context.owner,
        data.plannedId,
        data.declaration,
        data.amountFrom ?? undefined,
      ).pipe(
        Effect.map((id) => ({ ok: true as const, id })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Pauses a planned payment from today. */
export const pausePlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ByIdInput))
  .handler(({ data, context }) =>
    runCore(
      pausePlannedPayment(context.owner, data.plannedId).pipe(
        Effect.map((since) => ({ ok: true as const, since })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Resumes a paused planned payment today: what the pause covered is skipped. */
export const resumePlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ByIdInput))
  .handler(({ data, context }) =>
    runCore(
      resumePlannedPayment(context.owner, data.plannedId).pipe(
        Effect.map((skipped) => ({ ok: true as const, skipped: skipped.length })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Ends a planned payment on a day: nothing after it, its past kept. */
export const endPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(OnDayInput))
  .handler(({ data, context }) =>
    runCore(
      endPlannedPayment(context.owner, data.plannedId, data.day).pipe(
        Effect.map(({ on }) => ({ ok: true as const, on })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** The lines deleting a planned payment frees, which its page names before it asks (#531). */
export const getPlannedDeletion = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ByIdInput))
  .handler(({ data, context }) =>
    runCore(
      plannedDeletion(context.owner, data.plannedId).pipe(
        Effect.map((deletion) => ({ ok: true as const, lines: deletion.lines.length })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Deletes a planned payment, active, paused or ended: its lines are freed, none changes (#531). */
export const deletePlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(ByIdInput))
  .handler(({ data, context }) =>
    runCore(
      deletePlannedPayment(context.owner, data.plannedId).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Skips the occurrence a day names, or takes the skip back. */
export const skipPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(Schema.Struct({ ...OnDayInput.fields, skip: Schema.Boolean })),
  )
  .handler(({ data, context }) =>
    runCore(
      skipOccurrence(context.owner, data.plannedId, data.day, data.skip).pipe(
        Effect.map((occurrence) => ({ ok: true as const, occursOn: occurrence.occursOn })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** The lines near an occurrence that "Link a line" offers, the nearest first. */
export const getLinkableLines = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(OnDayInput))
  .handler(({ data, context }) =>
    runCore(
      linkableLines(context.owner, data.plannedId, data.day).pipe(
        Effect.map(({ lines }) => ({ ok: true as const, lines })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Links a line by hand to the occurrence a day names. */
export const linkPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ ...OnDayInput.fields, lineId: Id })))
  .handler(({ data, context }) =>
    runCore(
      linkOccurrence(context.owner, data.plannedId, data.day, data.lineId).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags(refusals),
      ),
    ),
  );

/** Unlinks the line that paid the occurrence a day names; the matching never takes it again. */
export const unlinkPlanned = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(OnDayInput))
  .handler(({ data, context }) =>
    runCore(
      unlinkOccurrence(context.owner, data.plannedId, data.day).pipe(
        Effect.map(() => ({ ok: true as const })),
        Effect.catchTags(refusals),
      ),
    ),
  );
