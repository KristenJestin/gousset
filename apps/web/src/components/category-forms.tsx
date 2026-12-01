import type { Benchmark, CategoryColorKey } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { Button } from "@gousset/ui/components/button";
import { CategoryPicker } from "@gousset/ui/components/category-picker";
import type { CategoryChoice } from "@gousset/ui/components/category-picker";
import { CategorySheet } from "@gousset/ui/components/category-sheet";
import type {
  CategoryDraft,
  CategoryKind,
  CategoryParent,
  CategorySheetErrors,
} from "@gousset/ui/components/category-sheet";
import { Dialog } from "@gousset/ui/components/dialog";
import { FormMessage } from "@gousset/ui/components/form-message";
import { MoneyField } from "@gousset/ui/components/money-field";
import { SegmentedChoice } from "@gousset/ui/components/segmented-choice";
import { Select } from "@gousset/ui/components/select";
import { useState } from "react";
import type { ReactNode } from "react";

import { categoryRefusalMessage } from "@/i18n/messages";
import { whileBusy } from "@/lib/while-busy";

/** What a change of the categories answers: done, or refused with a code (and the fallback). */
export type CategoryAnswer = { ok: true } | { ok: false; code: string; fallback?: string | null };

/** The value of the "Under" select that stands for the top level. */
const TOP = "top";

/** A dialog's controlled state, from the page. */
type Opened = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The refusals about the name typed, shown under its field; the others under the form. */
const NAME_REFUSALS: ReadonlySet<string> = new Set(["CATEGORY_NAME", "CATEGORY_NAME_TAKEN"]);

type Refusal = { code: string; message: string };

/**
 * One form in a dialog (docs/design.md, "Actions and forms"): its fields, Cancel and the submit
 * button, busy while the server answers; the dialog stays open while the form is sent. A refusal
 * about the name shows under its field, any other under the form. It closes once the change is
 * done.
 */
function CategoryDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  onSubmit,
  children,
}: Opened & {
  title: string;
  description?: string;
  submitLabel: string;
  /** Runs on submit; `undefined` when the form's own check stopped it. */
  onSubmit: () => Promise<CategoryAnswer | undefined>;
  /** The fields, given the refusal to show under the name field, if any. */
  children: (nameError: string | undefined) => ReactNode;
}) {
  const [refusal, setRefusal] = useState<Refusal>();
  const [busy, setBusy] = useState(false);

  async function submit() {
    const answer = await whileBusy(setBusy, onSubmit);

    if (answer === undefined) {
      return;
    }

    if (!answer.ok) {
      setRefusal({
        code: answer.code,
        message: categoryRefusalMessage(answer.code, answer.fallback),
      });

      return;
    }

    setRefusal(undefined);
    onOpenChange(false);
  }

  const onName = refusal !== undefined && NAME_REFUSALS.has(refusal.code);

  return (
    <Dialog
      title={title}
      description={description}
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) {
          return;
        }

        onOpenChange(next);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      }
    >
      {children(onName ? refusal.message : undefined)}
      <FormMessage message={onName ? undefined : refusal?.message} />
    </Dialog>
  );
}

/** A top-level category one may go under, with its colour, which a child without its own takes. */
type Parent = { id: string; name: string; color: CategoryColorKey | null };

/** "At the top level", then each top-level category one may go under. */
function parentItems(parents: ReadonlyArray<{ id: string; name: string }>) {
  return [
    { value: TOP, label: m.categoriesTopLevel() },
    ...parents.map((parent) => ({ value: parent.id, label: parent.name })),
  ];
}

/**
 * "Add a category" and "Edit Groceries" (#294): one sheet for a category's name, colour and icon,
 * and for a new one its kind and place, sent in one change. A refused name is said under its field,
 * any other refusal above the buttons; the sheet closes once the change is done. `key` it at the
 * call site by each opening, so that it starts afresh.
 */
export function CategoryForm({
  editing,
  initial,
  parents,
  onSave,
  ...opened
}: Opened & {
  /** The category edited, by its name; none for a new one. */
  editing: string | null;
  initial: CategoryDraft;
  /** The top-level categories in use of each kind. */
  parents: { [Kind in CategoryKind]: ReadonlyArray<CategoryParent> };
  onSave: (draft: CategoryDraft) => Promise<CategoryAnswer>;
}) {
  const [errors, setErrors] = useState<CategorySheetErrors>({});

  return (
    <CategorySheet
      {...opened}
      editing={editing}
      initial={initial}
      parents={parents}
      errors={errors}
      onSave={async (draft) => {
        const answer = await onSave(draft);

        if (!answer.ok) {
          const message = categoryRefusalMessage(answer.code, answer.fallback);

          setErrors(NAME_REFUSALS.has(answer.code) ? { name: message } : { form: message });

          return;
        }

        setErrors({});
        opened.onOpenChange(false);
      }}
    />
  );
}

