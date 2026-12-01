import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { SubjectTree, SubjectTreeItem, SubjectTreeSkeleton, SubjectsLayout } from "./subject-tree";

type Row = {
  id: string;
  name: string;
  depth: number;
  figure: string;
  archived?: boolean;
  group?: string;
};

/** The made-up tree of screen 5: a house and what is inside it, a van, a trip, a dog. */
const SCREEN_ROWS: ReadonlyArray<Row> = [
  { id: "house", name: "House", depth: 0, figure: "€740/month in all", group: "group of 2" },
  { id: "shed", name: "Garden shed", depth: 1, figure: "€2,150/month" },
  { id: "kitchen", name: "Kitchen renovation", depth: 1, figure: "3 Mar. – 18 Apr. 2026" },
  { id: "van", name: "Van", depth: 0, figure: "€165/month" },
  { id: "alps", name: "Alps 2028", depth: 0, figure: "3–17 Jul. 2028" },
  { id: "dog", name: "Dog", depth: 0, figure: "€42/month", archived: true },
];

/**
 * Long names beside dated figures (#298): one that fits once the column widens, one inside it, and
 * one too long for any column, cut until hovered or focused.
 */
const LONG_ROWS: ReadonlyArray<Row> = [
  { id: "flat", name: "Flat", depth: 0, figure: "€1,240/month in all", group: "group of 1" },
  { id: "sale", name: "Sale of the flat", depth: 1, figure: "15 Jun – 31 Aug 2023" },
  { id: "moving", name: "Moving house", depth: 0, figure: "15 Jun – 31 Aug 2023" },
  {
    id: "attic",
    name: "Attic insulation and the new roof windows",
    depth: 0,
    figure: "3 Mar. – 18 Apr. 2026",
  },
  { id: "dog", name: "Dog", depth: 0, figure: "€42/month", archived: true },
];

/**
 * The issue's made-up group (#300): a van bought in 2024, a hatchback sold in 2022 that cost nothing
 * this year, and a group within the group.
 */
const GROUP_ROWS: ReadonlyArray<Row> = [
  { id: "alps", name: "Alps 2028", depth: 0, figure: "3–17 Jul. 2028" },
  { id: "vehicles", name: "Vehicles", depth: 0, figure: "€68/month in all", group: "group of 3" },
  { id: "bikes", name: "Bikes", depth: 1, figure: "€9/month in all", group: "group of 1" },
  { id: "cargo", name: "Cargo bike", depth: 2, figure: "€9/month" },
  { id: "hatchback", name: "Old hatchback", depth: 1, figure: "last Jun 2022" },
  { id: "van", name: "Van", depth: 1, figure: "€59/month" },
];

function Tree({
  current = "van",
  rows = SCREEN_ROWS,
}: {
  current?: string;
  rows?: ReadonlyArray<Row>;
}) {
  return (
    <SubjectTree
      label="Your subjects"
      action={
        <Button size="sm" icon="add">
          New
        </Button>
      }
    >
      {rows.map((row) => (
        <SubjectTreeItem
          key={row.id}
          href={`#${row.id}`}
          aria-current={row.id === current ? "page" : undefined}
          name={row.name}
          depth={row.depth}
          figure={row.figure}
          archived={row.archived}
          group={row.group}
        />
      ))}
    </SubjectTree>
  );
}

/**
 * The user's subjects as a tree (docs/wireframes, screen 5, block 1): each a link to its page, a
 * child indented under its parent, its cost per month at the end, or its dates for a dated one
 * ("Alps 2028"); an archived subject is marked, its name greyed. A subject that groups others (#300)
 * has a folder and its name in bold, its figure counts them "in all", and its subjects hang from a
 * line under it; one with nothing this year says when its last expense was ("last Jun 2022"). The
 * subject shown is the current link. The "New" button sits beside the heading. On a phone the tree
 * comes first, the page under it (`SubjectsLayout`).
 *
 * Loading: `SubjectTreeSkeleton`, the heading's place and rows of the same height.
 *
 * From 1024 px on, the column is as wide as its longest row, up to 320 px (384 px from 1280 px):
 * a name still too long is cut, and shows whole on two lines while its row is hovered or focused.
 * A figure always holds one line.
 *
 * Motion: a row's background shows on hover in 150 ms; cut under reduced motion. The column's width
 * and a name shown whole do not move.
 *
 * Don't: put a form in the tree; "New" opens the subject's sheet.
 */
const meta = {
  title: "Subjects/SubjectTree",
  component: Tree,
  args: { current: "van" },
} satisfies Meta<typeof Tree>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Beside a subject's page, as the screen lays them out. */
export const InTheScreen: Story = {
  render: (args) => (
    <SubjectsLayout tree={<Tree {...args} />}>
      <section className="rounded-xl border bg-card p-6 text-sm">Van’s page</section>
    </SubjectsLayout>
  ),
};

export const Loading: Story = { render: () => <SubjectTreeSkeleton /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Tree {...args} />
    </InFrench>
  ),
};

/** A phone: the tree, then the subject's page under it. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: (args) => (
    <SubjectsLayout tree={<Tree {...args} />}>
      <section className="rounded-xl border bg-card p-6 text-sm">Van’s page</section>
    </SubjectsLayout>
  ),
};

/** Long names beside dated figures, in the screen: the column widens to show them (#298). */
export const LongNames: Story = {
  args: { current: "moving" },
  render: (args) => (
    <SubjectsLayout tree={<Tree {...args} rows={LONG_ROWS} />}>
      <section className="rounded-xl border bg-card p-6 text-sm">Moving house’s page</section>
    </SubjectsLayout>
  ),
};

/** The same on a phone: the tree takes the width, the page under it. */
export const LongNamesOnPhone: Story = {
  ...LongNames,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Groups (#300): a folder, a bold name and a line under it; a group within a group. */
export const Groups: Story = {
  args: { current: "vehicles" },
  render: (args) => (
    <SubjectsLayout tree={<Tree {...args} rows={GROUP_ROWS} />}>
      <section className="rounded-xl border bg-card p-6 text-sm">Vehicles’ page</section>
    </SubjectsLayout>
  ),
};

/** The same on a phone. */
export const GroupsOnPhone: Story = {
  ...Groups,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
