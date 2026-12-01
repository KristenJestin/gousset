import { useId, useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import type { CategoryChoice } from "./category-picker";
import { Combobox } from "./combobox";
import type { ChoiceItem } from "./select";

/** An operation a category takes the lines of (#194, #197): a loan's instalments, fees, interest. */
export type CategoryOperation = "loan" | "fee" | "interest";

/** Each operation's category, by id; null for none. */
export type OperationMarks = { [Operation in CategoryOperation]: string | null };

export type CategoryOperationsProps = {
  /** The kind's categories that can be chosen, top-level ones with their children, in order. */
  categories: ReadonlyArray<CategoryChoice>;
  /** Each operation's category, as saved. */
  marks: OperationMarks;
  /** Saves a choice: a category for the operation, or none (null). The block waits for it. */
  onChange: (operation: CategoryOperation, categoryId: string | null) => Promise<void>;
};

const OPERATIONS: ReadonlyArray<CategoryOperation> = ["loan", "fee", "interest"];

/** The value of the choice that stands for no category: a category's id is a UUID. */
const NONE = "none";

/** Between a parent's name and its child's, as the pickers write a child: "Food › Groceries". */
const PATH = " › ";

/**
 * Where the bank's operations go (#197; docs/wireframes, screen 10): at the head of a kind's
 * categories, one row per operation, a loan's instalments, the bank's fees and interest, each with
 * the category that takes its lines, or none, found by typing as `CategoryPicker` finds one.
 * Choosing saves at once: the choice shows while it is saved, then the saved one. From 768 px on,
 * each operation's name stands beside its picker; on a phone, above it.
 *
 * Motion: as `Combobox`, a picker's list fades and grows in 150 ms. Cut under reduced motion.
 */
export function CategoryOperations({ categories, marks, onChange }: CategoryOperationsProps) {
  const messages = useUiMessages().categoryOperations;
  const titleId = useId();
  // The choice being saved, shown in its row until the save ends.
  const [saving, setSaving] = useState<{ operation: CategoryOperation; value: string | null }>();

  const items: ReadonlyArray<ChoiceItem> = [
    { value: NONE, label: messages.none },
    ...categories.flatMap((category) => [
      {
        value: category.id,
        label: category.name,
        icon: category.icon ?? "other",
        iconColor: category.color ?? null,
      },
      ...(category.children ?? []).map((child) => ({
        value: child.id,
        label: `${category.name}${PATH}${child.name}`,
        icon: child.icon ?? "other",
        iconColor: child.color ?? null,
      })),
    ]),
  ];

  const choose = async (operation: CategoryOperation, value: string | null) => {
    setSaving({ operation, value });

    try {
      await onChange(operation, value);
    } finally {
      setSaving(undefined);
    }
  };

  return (
    <section
      aria-labelledby={titleId}
      data-slot="category-operations"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-semibold">
          {messages.title}
        </h3>
        <p className="text-sm text-muted-foreground">{messages.description}</p>
      </div>
      <div className="flex flex-col divide-y">
        {OPERATIONS.map((operation) => {
          const pending = saving?.operation === operation;
          const value = saving?.operation === operation ? saving.value : marks[operation];

          return (
            <div
              key={operation}
              data-slot="category-operation"
              className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0 md:flex-row md:items-center md:gap-3"
            >
              <span
                aria-hidden="true"
                data-slot="category-operation-name"
                className="text-sm font-medium md:w-44 md:shrink-0"
              >
                {messages.operations[operation]}
              </span>
              <div className="md:max-w-sm md:flex-1">
                <Combobox
                  label={messages.operations[operation]}
                  hideLabel
                  items={items}
                  value={value ?? NONE}
                  pending={pending}
                  disabled={saving !== undefined && !pending}
                  onValueChange={(next) => {
                    // Clearing the text chooses nothing: "None" is a choice of its own.
                    if (next === null) {
                      return;
                    }

                    const chosen = next === NONE ? null : next;

                    if (chosen !== marks[operation]) {
                      void choose(operation, chosen);
                    }
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
