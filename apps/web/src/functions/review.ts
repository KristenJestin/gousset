import {
  MAX_INSTALMENTS,
  acceptProposal,
  correctLine as correctCoreLine,
  monthPlanned,
  monthReview,
  monthSubscriptions,
  plannedInMonth,
  proposalKey,
  queuedLine,
  spendingDays,
  startingPoints,
  stillToComeOf,
  subscriptionCalendar,
} from "@gousset/core";
import type { LineNotClassifiable } from "@gousset/core";
import { createServerFn } from "@tanstack/react-start";
import { Effect, Schema } from "effect";

import { Month } from "@/lib/month";
import { LineId } from "@/lib/operations-search";
import { runCore } from "@/services";

import { CategoryId } from "./categories";
import { signedIn, slowedInDevelopment } from "./month";

/** The user's counts on the screens that work today: whether they have a line at all. */
export const getStartingPoints = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .handler(({ context }) => runCore(startingPoints(context.owner)));

/**
 * The month's review, every block at once (#32), in the user's currency, and what is still to come
 * as the Overview lists it (#508), from the planned payments' occurrences (#281) and the review's
 * detected payments (#34), each with the warning about it (#515): what the review's page draws on
 * its first paint. A month to come is refused; the page never asks for one.
 */
export const getMonthReview = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ month: Month })))
  .handler(({ data, context }) =>
    runCore(
      Effect.all(
        {
          review: monthReview(context.owner, data.month, context.currency),
          plannedMonth: plannedInMonth(context.owner, data.month, context.currency),
        },
        { concurrency: "unbounded" },
      ).pipe(
        // What is still to come (#508): planned, detected and the loans' instalments, each spent or
        // set aside, and what is left after them.
        Effect.map((read) => ({
          ...read,
          toCome: stillToComeOf(
            read.plannedMonth,
            read.review.recurring,
            [...read.review.flags.flags, ...read.plannedMonth.flags],
            read.review.summary.left,
            context.currency,
          ),
        })),
      ),
    ),
  );

/**
 * The month's recurring payments, as the planned payments' page draws them (#508): their calendar
 * (#34) with the planned payments' occurrences (#281), the subscriptions and instalment plans to
 * answer on (#324) and the planned expenses beside them (#280). A month to come is refused.
 */
export const getMonthRecurring = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ month: Month })))
  .handler(({ data, context }) =>
    runCore(
      Effect.all(
        {
          calendar: subscriptionCalendar(context.owner, data.month),
          plannedMonth: plannedInMonth(context.owner, data.month, context.currency),
          subscriptions: monthSubscriptions(context.owner, data.month),
          planned: monthPlanned(context.owner, data.month),
          // The most instalments a plan may have, which the count's field takes.
          mostInstalments: Effect.succeed(MAX_INSTALMENTS),
        },
        { concurrency: "unbounded" },
      ),
    ),
  );

/**
 * A row of "where the money goes", day by day against the month before, for its detail: a
 * category's id, a merchant's, or null for the merchants' row of none, or a subject's (#37).
 */
export const getSpendingDays = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        month: Month,
        by: Schema.Literals(["category", "merchant", "subject"]),
        id: Schema.NullOr(Schema.String),
      }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(spendingDays(context.owner, data.month, context.currency, data.by, data.id)),
  );

// The operations page's review mode (#35), on `@gousset/core`'s review queue, as the MCP door's
// `review` tool reads and changes it: a line to review with its proposal, accepted or corrected. A
// refusal comes back as a code the page translates; a failure of the server itself is thrown.

/**
 * Why a review was refused: the line is gone or reviewed meanwhile, its proposal changed since it
 * was shown, a held line is no longer held, the transfer or the refund proposed cannot be made any
 * more, no category was given for a line that needs one, or the category was refused.
 */
export type ReviewRefusalCode =
  | "LINE_NOT_FOUND"
  | "ALREADY_REVIEWED"
  | "PROPOSAL_CHANGED"
  | "NOT_HELD"
  | "CANNOT_PAIR"
  | "CANNOT_LINK"
  | "CATEGORY_REQUIRED"
  | "LINE_NOT_CLASSIFIABLE"
  | "LINE_PAYBACK_NOT_CLASSIFIABLE"
  | "CATEGORY_NOT_FOUND"
  | "CATEGORY_KIND_MISMATCH"
  | "CATEGORY_ARCHIVED";

