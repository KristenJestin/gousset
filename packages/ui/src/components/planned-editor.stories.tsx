import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { PlannedEditor } from "./planned-editor";
import type { PlannedDraft, PlannedEditorErrors, PlannedPreviewView } from "./planned-editor";

const ACCOUNTS = [
  { id: "current", name: "Current account", currency: "EUR" },
  { id: "joint", name: "Joint account", currency: "EUR" },
];

const CATEGORIES = {
  expense: [
    { id: "housing", name: "Housing" },
    { id: "loan", name: "Housing › Loan" },
    { id: "insurance", name: "Insurance" },
  ],
  income: [{ id: "salary", name: "Salary" }],
};

const MERCHANTS = [
  { id: "harbor", name: "Harbor Savings" },
  { id: "mobileco", name: "Mobileco" },
  { id: "shieldline", name: "Shieldline" },
];

/** #277's invented "Home loan": 612.40 exact, monthly on the 10th, until 10 June 2045. */
const HOME_LOAN: PlannedDraft = {
  name: "Home loan",
  kind: "expense",
  accountId: "current",
  amountMinor: 61_240,
  approximate: false,
  toleranceBy: "percent",
  tolerancePercent: "5",
  toleranceMinor: null,
  amountFrom: null,
  categoryId: "loan",
  merchantId: "harbor",
  labelPattern: "",
  rhythm: "monthly",
  every: "1",
  dayRule: "start_day",
  shift: "none",
  startsOn: "2026-04-10",
  ends: "on",
  endsOn: "2045-06-10",
  count: "",
};

const HOME_LOAN_PREVIEW: PlannedPreviewView = {
  state: "known",
  rows: [
    { day: "Fri, Apr 10, 2026", amount: "€612.40" },
    { day: "Sun, May 10, 2026", note: "a Sunday: stays", amount: "€612.40" },
    { day: "Wed, Jun 10, 2026", amount: "€612.40" },
  ],
  last: "… the last on Jun 10, 2045 · 231 in all",
};

/** #277's invented salary: about 2,150.00 (±5 %), monthly on the last business day. */
const SALARY: PlannedDraft = {
  ...HOME_LOAN,
  name: "Salary - Example Corp",
  kind: "income",
  amountMinor: 215_000,
  approximate: true,
  categoryId: "salary",
  merchantId: null,
  dayRule: "last_business_day",
  startsOn: "2026-01-31",
  ends: "never",
  endsOn: null,
};

const SALARY_PREVIEW: PlannedPreviewView = {
  state: "known",
  rows: [
    { day: "Tue, Mar 31, 2026", amount: "about +€2,150.00 ±5%" },
    { day: "Thu, Apr 30, 2026", amount: "about +€2,150.00 ±5%" },
    { day: "Fri, May 29, 2026", note: "moved from May 31", amount: "about +€2,150.00 ±5%" },
  ],
};

type EditingProps = {
  editing: string | null;
  initial: PlannedDraft;
  preview: PlannedPreviewView;
  errors?: PlannedEditorErrors;
};

/** The sheet as a page holds it, open at first; Create says what was sent. */
function Editing({ editing, initial, preview, errors }: EditingProps) {
  const [open, setOpen] = useState(true);
  const [opened, setOpened] = useState(0);
  const [saved, setSaved] = useState<PlannedDraft>();

  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="secondary"
        onClick={() => {
          setOpened(opened + 1);
          setOpen(true);
        }}
      >
        Open the planned payment
      </Button>
      <p data-testid="saved" className="text-sm text-muted-foreground">
        {saved === undefined ? "Not saved" : `Saved: ${JSON.stringify(saved)}`}
      </p>
      <PlannedEditor
        key={opened}
        open={open}
        onOpenChange={setOpen}
        editing={editing}
        initial={initial}
        accounts={ACCOUNTS}
        categories={CATEGORIES}
        merchants={MERCHANTS}
        preview={preview}
        errors={errors}
        onSave={async (draft) => {
          await new Promise((resolve) => {
            setTimeout(resolve, 400);
          });
          setSaved(draft);
          setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * A planned payment in a side sheet (#282; docs/wireframes, screens 13 and 14; docs/design.md, "A
 * long form"): what is paid (its name, expense or income, the account, the amount exact or about
 * within a percentage or an amount, its category of that kind, its merchant, or a text its label
 * contains), when (every so many weeks, months or years, on which day, from when, until when, what a
 * weekend or a holiday does), and the next occurrences, which the page reads again as the rhythm is
 * set. A weekly one has no day of the month; the last business day moves no further.
 *
 * It opens on its name. While sent it stays open, its button busy; a refusal is said under the
 * field at fault.
 *
 * Motion: it slides in from the right in 300 ms, ease-out, and out in 200 ms; from the bottom on a
 * phone, its whole width; its backdrop fades in 200 ms. The preview's rows change in place, with no
 * motion of their own. Cut under reduced motion.
 *
 * Don't: save as the fields change; draw the preview in the page.
 */
const meta = {
  title: "Planned/PlannedEditor",
  component: Editing,
  args: { editing: null, initial: HOME_LOAN, preview: HOME_LOAN_PREVIEW },
} satisfies Meta<typeof Editing>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Creating the "Home loan": its next three tenths, then its last one and the count. */
export const Default: Story = {};

/** Editing the salary: an income, about ±5 %, on the last business day, never ending. */
export const Saved: Story = {
  args: { editing: "Salary - Example Corp", initial: SALARY, preview: SALARY_PREVIEW },
};

/**
 * Editing the "Internet - Netco" box (#449): 29.99 from 5 April 2026, the occurrences before it
 * keeping 24.99.
 */
export const AmountFrom: Story = {
  args: {
    editing: "Internet - Netco",
    initial: {
      ...HOME_LOAN,
      name: "Internet - Netco",
      amountMinor: 2999,
      amountFrom: "2026-04-05",
      categoryId: null,
      merchantId: null,
      labelPattern: "NETCO",
      startsOn: "2023-01-05",
      ends: "never",
      endsOn: null,
    },
  },
};

/** The name taken: refused under the field, the sheet staying open. */
export const Refused: Story = {
  args: { errors: { name: "A planned payment already has this name." } },
};

/** Nothing typed yet: no preview. */
export const Empty: Story = {
  args: {
    initial: { ...HOME_LOAN, name: "", amountMinor: null, ends: "never", endsOn: null },
    preview: { state: "none" },
  },
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Editing {...args} />
    </InFrench>
  ),
};

/** A phone: the same form risen from the bottom edge, its whole width. */
export const Phone: Story = {
  args: Saved.args,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
