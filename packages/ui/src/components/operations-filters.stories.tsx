import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { ACCOUNTS } from "../stories/made-up";
import { RULE_SUBJECTS } from "../stories/made-up-rules";
import { NO_OPERATIONS_FILTERS } from "../lib/operations";
import type { OperationsFilterValues } from "../lib/operations";
import { AppShell, NavLink, Page, TabLink } from "./app-shell";
import { ClearFilters, OperationsFilters } from "./operations-filters";

const ACCOUNT_CHOICES = ACCOUNTS.map((account) => ({ value: account.id, label: account.name }));

/** The user's subjects, in tree order, by their paths (#37). */
const SUBJECT_CHOICES = RULE_SUBJECTS.map((subject) => ({
  value: subject.id,
  label: subject.name,
}));

const SET: OperationsFilterValues = {
  search: "greenmarket",
  accountId: "current",
  subjectId: null,
  merchantId: null,
  categoryId: null,
  from: "2026-10-01",
  to: "2026-10-31",
  min: "20",
  max: "",
  toReview: true,
};

/** The bar holding its values, as the page would in its URL, and "Clear filters" under it. */
function Controlled({
  start,
  subjects,
  merchantName,
  categoryName,
}: {
  start: OperationsFilterValues;
  subjects?: ReadonlyArray<{ value: string; label: string }>;
  merchantName?: string;
  categoryName?: string;
}) {
  const [values, setValues] = useState(start);

  return (
    <div className="flex flex-col gap-3">
      <OperationsFilters
        values={values}
        onChange={setValues}
        accounts={ACCOUNT_CHOICES}
        subjects={subjects}
        merchantName={merchantName}
        categoryName={categoryName}
        count={1284}
      />
      <div className="flex h-8">
        <ClearFilters values={values} onChange={setValues} />
      </div>
    </div>
  );
}

/** The bar on its screen, in the app's frame: a window here is as wide as the app's (#494). */
function Screen({ title, start }: { title: string; start: OperationsFilterValues }) {
  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={<NavLink icon="operations" label={title} href="#operations" />}
      footer={null}
      tabBar={<TabLink icon="operations" label={title} href="#operations" />}
    >
      <Page title={title}>
        <Controlled start={start} subjects={SUBJECT_CHOICES} />
      </Page>
    </AppShell>
  );
}

/**
 * The operations' filters (screen 2, block 1), controlled: words to search in the labels, the
 * account ("All accounts" first), the subject once the user has one ("All subjects" first, each by
 * its path, #37), the period (each bound clearable), the amount's bounds as typed decimals (the page reads them, and gives an error to show when it cannot) and "To review only".
 * Each change goes to `onChange` at once: the page debounces the search before asking the server.
 * `ClearFilters` ("Clear filters", once any is set) goes on the count's line.
 *
 * From 1,024 px of bar, a 32 px row with no label above any field: each says what it is by its
 * placeholder or its value and keeps its name for screen readers; the amount is one pair, "Amount
 * min – max"; "To review only" is a toggle button, its border, tint and words violet once pressed.
 * Nothing is cut to fit (#494): the placeholder and the choices are whole, and the last filters go
 * to a second row when one cannot hold them.
 * Narrower, the search and a Filters button with how many filters are set, which opens them in a
 * sheet, labelled one under the other ("To review only" a checkbox there); its button shows the
 * lines.
 *
 * Motion: the toggle's colours move in 150 ms; its fields' own (a select's list and a calendar fade in 150 ms) and the sheet's (it
 * slides in from its edge, about 300 ms); cut under reduced motion.
 *
 * Don't: filter in the browser what the server pages, send a request at each keystroke, or put a
 * label or a hint above or under a field of the row: it breaks the row's line. Don't put a checkbox
 * inside a bordered pill: the box and the pill's border double the pressed state.
 */
const meta = {
  title: "Operations/OperationsFilters",
  component: OperationsFilters,
  args: { values: NO_OPERATIONS_FILTERS, onChange: () => undefined, accounts: ACCOUNT_CHOICES },
  render: (args) => <Controlled start={args.values} />,
} satisfies Meta<typeof OperationsFilters>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Nothing set: no "Clear filters", and "To review only" not pressed. */
export const Default: Story = {};

/** Every filter set, "To review only" pressed, and "Clear filters" to undo them. */
export const Set: Story = { args: { values: SET } };

/**
 * With subjects (#37): "Subject" beside the account, both narrower so that the search keeps its
 * room, and wider when their choice needs it (#494); a parent takes its children's expenses (the
 * page's).
 */
export const WithSubjects: Story = {
  args: { values: { ...SET, subjectId: "garden-shed" } },
  render: (args) => <Controlled start={args.values} subjects={SUBJECT_CHOICES} />,
};

/** A phone with subjects: the subject folds into the sheet, and counts on the Filters button. */
export const PhoneWithSubjects: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { values: { ...SET, subjectId: "van" } },
  render: (args) => <Controlled start={args.values} subjects={SUBJECT_CHOICES} />,
};

/**
 * A merchant and a category set by a click on a line (#415): a chip each under the bar, its kind and
 * name, with a button that removes it; "Clear filters" clears them with the others. No motion: a
 * chip comes and goes with its filter.
 */
export const WithMerchantAndCategory: Story = {
  args: {
    values: { ...NO_OPERATIONS_FILTERS, merchantId: "riverside-bakery", categoryId: "bakery" },
  },
  render: (args) => (
    <Controlled
      start={args.values}
      merchantName="Riverside Bakery"
      categoryName="Groceries › Bakery"
    />
  ),
};

/** The chips on a phone, under the search and the Filters button, which does not count them. */
export const PhoneWithMerchantAndCategory: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: {
    values: { ...NO_OPERATIONS_FILTERS, merchantId: "riverside-bakery", categoryId: "bakery" },
  },
  render: (args) => (
    <Controlled
      start={args.values}
      merchantName="Riverside Bakery"
      categoryName="Groceries › Bakery"
    />
  ),
};

/** A bound the page could not read, said under the row. */
export const AmountError: Story = {
  args: { values: { ...NO_OPERATIONS_FILTERS, min: "12.5.0" }, minError: "Type an amount: 12.50" },
  render: (args) => <OperationsFilters {...args} />,
};

export const French: Story = {
  args: { values: SET },
  render: (args) => (
    <InFrench>
      <Controlled start={args.values} />
    </InFrench>
  ),
};

/** A phone: the search and the Filters button, which says how many are set and opens the sheet. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { values: SET },
};

export const PhoneInFrench: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { values: SET },
  render: (args) => (
    <InFrench>
      <Controlled start={args.values} />
    </InFrench>
  ),
};

/**
 * On the screen (#494), nothing set, with subjects: the placeholder and each choice are whole. What
 * the row cannot hold goes to a second one.
 */
export const OnTheScreen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <Screen title="Operations" start={NO_OPERATIONS_FILTERS} />,
};

export const OnTheScreenFrench: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <InFrench>
      <Screen title="Opérations" start={NO_OPERATIONS_FILTERS} />
    </InFrench>
  ),
};

/** The same with an account chosen, whose name is whole too (#494). */
export const OnTheScreenChosen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <Screen title="Operations" start={{ ...NO_OPERATIONS_FILTERS, accountId: "current" }} />
  ),
};