const refused = (code: ReviewRefusalCode) => Effect.succeed({ ok: false as const, code });

/** The refusals accepting and correcting share, by the error's tag. */
const SHARED = {
  LineNotFound: () => refused("LINE_NOT_FOUND"),
  LineAlreadyReviewed: () => refused("ALREADY_REVIEWED"),
  NotHeld: () => refused("NOT_HELD"),
  // A line that pays back a subject (#217) is classified by it: said apart, naming the subject.
  LineNotClassifiable: (refusal: LineNotClassifiable) =>
    refused(
      refusal.reason === "payback" ? "LINE_PAYBACK_NOT_CLASSIFIABLE" : "LINE_NOT_CLASSIFIABLE",
    ),
  CategoryNotFound: () => refused("CATEGORY_NOT_FOUND"),
  CategoryKindMismatch: () => refused("CATEGORY_KIND_MISMATCH"),
  // The only refusal classifying meets: the category is archived.
  CategoryRefused: () => refused("CATEGORY_ARCHIVED"),
};

/** A proposal's key as the page was shown it (`proposalKey`: `transfer:<line>`, `category`…). */
const Seen = Schema.String.check(Schema.isMaxLength(64));

/**
 * One line to review with what Gousset proposes for it now, and that proposal's key, which
 * accepting gives back. A line the user does not have, or no longer to review, comes back as a code.
 */
export const getQueuedLine = createServerFn({ method: "GET" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ lineId: LineId })))
  .handler(({ data, context }) =>
    runCore(
      queuedLine(context.owner, data.lineId).pipe(
        Effect.map((queued) => ({
          ok: true as const,
          queued,
          key: proposalKey(queued.proposal),
        })),
        Effect.catchTags({
          LineNotFound: () => refused("LINE_NOT_FOUND"),
          LineAlreadyReviewed: () => refused("ALREADY_REVIEWED"),
        }),
      ),
    ),
  );

/**
 * Does what the line's proposal says (a held repeat discarded, the transfer paired, the refund
 * linked, the category kept as the user's choice), the line's review then done. `seen` is the key
 * of the proposal the page showed: one changed since is refused, and nothing is done.
 */
export const acceptLine = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(Schema.toStandardSchemaV1(Schema.Struct({ lineId: LineId, seen: Seen })))
  .handler(({ data, context }) =>
    runCore(
      acceptProposal(context.owner, data.lineId, data.seen).pipe(
        Effect.map((queued) => ({ ok: true as const, kind: queued.proposal.kind })),
        Effect.catchTags({
          ...SHARED,
          ProposalChanged: () => refused("PROPOSAL_CHANGED"),
          TransferRefused: () => refused("CANNOT_PAIR"),
          LinkRefused: () => refused("CANNOT_LINK"),
          CategoryRequired: () => refused("CATEGORY_REQUIRED"),
        }),
      ),
    ),
  );

/**
 * Says what the line is instead of its proposal, as the user's choice: in `categoryId` (a
 * transfer's line is then no transfer); a held repeat is kept, and without a category stays to
 * review, its category Gousset's guess. Answers the category it went in, `null` for none.
 */
export const correctLine = createServerFn({ method: "POST" })
  .middleware([signedIn, slowedInDevelopment])
  .validator(
    Schema.toStandardSchemaV1(
      Schema.Struct({ lineId: LineId, categoryId: Schema.optional(CategoryId) }),
    ),
  )
  .handler(({ data, context }) =>
    runCore(
      correctCoreLine(context.owner, data.lineId, { categoryId: data.categoryId }).pipe(
        Effect.map((corrected) => ({
          ok: true as const,
          kind: corrected.proposal.kind,
          category: corrected.category,
        })),
        Effect.catchTags({
          ...SHARED,
          CategoryRequired: () => refused("CATEGORY_REQUIRED"),
        }),
      ),
    ),
  );
