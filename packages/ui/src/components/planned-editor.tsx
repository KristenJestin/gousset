import { useId, useState } from "react";
import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";
import { Combobox } from "./combobox";
import { DatePicker } from "./date-picker";
import { FormMessage } from "./form-message";
import { Loader } from "./loader";
import { MoneyField } from "./money-field";
import { SegmentedChoice } from "./segmented-choice";
import { Select } from "./select";
import { Sheet } from "./sheet";
import { TextField } from "./text-field";

/** How often: every so many weeks, months or years. */
export type PlannedRhythm = "weekly" | "monthly" | "yearly";

/** Which day of its month: the start's, the month's last, its last business day. */
export type PlannedDayRule = "start_day" | "last_day" | "last_business_day";

/** Where a day that is no business day goes: it stays, or moves before or after. */
export type PlannedShift = "none" | "before" | "after";

/** A planned payment as its sheet holds it; what is typed stays text until it is sent. */
export type PlannedDraft = {
  name: string;
  kind: "expense" | "income";
  accountId: string | null;
  /** In minor units of the account's currency; none while not typed. */
  amountMinor: number | null;
  /** About rather than exact: within a tolerance. */
  approximate: boolean;
  /** An approximate one's tolerance: a percentage of the amount, or an amount. */
  toleranceBy: "percent" | "amount";
  tolerancePercent: string;
  toleranceMinor: number | null;
  /**
   * Editing: the day the amount and the tolerance take effect (#449), the occurrences before it
   * keeping theirs; none: every occurrence of the latest amount takes them.
   */
  amountFrom: string | null;
  categoryId: string | null;
  merchantId: string | null;
  /** A text a line's label contains to pay it, read when no merchant is set; may be empty. */
  labelPattern: string;
  rhythm: PlannedRhythm;
  every: string;
  dayRule: PlannedDayRule;
  shift: PlannedShift;
  startsOn: string | null;
  ends: "never" | "on" | "count";
  endsOn: string | null;
  count: string;
};

/** A refusal said under the field at fault, or under the form. */
export type PlannedEditorErrors = {
  name?: string;
  account?: string;
  amount?: string;
  tolerance?: string;
  amountFrom?: string;
  category?: string;
  labelPattern?: string;
  every?: string;
  dayRule?: string;
  shift?: string;
  startsOn?: string;
  end?: string;
  form?: string;
};

/** One occurrence the preview lists, already worded by the page. */
export type PlannedPreviewRow = {
  /** Its day, with its weekday ("Fri. 10 Apr. 2026"). */
  day: string;
  /** What the weekend rule did, if anything ("a Sunday: stays"). */
  note?: string;
  /** Its amount, "about" when approximate. */
  amount: string;
};

/** The preview of the next occurrences, as the page last read it. */
export type PlannedPreviewView =
  | { state: "none" }
  | { state: "loading" }
  | {
      state: "known";
      rows: ReadonlyArray<PlannedPreviewRow>;
      /** When it ends: its last one and the count ("the last on 10 Jun. 2045 · 231 in all"). */
      last?: string;
    };

type Named = { id: string; name: string };

export type PlannedEditorProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The planned payment being edited, by its name; none for a new one. */
  editing: string | null;
  /** The draft it opens with. A new opening changes the editor's `key`. */
  initial: PlannedDraft;
  /** The accounts it may be paid from or into, each with its currency (the amount's). */
  accounts: ReadonlyArray<Named & { currency: string }>;
  /** The categories of each kind, by their paths ("Housing > Loan"). */
  categories: { expense: ReadonlyArray<Named>; income: ReadonlyArray<Named> };
  merchants: ReadonlyArray<Named>;
  preview: PlannedPreviewView;
  /** Each change of the draft, for the page to read the preview again. */
  onDraftChange?: (draft: PlannedDraft) => void;
  /** Sends the draft; the page says a refusal with `errors`, and closes the sheet once accepted. */
  onSave: (draft: PlannedDraft) => Promise<void>;
  errors?: PlannedEditorErrors;
  /** Where focus goes once it closes, before what opened it (`Sheet`'s `finalFocus`). */
  finalFocus?: string;
};

const NONE = "none";

/**
 * A planned payment, new or saved, in a side sheet (#282; docs/wireframes, screens 13 and 14;
 * docs/design.md, "A long form"), its fields in the order of a sentence: what is paid (its name,
 * expense or income, the account, the amount exact or about within a percentage or an amount, and
 * when editing the day that amount takes effect (none: every occurrence of the latest), its
 * category of that kind, its merchant or a text its label contains), then when (every so many
 * weeks, months or years, on which day, from when, until when, and what a weekend or a public
 * holiday does), then the next occurrences, redrawn as the rhythm is set. A weekly one has no day
 * of the month; the last business day moves no further. It opens on its name; while it is sent it
 * stays open, its button busy; a refusal is said under the field at fault.
 *
 * Motion: the sheet slides in from the right in 300 ms, ease-out, and out in 200 ms, ease-in; on a
 * phone it rises from the bottom edge, its whole width; its backdrop fades in 200 ms (`Sheet`). The
 * preview's rows have no motion of their own: they change in place. Cut under reduced motion.
 */
