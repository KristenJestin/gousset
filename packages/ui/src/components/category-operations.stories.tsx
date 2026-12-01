import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import type { CategoryChoice } from "./category-picker";
import { CategoryOperations } from "./category-operations";
import type { OperationMarks } from "./category-operations";

const EXPENSES: ReadonlyArray<CategoryChoice> = [
  {
    id: "housing",
    name: "Housing",
    icon: "housing",
    color: "blue",
    children: [
      { id: "rent", name: "Rent", icon: "rent", color: "blue" },
      { id: "mortgage", name: "Mortgage", icon: "loan", color: "blue" },
    ],
  },
  {
    id: "fees",
    name: "Fees and taxes",
    icon: "fees",
    color: "olive",
    children: [
      { id: "bank-fees", name: "Bank fees", icon: "bank", color: "olive" },
      { id: "taxes", name: "Taxes", icon: "taxes", color: "olive" },
      { id: "loans", name: "Loans", icon: "loan", color: "olive" },
    ],
  },
  { id: "other", name: "Other", icon: "other", color: "grey" },
];

const MARKS: OperationMarks = { loan: "loans", fee: "bank-fees", interest: null };

/** The block, each choice saved after `delay` ms, the marks written under it. */
function Choosing({ initial, delay }: { initial: OperationMarks; delay: number }) {
  const [marks, setMarks] = useState(initial);

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <CategoryOperations
        categories={EXPENSES}
        marks={marks}
        onChange={async (operation, categoryId) => {
          await new Promise<void>((done) => {
            setTimeout(done, delay);
          });
          setMarks({ ...marks, [operation]: categoryId });
        }}
      />
      <p className="text-sm text-muted-foreground" data-testid="marks">
        Loans: {marks.loan ?? "none"}; fees: {marks.fee ?? "none"}; interest:{" "}
        {marks.interest ?? "none"}
      </p>
    </div>
  );
}

/**
 * Where the bank's operations go (#197; Settings › Categories, at the head of the expense and the
 * income tab): a loan's instalments, the bank's fees and interest, each with the category of the
 * tab's kind that takes the lines whose label says so, or "None". A category is found by typing, as
 * in `CategoryPicker`. Choosing saves at once: the picker says it is busy until the page has saved
 * it, the others wait. From 768 px on, each operation's name stands beside its picker; on a phone,
 * above it.
 *
 * Motion: a picker's list fades and grows in 150 ms, ease-out (`Combobox`). Cut under reduced
 * motion.
 *
 * Don't: offer archived categories or the other kind's: an archived category takes nothing new,
 * and a mark is of its kind.
 */
const meta = {
  title: "Categories/CategoryOperations",
  component: Choosing,
  args: { initial: MARKS, delay: 0 },
} satisfies Meta<typeof Choosing>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** No category takes anything yet. */
export const NoneMarked: Story = {
  args: { initial: { loan: null, fee: null, interest: null } },
};

/** A save that takes a while: the picker says it is busy. */
export const Saving: Story = { args: { delay: 2000 } };

export const French: Story = {
  render: () => (
    <InFrench>
      <div className="max-w-3xl">
        <CategoryOperations
          categories={[
            {
              id: "frais",
              name: "Frais et impôts",
              children: [
                { id: "frais-bancaires", name: "Frais bancaires" },
                { id: "prets", name: "Prêts" },
              ],
            },
            { id: "autre", name: "Autre" },
          ]}
          marks={{ loan: "prets", fee: "frais-bancaires", interest: null }}
          onChange={() => Promise.resolve()}
        />
      </div>
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