/** "Move under…": the top level, or a top-level category of its kind. */
export function MoveCategoryDialog({
  name,
  parentId,
  parents,
  onMove,
  ...opened
}: Opened & {
  name: string;
  parentId: string | null;
  parents: ReadonlyArray<Parent>;
  onMove: (parentId: string | null) => Promise<CategoryAnswer>;
}) {
  const [parent, setParent] = useState(parentId ?? TOP);

  return (
    <CategoryDialog
      {...opened}
      title={m.categoriesMoveTitle({ name })}
      description={m.categoriesMoveDescription()}
      submitLabel={m.categoriesMoveSubmit()}
      onSubmit={() => onMove(parent === TOP ? null : parent)}
    >
      {() => (
        <Select
          label={m.categoriesFieldParent()}
          items={parentItems(parents)}
          value={parent}
          onValueChange={(value) => setParent(value ?? TOP)}
          required
        />
      )}
    </CategoryDialog>
  );
}

/** "Merge with…": the category of its kind its lines go to. */
export function MergeCategoryDialog({
  name,
  targets,
  onMerge,
  ...opened
}: Opened & {
  name: string;
  targets: ReadonlyArray<CategoryChoice>;
  onMerge: (intoId: string) => Promise<CategoryAnswer>;
}) {
  const [into, setInto] = useState<string | null>(null);

  return (
    <CategoryDialog
      {...opened}
      title={m.categoriesMergeTitle({ name })}
      description={m.categoriesMergeDescription()}
      submitLabel={m.categoriesMergeSubmit()}
      onSubmit={async () => (into === null ? undefined : onMerge(into))}
    >
      {() => (
        <CategoryPicker
          label={m.categoriesMergeInto()}
          placeholder={m.categoriesSearch()}
          categories={targets}
          value={into}
          onValueChange={setInto}
          required
        />
      )}
    </CategoryDialog>
  );
}

type BenchmarkMode = Benchmark["mode"];

/** "Benchmark": automatic (the six-month average), an amount set in `currency`, or none. */
export function BenchmarkDialog({
  name,
  benchmark,
  currency,
  onSave,
  ...opened
}: Opened & {
  name: string;
  benchmark: Benchmark;
  /** The user's currency, the one a set amount is in. */
  currency: string;
  onSave: (benchmark: Benchmark) => Promise<CategoryAnswer>;
}) {
  const [mode, setMode] = useState<BenchmarkMode>(benchmark.mode);

  const [minor, setMinor] = useState<number | null>(
    benchmark.mode === "fixed" ? benchmark.minor : null,
  );

  const [invalid, setInvalid] = useState(false);

  async function save(): Promise<CategoryAnswer | undefined> {
    if (mode !== "fixed") {
      return onSave({ mode });
    }

    if (minor === null || minor < 0) {
      setInvalid(true);

      return undefined;
    }

    return onSave({ mode, minor });
  }

  return (
    <CategoryDialog
      {...opened}
      title={m.categoriesBenchmarkTitle({ name })}
      description={m.categoriesBenchmarkDescription()}
      submitLabel={m.categoriesBenchmarkSubmit()}
      onSubmit={save}
    >
      {() => (
        <>
          <SegmentedChoice
            label={m.categoriesBenchmark()}
            value={mode}
            choices={[
              { value: "automatic", label: m.categoriesBenchmarkAutomatic() },
              { value: "fixed", label: m.categoriesBenchmarkFixed() },
              { value: "none", label: m.categoriesBenchmarkNone() },
            ]}
            onChange={setMode}
          />
          {mode === "fixed" ? (
            <MoneyField
              label={m.categoriesBenchmarkAmount()}
              currency={currency}
              defaultValue={minor}
              error={invalid ? m.categoriesBenchmarkAmountInvalid() : undefined}
              onValueChange={(value) => {
                setInvalid(false);
                setMinor(value);
              }}
              required
            />
          ) : null}
        </>
      )}
    </CategoryDialog>
  );
}