export function PlannedEditor(props: PlannedEditorProps) {
  const messages = useUiMessages().planned;
  const errors = props.errors ?? {};
  const [draft, setDraft] = useState<PlannedDraft>(props.initial);
  const [saving, setSaving] = useState(false);
  const account = props.accounts.find((each) => each.id === draft.accountId);
  const currency = account?.currency ?? "EUR";

  const change = (patch: Partial<PlannedDraft>) => {
    const next = { ...draft, ...patch };

    setDraft(next);
    props.onDraftChange?.(next);
  };

  const save = async () => {
    setSaving(true);

    try {
      await props.onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.editing ?? messages.newTitle}
      sending={saving}
      finalFocus={props.finalFocus}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      actions={
        <Button type="submit" loading={saving}>
          {props.editing === null ? messages.create : messages.save}
        </Button>
      }
    >
      <div data-slot="planned-editor" className="flex flex-col gap-6">
        <Section title={messages.what}>
          <TextField
            label={messages.name}
            value={draft.name}
            onChange={(event) => change({ name: event.target.value })}
            error={errors.name}
            required
            autoComplete="off"
          />
          <div className="flex flex-wrap items-end gap-3">
            <SegmentedChoice
              label={messages.kind}
              value={draft.kind}
              choices={[
                { value: "expense", label: messages.expense },
                { value: "income", label: messages.income },
              ]}
              // A category is of one kind: another kind's is dropped.
              onChange={(kind) => change({ kind, categoryId: null })}
            />
            <div className="min-w-40 flex-1">
              <Select
                label={messages.account}
                items={props.accounts.map((each) => ({ value: each.id, label: each.name }))}
                value={draft.accountId}
                onValueChange={(accountId) => change({ accountId })}
                error={errors.account}
                required
              />
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-36 flex-1">
              <MoneyField
                label={messages.amount}
                currency={currency}
                value={draft.amountMinor}
                onValueChange={(amountMinor) => change({ amountMinor })}
                error={errors.amount}
                required
              />
            </div>
            <SegmentedChoice
              label={messages.exactOrAbout}
              value={draft.approximate ? "about" : "exact"}
              choices={[
                { value: "exact", label: messages.exact },
                { value: "about", label: messages.about },
              ]}
              onChange={(chosen) => change({ approximate: chosen === "about" })}
            />
          </div>
          {draft.approximate ? (
            <div className="flex flex-wrap items-start gap-3" data-slot="planned-tolerance">
              <div className="w-40">
                <Select
                  label={messages.within}
                  items={[
                    { value: "percent", label: messages.withinPercent },
                    { value: "amount", label: messages.withinAmount },
                  ]}
                  value={draft.toleranceBy}
                  onValueChange={(by) =>
                    change({ toleranceBy: by === "amount" ? "amount" : "percent" })
                  }
                />
              </div>
              <div className="min-w-32 flex-1">
                {draft.toleranceBy === "percent" ? (
                  <TextField
                    label={messages.tolerancePercent}
                    inputMode="numeric"
                    value={draft.tolerancePercent}
                    onChange={(event) => change({ tolerancePercent: event.target.value })}
                    error={errors.tolerance}
                    autoComplete="off"
                  />
                ) : (
                  <MoneyField
                    label={messages.toleranceAmount}
                    currency={currency}
                    value={draft.toleranceMinor}
                    onValueChange={(toleranceMinor) => change({ toleranceMinor })}
                    error={errors.tolerance}
                  />
                )}
              </div>
            </div>
          ) : null}
          {props.editing === null ? null : (
            <DatePicker
              label={messages.amountFrom}
              description={messages.amountFromDescription}
              value={draft.amountFrom}
              onValueChange={(amountFrom) => change({ amountFrom })}
              error={errors.amountFrom}
            />
          )}
          <Select
            label={messages.category}
            items={[
              { value: NONE, label: messages.noCategory },
              ...props.categories[draft.kind].map((each) => ({ value: each.id, label: each.name })),
            ]}
            value={draft.categoryId ?? NONE}
            onValueChange={(value) =>
              change({ categoryId: value === NONE || value === null ? null : value })
            }
            error={errors.category}
          />
          <Combobox
            label={messages.merchant}
            placeholder={messages.noMerchant}
            items={props.merchants.map((each) => ({ value: each.id, label: each.name }))}
            value={draft.merchantId}
            onValueChange={(merchantId) => change({ merchantId })}
          />
          {draft.merchantId === null ? (
            <TextField
              label={messages.labelPattern}
              description={messages.labelPatternDescription}
              value={draft.labelPattern}
              onChange={(event) => change({ labelPattern: event.target.value })}
              error={errors.labelPattern}
              autoComplete="off"
            />
          ) : null}
        </Section>
        <Section title={messages.when}>
          <div className="flex flex-wrap items-start gap-3">
            <div className="w-24">
              <TextField
                label={messages.every}
                inputMode="numeric"
                value={draft.every}
                onChange={(event) => change({ every: event.target.value })}
                error={errors.every}
                required
                autoComplete="off"
              />
            </div>
            <div className="min-w-32 flex-1">
              <Select
                label={messages.unit}
                items={[
                  { value: "weekly", label: messages.weeks },
                  { value: "monthly", label: messages.months },
                  { value: "yearly", label: messages.years },
                ]}
                value={draft.rhythm}
                onValueChange={(value) => {
                  const rhythm = rhythmOf(value);

                  // A weekly one comes on its start's weekday: no other day rule.
                  change(rhythm === "weekly" ? { rhythm, dayRule: "start_day" } : { rhythm });
                }}
              />
            </div>
          </div>
          {draft.rhythm === "weekly" ? null : (
            <Select
              label={messages.on}
              items={[
                { value: "start_day", label: messages.onStartDay },
                { value: "last_day", label: messages.onLastDay },
                { value: "last_business_day", label: messages.onLastBusinessDay },
              ]}
              value={draft.dayRule}
              onValueChange={(value) => {
                const dayRule = dayRuleOf(value);

                // The last business day is one already: nothing to move.
                change(dayRule === "last_business_day" ? { dayRule, shift: "none" } : { dayRule });
              }}
              error={errors.dayRule}
            />
          )}
          <DatePicker
            label={messages.startsOn}
            value={draft.startsOn}
            onValueChange={(startsOn) => change({ startsOn })}
            error={errors.startsOn}
            required
          />
          <SegmentedChoice
            label={messages.ends}
            value={draft.ends}
            choices={[
              { value: "never", label: messages.endsNever },
              { value: "on", label: messages.endsOnDay },
              { value: "count", label: messages.endsAfter },
            ]}
            onChange={(ends) => change({ ends })}
          />
          {draft.ends === "on" ? (
            <DatePicker
              label={messages.endsOn}
              value={draft.endsOn}
              min={draft.startsOn ?? undefined}
              onValueChange={(endsOn) => change({ endsOn })}
              error={errors.end}
              required
            />
          ) : null}
          {draft.ends === "count" ? (
            <TextField
              label={messages.count}
              inputMode="numeric"
              value={draft.count}
              onChange={(event) => change({ count: event.target.value })}
              error={errors.end}
              required
              autoComplete="off"
            />
          ) : null}
          {draft.dayRule === "last_business_day" ? (
            <p className="text-sm text-muted-foreground">{messages.alreadyBusinessDay}</p>
          ) : (
            <Select
              label={messages.shift}
              items={[
                { value: "none", label: messages.shiftNone },
                { value: "before", label: messages.shiftBefore },
                { value: "after", label: messages.shiftAfter },
              ]}
              value={draft.shift}
              onValueChange={(value) => change({ shift: shiftOf(value) })}
              error={errors.shift}
            />
          )}
        </Section>
        <Section title={messages.next} description={messages.nextDescription}>
          <Preview preview={props.preview} />
        </Section>
        <FormMessage message={errors.form} />
      </div>
    </Sheet>
  );
}

