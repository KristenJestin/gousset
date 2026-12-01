import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { breakdownBars } from "../lib/money";
import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import {
  SubjectGroup,
  SubjectGroupItem,
  SubjectGroupOwn,
  SubjectGroupSkeleton,
} from "./subject-group";

const eur = (minor: number) => ({ minor, currency: "EUR" });

type Row = { id: string; name: string; detail?: string; minor: number; own?: boolean };

/** The issue's made-up group in 2026: a van bought in 2024, a hatchback sold in 2022. */
const VEHICLES: ReadonlyArray<Row> = [
  {
    id: "hatchback",
    name: "Old hatchback",
    detail: "nothing in 2026 · last expense Jun 2022",
    minor: 0,
  },
  { id: "van", name: "Van", minor: 81_600 },
];

/** The same all time. */
const VEHICLES_ALL_TIME: ReadonlyArray<Row> = [
  { id: "hatchback", name: "Old hatchback", minor: 45_000 },
  { id: "van", name: "Van", minor: 131_600 },
];

/** With expenses on the group alone, and an archived subject within it. */
const WITH_ITSELF: ReadonlyArray<Row> = [
  { id: "hatchback", name: "Old hatchback", detail: "archived", minor: 12_000 },
  { id: "van", name: "Van", minor: 81_600 },
  { id: "itself", name: "Vehicles itself", minor: 8_000, own: true },
];

function Group({
  rows = VEHICLES,
  label = "In this group",
  footnote,
}: {
  rows?: ReadonlyArray<Row>;
  label?: string;
  footnote?: string;
}) {
  const bars = breakdownBars(rows.map((row) => ({ amount: eur(row.minor) })));

  return (
    <SubjectGroup label={label} footnote={footnote}>
      {rows.map((row, index) => {
        const props = {
          name: row.name,
          detail: row.detail,
          amount: eur(row.minor),
          share: bars[index]?.width ?? 0,
        };

        return row.own === true ? (
          <SubjectGroupOwn key={row.id} {...props} />
        ) : (
          <SubjectGroupItem key={row.id} href={`#${row.id}`} {...props} />
        );
      })}
    </SubjectGroup>
  );
}

/**
 * A group's subjects (#300), at the head of its page before "By category": each subject within it,
 * what it is (archived, nothing this year and when its last expense was), a bar of its share and its
 * cost in the period; each row leads to its page. The expenses on the group alone come last
 * ("Vehicles itself"), leading nowhere; a footnote says when the rows' sum is not the group's.
 *
 * Loading: `SubjectGroupSkeleton`, rows of the same height.
 *
 * Motion: when the period changes the bars move to their new widths and the amounts roll to their
 * new values in 200 ms, ease-out, as "By category" does; a row's background shows on hover in
 * 150 ms. Cut under reduced motion.
 *
 * Don't: list a subject's own expenses here; they are in "Expenses".
 */
const meta = {
  title: "Subjects/SubjectGroup",
  component: Group,
} satisfies Meta<typeof Group>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Expenses on the group alone, an archived subject, an expense on two of them counted once. */
export const WithItself: Story = {
  args: {
    rows: WITH_ITSELF,
    footnote: "An expense on several of them counts once in Vehicles.",
  },
};

/** The group, a button switching between 2026 and all time. */
function PeriodSwitch() {
  const [all, setAll] = useState(false);

  return (
    <div className="flex flex-col items-start gap-3">
      <Button variant="secondary" onClick={() => setAll(!all)}>
        {all ? "Show 2026" : "Show all time"}
      </Button>
      <div className="w-full">
        <Group rows={all ? VEHICLES_ALL_TIME : VEHICLES} />
      </div>
    </div>
  );
}

/** Changing the period: the bars move and the amounts roll from one to the next. */
export const ChangingPeriod: Story = { render: () => <PeriodSwitch /> };

export const Loading: Story = { render: () => <SubjectGroupSkeleton /> };

export const French: Story = {
  render: () => (
    <InFrench>
      <Group
        label="Dans ce groupe"
        rows={[
          {
            id: "hatchback",
            name: "Old hatchback",
            detail: "rien en 2026 · dernière dépense juin 2022",
            minor: 0,
          },
          { id: "van", name: "Van", minor: 81_600 },
        ]}
      />
    </InFrench>
  ),
};

/** A phone: the name and what it is wrap over two lines beside the bar. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
