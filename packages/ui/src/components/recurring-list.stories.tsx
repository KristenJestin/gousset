import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { MADE_UP_LOGO } from "../stories/made-up";
import { RecurringList, RecurringListSkeleton } from "./recurring-list";
import type { RecurringAction, RecurringGroup, RecurringRow } from "./recurring-list";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** A menu item that does nothing but say it was chosen. */
const stays = (label: string): RecurringAction => ({
  label,
  leaves: false,
  onSelect: () => Promise.resolve(true),
});

type Answered = (id: string) => RecurringAction;

/** What there is to heed of a row (#515), in place of its chip. */
const WARNINGS = new Map([
  ["streamly", "Up from €12.49"],
  ["news", "Stopped"],
]);

function warned(row: RecurringRow): RecurringRow {
  const warning = WARNINGS.get(row.id);

  return warning === undefined ? row : { ...row, chip: undefined, warning };
}

/** The rows of October 2026, their answers wired to `leave` and `refuse`. */
function groupsOf(rows: ReadonlySet<string>, leave: Answered, refuse: Answered, planned: boolean) {
  const subscriptions: ReadonlyArray<RecurringRow> = [
    {
      id: "gym",
      name: "Example Gym",
      avatar: { name: "Example Gym", color: "teal" },
      line: "Monthly · next 5 Nov.",
      amount: eur(2990),
      actions: [leave("gym"), stays("Paid in instalments…")],
    },
    {
      id: "streamly",
      name: "Streamly",
      avatar: { name: "Streamly", src: MADE_UP_LOGO },
      line: "Monthly · next 12 Nov.",
      amount: eur(1349),
      actions: [leave("streamly"), stays("Paid in instalments…")],
    },
    {
      id: "bakery",
      name: "Corner Bakery",
      avatar: { name: "Corner Bakery" },
      line: "Monthly · next 18 Nov.",
      amount: eur(2400),
      chip: "Not a plan",
      actions: [
        refuse("bakery"),
        stays("Paid in instalments…"),
        { ...leave("bakery"), label: "Take my answer back" },
      ],
    },
    {
      id: "news",
      name: "Newsdaily",
      avatar: { name: "Newsdaily", color: "blue" },
      line: "Expected 8 Oct., did not come",
      amount: eur(999),
      chip: "Stopped",
      actions: [leave("news"), stays("Paid in instalments…")],
    },
  ];

  const plans: ReadonlyArray<RecurringRow> = [
    {
      id: "shop",
      name: "Example Shop",
      avatar: { name: "Example Shop", color: "amber" },
      line: "3 of 4 paid · last one 5 Nov.",
      amount: eur(4972),
      chip: "Proposed",
      actions: [
        stays("Confirm, 4 instalments…"),
        { ...leave("shop"), label: "Not an instalment plan" },
      ],
    },
    {
      id: "homeware",
      name: "Homeware Co",
      avatar: { name: "Homeware Co" },
      line: "2 of 3 paid · last one 15 Nov.",
      amount: eur(12_000),
      actions: [stays("Change the count…"), { ...leave("homeware"), label: "Take my answer back" }],
    },
  ];

  // A subscription made planned (#280): it says what was paid, and has nothing to answer.
  const plannedRows: ReadonlyArray<RecurringRow> = [
    {
      id: "mobileco",
      name: "Mobileco",
      avatar: { name: "Mobileco", color: "violet" },
      line: "Monthly · 3 paid · next 1 Nov.",
      amount: eur(999),
      actions: [],
    },
  ];

  const groups: ReadonlyArray<RecurringGroup> = [
    {
      id: "subscriptions",
      title: "Subscriptions",
      emptyText: "No subscription this month.",
      rows: subscriptions.filter((row) => rows.has(row.id)),
    },
    ...(planned
      ? [
          {
            id: "planned",
            title: "Planned",
            emptyText: "No planned payment this month.",
            rows: plannedRows,
          },
        ]
      : []),
    {
      id: "plans",
      title: "Paid in instalments",
      emptyText: "No instalment plan this month.",
      rows: plans.filter((row) => rows.has(row.id)),
    },
  ];

  return groups;
}

const EVERY_ROW = new Set(["gym", "streamly", "bakery", "news", "shop", "homeware"]);

/** What a server takes to answer, 300 ms unless said. */
function later(ms = 300) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** An answer a server refuses, after 2 s, long enough to see its row gone: the row comes back. */
const refuse: Answered = () => ({
  label: "Not a subscription",
  leaves: true,
  onSelect: async () => {
    await later(2000);

    return false;
  },
});

/**
 * The list with its answers working: "Not a subscription", "Not an instalment plan" and "Take my
 * answer back" take the row away after 300 ms, as a server would; Corner Bakery's "Not a
 * subscription" is refused after 2 s, and its row comes back.
 */
function Answering({
  shown = EVERY_ROW,
  planned = false,
  warnings = false,
}: {
  shown?: ReadonlySet<string>;
  planned?: boolean;
  warnings?: boolean;
}) {
  const [rows, setRows] = useState(shown);

  const leave: Answered = (id) => ({
    label: "Not a subscription",
    leaves: true,
    onSelect: async () => {
      await later();
      setRows((before) => new Set([...before].filter((each) => each !== id)));

      return true;
    },
  });

  const groups = groupsOf(rows, leave, refuse, planned);

  return (
    <RecurringList
      groups={
        warnings ? groups.map((group) => ({ ...group, rows: group.rows.map(warned) })) : groups
      }
    />
  );
}

/**
 * The month's subscriptions and instalment plans in the review (#324, mockup A): the
 * subscriptions, then the plans apart, each row its merchant's face, its name and a chip, the line
 * the page writes, what one payment costs, and a menu ("Actions for Example Gym") of what the user
 * can say of it. The page words every text and runs every answer.
 *
 * Planned: a subscription made planned (#280) shows in a group of its own; a row with nothing to
 * answer has no menu.
 *
 * A subscription that stopped, or whose price rose, says so on the warning's fill (#515).
 *
 * Loading: `RecurringListSkeleton`, a group's title and three rows.
 *
 * Motion: an answer that takes a row out of its group folds it away (its height and opacity to 0,
 * 200 ms, ease-out); a row that comes into a group fades in (200 ms); the first paint does not
 * move. Cut under reduced motion.
 *
 * Don't: answer from the calendar; it stays read only.
 */
const meta = {
  title: "Money/Recurring list",
  component: Answering,
} satisfies Meta<typeof Answering>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };

/** No plan this month: the group says so. */
export const NoPlan: Story = {
  args: { shown: new Set(["gym", "streamly"]) },
};

/** A subscription made planned, in its own group, with no menu. */
export const Planned: Story = { args: { planned: true } };

/** A price that rose and a subscription that stopped (#515). */
export const Warnings: Story = { args: { warnings: true } };

export const Loading: Story = { render: () => <RecurringListSkeleton /> };