function rhythmOf(value: string | null): PlannedRhythm {
  return value === "weekly" || value === "yearly" ? value : "monthly";
}

function dayRuleOf(value: string | null): PlannedDayRule {
  return value === "last_day" || value === "last_business_day" ? value : "start_day";
}

function shiftOf(value: string | null): PlannedShift {
  return value === "before" || value === "after" ? value : "none";
}

/** The next occurrences, each day with what the weekend rule did, then the last one when it ends. */
function Preview({ preview }: { preview: PlannedPreviewView }) {
  const ui = useUiMessages();

  switch (preview.state) {
    case "none":
      return <p className="text-sm text-muted-foreground">{ui.planned.previewNone}</p>;
    case "loading":
      return (
        <p className="flex h-5 items-center gap-2 text-sm text-muted-foreground">
          <Loader size="sm" />
          {ui.loading}
        </p>
      );
    case "known":
      return (
        <div className="flex flex-col gap-2">
          <ul
            aria-label={ui.planned.next}
            data-slot="planned-preview"
            className="flex flex-col divide-y rounded-lg border"
          >
            {preview.rows.map((row) => (
              <li
                key={row.day}
                className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm"
              >
                <span className="min-w-0">
                  <span className="text-foreground">{row.day}</span>
                  {row.note === undefined ? null : (
                    <span className="text-muted-foreground"> · {row.note}</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">{row.amount}</span>
              </li>
            ))}
          </ul>
          {preview.last === undefined ? null : (
            <p className="text-sm text-muted-foreground">{preview.last}</p>
          )}
        </div>
      );
  }
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id={id} className="text-sm font-semibold text-foreground">
          {title}
        </h3>
        {description === undefined ? null : (
          <p className="text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      {children}
    </section>
  );
}
