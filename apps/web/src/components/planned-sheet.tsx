import { MAX_COUNT, MAX_EVERY } from "@gousset/core/planned-values";
import type { PlannedDeclaration, PlannedPayment, PlannedPreview } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { PlannedEditor } from "@gousset/ui/components/planned-editor";
import type {
  PlannedDraft,
  PlannedEditorErrors,
  PlannedPreviewView,
} from "@gousset/ui/components/planned-editor";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { notify } from "@gousset/ui/lib/notify";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { createPlanned, editPlanned } from "@/functions/planned";
import type { PlannedRefusalCode } from "@/functions/planned";
import { shortDay } from "@/lib/account-day";
import { categoryPath } from "@/lib/categories";
import { amountWords, weekdayDay, weekdayOf } from "@/lib/planned-words";
import { accountQueries } from "@/queries/accounts";
import { categoryQueries } from "@/queries/categories";
import { merchantQueries } from "@/queries/merchants";
import { invalidatePlanned, plannedQueries } from "@/queries/planned";
import type { PreviewSchedule } from "@/queries/planned";

/** A call that failed outright, as a refusal the sheet can say. */
const FAILED = { ok: false as const, code: "UNKNOWN" as const };

/** A failed call answers a refusal: the React Compiler has no `try` to handle in a component. */
function answerOf<Answer>(call: Promise<Answer>): Promise<Answer | typeof FAILED> {
  return call.then(
    (answer) => answer,
    () => FAILED,
  );
}

/** The field a refusal is said under, by its code; the form's foot for the others. */
function fieldOf(code: PlannedRefusalCode | "UNKNOWN"): keyof PlannedEditorErrors {
  switch (code) {
    case "name":
    case "name_taken":
      return "name";
    case "amount":
    case "currency":
      return "amount";
    case "tolerance":
      return "tolerance";
    case "amount_from":
    case "amount_from_unchanged":
      return "amountFrom";
    case "account":
      return "account";
    case "category":
      return "category";
    case "label_pattern":
      return "labelPattern";
    case "every":
      return "every";
    case "day_rule":
      return "dayRule";
    case "shift":
      return "shift";
    case "start":
      return "startsOn";
    case "end":
      return "end";
    default:
      return "form";
  }
}

/** A refusal in the page's words. */
function refusalMessage(code: PlannedRefusalCode | "UNKNOWN"): string {
  switch (code) {
    case "name":
      return m.plannedRefusalName();
    case "name_taken":
      return m.plannedRefusalNameTaken();
    case "amount":
      return m.plannedRefusalAmount();
    case "currency":
      return m.plannedRefusalCurrency();
    case "tolerance":
      return m.plannedRefusalTolerance();
    case "amount_from":
      return m.plannedRefusalAmountFrom();
    case "amount_from_unchanged":
      return m.plannedRefusalAmountFromUnchanged();
    case "account":
      return m.plannedRefusalAccount();
    case "category":
      return m.plannedRefusalCategory();
    case "label_pattern":
      return m.plannedRefusalLabelPattern();
    case "every":
      return m.plannedRefusalEvery();
    case "start":
      return m.plannedRefusalStart();
    case "end":
      return m.plannedRefusalEnd();
    case "SERIES_NOT_FOUND":
      return m.plannedRefusalSeries();
    case "NOT_FOUND":
      return m.plannedRefusalGone();
    default:
      return m.plannedRefusalOther();
  }
}

/** The draft a sheet opens with, from a declaration (a payment's, or a subscription's prefill). */
function draftOf(declared: PlannedDeclaration): PlannedDraft {
  const { tolerance } = declared;

  return {
    name: declared.name,
    kind: declared.kind,
    accountId: declared.accountId,
    amountMinor: declared.amountMinor,
    approximate: tolerance.kind !== "exact",
    toleranceBy: tolerance.kind === "amount" ? "amount" : "percent",
    tolerancePercent: tolerance.kind === "percent" ? String(tolerance.percent) : "5",
    toleranceMinor: tolerance.kind === "amount" ? tolerance.minor : null,
    amountFrom: null,
    categoryId: declared.categoryId,
    merchantId: declared.merchantId,
    labelPattern: declared.labelPattern ?? "",
    rhythm: declared.rhythm,
    every: String(declared.every),
    dayRule: declared.dayRule,
    shift: declared.shift,
    startsOn: declared.startsOn,
    ends: declared.endsOn === null ? (declared.count === null ? "never" : "count") : "on",
    endsOn: declared.endsOn,
    count: declared.count === null ? "" : String(declared.count),
  };
}

/** A payment as it was read, as its declaration. */
function declarationOf(payment: PlannedPayment): PlannedDeclaration {
  return {
    name: payment.name,
    accountId: payment.account.id,
    kind: payment.kind,
    amountMinor: payment.amount.minor,
    tolerance: payment.tolerance,
    categoryId: payment.category?.id ?? null,
    merchantId: payment.merchant?.id ?? null,
    labelPattern: payment.labelPattern,
    ...payment.schedule,
  };
}

