import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { PlannedOccurrences } from "./planned-occurrences";
import type { PlannedOccurrenceRow } from "./planned-occurrences";

const wait = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 600);
  });

const skip = (day: string) => [{ label: "Skip", name: `Skip ${day}`, onSelect: wait }];

/** #277's invented "Phone - Mobileco" on 20 March 2026, its next three on top. */
const PHONE: ReadonlyArray<PlannedOccurrenceRow> = [
  {
    id: "2026-06-01",
    day: "Jun 1",
    state: { label: "to come", tone: "neutral" },
    amount: "€9.99",
    actions: skip("Jun 1"),
  },
  {
    id: "2026-05-01",
    day: "May 1",
    state: { label: "to come", tone: "neutral" },
    amount: "€9.99",
    actions: skip("May 1"),
  },
  {
    id: "2026-04-01",
    day: "Apr 1",
    state: { label: "to come", tone: "neutral" },
    amount: "€9.99",
    actions: skip("Apr 1"),
  },
  {
    id: "2026-03-01",
    day: "Mar 1",
    state: { label: "late", tone: "error" },
    note: "nothing matched",
    amount: "€9.99",
    actions: [
      { label: "Link a line", name: "Link a line to Mar 1", onSelect: wait },
      ...skip("Mar 1"),
    ],
  },
  {
    id: "2026-02-01",
    day: "Feb 1",
    state: { label: "paid", tone: "done" },
    line: "PRLV MOBILECO 0226 · Feb 2",
    amount: "€9.99",
    actions: [{ label: "Unlink", name: "Unlink the line of Feb 1", onSelect: wait }],
  },
  {
    id: "2026-01-01",
    day: "Jan 1",
    state: { label: "changed", tone: "action" },
    note: "+€3.00",
    line: "PRLV MOBILECO 0126 · Jan 2",
    amount: "€12.99",
    actions: [{ label: "Unlink", name: "Unlink the line of Jan 1", onSelect: wait }],
  },
  {
    id: "2025-12-01",
    day: "Dec 1, 2025",
    state: { label: "skipped", tone: "undone" },
    amount: "€9.99",
    actions: [{ label: "Take back", name: "Take back the skip of Dec 1, 2025", onSelect: wait }],
  },
  {
    id: "2025-11-01",
    day: "Nov 1, 2025",
    state: { label: "paid", tone: "done" },
    line: "PRLV MOBILECO 1125 · Nov 3, 2025",
    amount: "€9.99",
    actions: [{ label: "Unlink", name: "Unlink the line of Nov 1, 2025", onSelect: wait }],
  },
];

/**
 * A planned payment's occurrences on its page (#282; docs/wireframes, screen 15), the latest
 * first, the next to come on top: each with its state, the line that paid it, its amount and what
 * can be done with it (Skip one to come or late, Link a line to a late one, Unlink a paid one, Take
 * back a skip). Past `shown` rows, the earlier ones wait behind "Show N earlier".
 *
 * Motion: none of its own; an action's button is busy while it is sent.
 */
const meta = {
  title: "Planned/PlannedOccurrences",
  component: PlannedOccurrences,
  args: { label: "Occurrences", rows: PHONE },
  decorators: [
    (Story) => (
      <div className="max-w-5xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PlannedOccurrences>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Six shown: the two earliest behind "Show 2 earlier". */
export const Earlier: Story = { args: { shown: 6 } };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <PlannedOccurrences {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