/** A new one: nothing typed, monthly from today, on `accountId` when given. */
function blankDraft(today: string, accountId: string | null): PlannedDraft {
  return {
    name: "",
    kind: "expense",
    accountId,
    amountMinor: null,
    approximate: false,
    toleranceBy: "percent",
    tolerancePercent: "5",
    toleranceMinor: null,
    amountFrom: null,
    categoryId: null,
    merchantId: null,
    labelPattern: "",
    rhythm: "monthly",
    every: "1",
    dayRule: "start_day",
    shift: "none",
    startsOn: today,
    ends: "never",
    endsOn: null,
    count: "",
  };
}

/** A whole number typed, or none. */
function wholeOf(typed: string): number | null {
  const trimmed = typed.trim();

  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null;
}

/** The schedule the draft holds, or none while a field it needs is missing or not a number. */
function scheduleOf(draft: PlannedDraft): PreviewSchedule | null {
  const every = wholeOf(draft.every);
  const count = draft.ends === "count" ? wholeOf(draft.count) : null;

  if (
    every === null ||
    every < 1 ||
    every > MAX_EVERY ||
    draft.startsOn === null ||
    (draft.ends === "on" && (draft.endsOn === null || draft.endsOn < draft.startsOn)) ||
    (draft.ends === "count" && (count === null || count < 1 || count > MAX_COUNT))
  ) {
    return null;
  }

  return {
    rhythm: draft.rhythm,
    every,
    dayRule: draft.rhythm === "weekly" ? "start_day" : draft.dayRule,
    shift: draft.dayRule === "last_business_day" ? "none" : draft.shift,
    startsOn: draft.startsOn,
    endsOn: draft.ends === "on" ? draft.endsOn : null,
    count,
  };
}

/** What the sheet sends, or the field a missing value is said under. */
function inputOf(
  draft: PlannedDraft,
): { ok: true; declaration: PlannedDeclaration } | { ok: false; errors: PlannedEditorErrors } {
  const schedule = scheduleOf(draft);
  const percent = wholeOf(draft.tolerancePercent);

  if (draft.accountId === null) {
    return { ok: false, errors: { account: m.plannedRefusalAccount() } };
  }

  if (draft.amountMinor === null) {
    return { ok: false, errors: { amount: m.plannedRefusalAmount() } };
  }

  if (
    draft.approximate &&
    (draft.toleranceBy === "percent" ? percent === null : draft.toleranceMinor === null)
  ) {
    return { ok: false, errors: { tolerance: m.plannedRefusalTolerance() } };
  }

  if (schedule === null) {
    const every = wholeOf(draft.every);

    return every === null || every < 1 || every > MAX_EVERY
      ? { ok: false, errors: { every: m.plannedRefusalEvery() } }
      : draft.startsOn === null
        ? { ok: false, errors: { startsOn: m.plannedRefusalStart() } }
        : { ok: false, errors: { end: m.plannedRefusalEnd() } };
  }

  const tolerance: PlannedDeclaration["tolerance"] = !draft.approximate
    ? { kind: "exact" }
    : draft.toleranceBy === "percent"
      ? { kind: "percent", percent: percent ?? 0 }
      : { kind: "amount", minor: draft.toleranceMinor ?? 0 };

  return {
    ok: true,
    declaration: {
      ...schedule,
      name: draft.name,
      accountId: draft.accountId,
      kind: draft.kind,
      amountMinor: draft.amountMinor,
      tolerance,
      categoryId: draft.categoryId,
      merchantId: draft.merchantId,
      labelPattern:
        draft.merchantId === null && draft.labelPattern.trim() !== "" ? draft.labelPattern : null,
    },
  };
}

/** The preview as the editor shows it, in the page's words. */
function previewView(
  preview: PlannedPreview | null | undefined,
  draft: PlannedDraft,
  currency: string,
  locale: string,
  loading: boolean,
): PlannedPreviewView {
  if (preview === undefined) {
    return loading ? { state: "loading" } : { state: "none" };
  }

  if (preview === null) {
    return { state: "none" };
  }

  const percent = wholeOf(draft.tolerancePercent);

  const amount = amountWords(
    {
      kind: draft.kind,
      amount: { minor: draft.amountMinor ?? 0, currency },
      tolerance: !draft.approximate
        ? { kind: "exact" }
        : draft.toleranceBy === "percent"
          ? { kind: "percent", percent: percent ?? 0 }
          : { kind: "amount", minor: draft.toleranceMinor ?? 0 },
    },
    locale,
  );

  return {
    state: "known",
    rows: preview.next.map((each) => ({
      day: weekdayDay(each.dueOn, locale),
      note: each.businessDay
        ? undefined
        : each.dueOn === each.occursOn
          ? m.plannedPreviewStays({ weekday: weekdayOf(each.occursOn, locale) })
          : m.plannedPreviewMoved({ day: shortDay(each.occursOn, locale, each.occursOn) }),
      amount: draft.amountMinor === null ? "—" : amount,
    })),
    last:
      preview.last === null || preview.total === null
        ? undefined
        : m.plannedPreviewLast({
            day: shortDay(preview.last.dueOn, locale, ""),
            total: preview.total,
          }),
  };
}

/** The draft a sheet opens with, by what it opens on. */
function initialDraft(subject: PlannedSheetSubject): PlannedDraft {
  switch (subject.kind) {
    case "edit":
      return draftOf(declarationOf(subject.payment));
    case "subscription":
      return draftOf(subject.declaration);
    case "new":
      return blankDraft(subject.today, subject.accountId);
  }
}

/** What the sheet opens on: a payment to edit, a subscription's prefill, or a new one. */
export type PlannedSheetSubject =
  | { readonly kind: "edit"; readonly payment: PlannedPayment }
  | {
      readonly kind: "subscription";
      readonly declaration: PlannedDeclaration;
      readonly merchantId: string;
      readonly paidOn: string;
    }
  | { readonly kind: "new"; readonly today: string; readonly accountId: string | null };

export type PlannedSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: PlannedSheetSubject;
  /** Once accepted, as the sheet closes: the planned payment's id and name. */
  onSaved?: (saved: { id: string; name: string }) => void;
  /** Where focus goes once it closes, before what opened it (`Sheet`'s `finalFocus`). */
  finalFocus?: string;
};

/**
 * A planned payment in its side sheet (#282; docs/wireframes, screens 13 and 14): a new one, one
 * made from a detected subscription (#280, prefilled), or one of the user's to change. Its accounts
 * are the open ones; its categories those in use of its kind; the preview of its next occurrences
 * is read again as the rhythm is set. A refusal is said under its field; once accepted, the sheet
 * closes, the planned queries are read again and a toast says it.
 */
export function PlannedSheet({
  open,
  onOpenChange,
  subject,
  onSaved,
  finalFocus,
}: PlannedSheetProps) {
  const queryClient = useQueryClient();
  const locale = usePageLanguage();

  const [initial] = useState(() => initialDraft(subject));

  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState<PlannedEditorErrors>({});
  const { data: accounts } = useQuery(accountQueries.list());
  const { data: categories } = useQuery(categoryQueries.list());
  const { data: merchants = [] } = useQuery(merchantQueries.choices());
  const preview = useQuery(plannedQueries.preview(scheduleOf(draft)));

  const open_ = accounts?.groups.flatMap((group) => group.accounts) ?? [];
  const held = subject.kind === "edit" ? subject.payment.account : null;

  // The open accounts, and the one it is on already, closed since.
  const offered = [
    ...open_.map((each) => ({ id: each.id, name: each.name, currency: each.currency })),
    ...(held === null || open_.some((each) => each.id === held.id)
      ? []
      : [{ id: held.id, name: held.name, currency: held.currency }]),
  ];

  const currency = offered.find((each) => each.id === draft.accountId)?.currency ?? "EUR";

  const choicesOf = (kind: "expense" | "income") =>
    (categories?.[kind] ?? []).flatMap((top) =>
      top.archivedAt !== null
        ? []
        : [
            { id: top.id, name: top.name },
            ...top.children.flatMap((child) =>
              child.archivedAt === null
                ? [{ id: child.id, name: categoryPath({ name: child.name, parentName: top.name }) }]
                : [],
            ),
          ],
    );

  async function save(sent: PlannedDraft) {
    const input = inputOf(sent);

    if (!input.ok) {
      setErrors(input.errors);

      return;
    }

    const answer = await answerOf(
      subject.kind === "edit"
        ? editPlanned({
            data: {
              plannedId: subject.payment.id,
              declaration: input.declaration,
              amountFrom: sent.amountFrom,
            },
          })
        : createPlanned({
            data: {
              declaration: input.declaration,
              fromSubscription:
                subject.kind === "subscription"
                  ? { merchantId: subject.merchantId, paidOn: subject.paidOn }
                  : null,
            },
          }),
    );

    if (!answer.ok) {
      setErrors({ [fieldOf(answer.code)]: refusalMessage(answer.code) });

      return;
    }

    const name = input.declaration.name.trim();

    setErrors({});
    onOpenChange(false);
    notify.saved({
      description: subject.kind === "edit" ? m.plannedSaved({ name }) : m.plannedCreated({ name }),
    });
    await invalidatePlanned(queryClient);
    onSaved?.({ id: answer.id, name });
  }

  return (
    <PlannedEditor
      open={open}
      onOpenChange={onOpenChange}
      editing={subject.kind === "edit" ? subject.payment.name : null}
      initial={initial}
      accounts={offered}
      categories={{ expense: choicesOf("expense"), income: choicesOf("income") }}
      merchants={merchants.map((each) => ({ id: each.id, name: each.name }))}
      preview={previewView(preview.data, draft, currency, locale, preview.isFetching)}
      onDraftChange={(next) => {
        setDraft(next);
        setErrors({});
      }}
      onSave={save}
      errors={errors}
      finalFocus={finalFocus}
    />
  );
}
