import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

import { Button } from "./button";
import { CategoryIcon } from "./category-icon";
import { Icon } from "./icon";
import type { IconName, IconProps } from "./icon";

import "./icon-comparison.css";

type IconSize = NonNullable<IconProps["size"]>;

/**
 * The candidates for #299, by letter: the stroke on Tabler's 24-unit grid, and the line it gives
 * on screen at 14, 16, 20 and 24 px (`stroke × size / 24`). Each is applied to its cells by
 * `icon-comparison.css`.
 */
const VARIANTS = [
  {
    id: "a",
    letter: "A",
    heading: "A · Today: stroke 1.5",
    onScreen: "0.88 · 1 · 1.25 · 1.5 px",
  },
  {
    id: "b",
    letter: "B",
    heading: "B · Stroke 1.75",
    onScreen: "1.02 · 1.17 · 1.46 · 1.75 px",
  },
  {
    id: "c",
    letter: "C",
    heading: "C · Stroke 2",
    onScreen: "1.17 · 1.33 · 1.67 · 2 px",
  },
  {
    id: "d",
    letter: "D",
    heading: "D · 1.5 px at every size",
    onScreen: "1.5 px (stroke 2.57 · 2.25 · 1.8 · 1.5)",
  },
] as const;

/** Interface icons (a chevron, diagonals, a circle, a triangle, a gear) and category icons. */
const SAMPLE = [
  "next",
  "close",
  "search",
  "warning",
  "settings",
  "groceries",
  "housing",
  "subscriptions",
] as const satisfies ReadonlyArray<IconName>;

function Sample({ size }: { size: IconSize }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {SAMPLE.map((name) => (
        <Icon key={name} name={name} size={size} />
      ))}
    </span>
  );
}

type Row = { label: string; where: string; content: ReactNode };

const ROWS = [
  { label: "14 px (sm)", where: "Rows, chips, tabs", content: <Sample size="sm" /> },
  {
    label: "14 px, muted",
    where: "Chevrons, an operation's category, quiet marks",
    content: (
      <span className="flex text-muted-foreground">
        <Sample size="sm" />
      </span>
    ),
  },
  { label: "16 px (md)", where: "Beside text, buttons", content: <Sample size="md" /> },
  { label: "20 px (lg)", where: "Navigation, empty states", content: <Sample size="lg" /> },
  { label: "24 px (xl)", where: "Rare", content: <Sample size="xl" /> },
  {
    label: "Settings → Categories",
    where: "Tile 24 px, icon 14 px, a warning after the name",
    content: (
      <span className="flex flex-col gap-2 text-sm">
        <span className="flex items-center gap-3">
          <CategoryIcon icon="groceries" color="green" size="sm" />
          Groceries
          <span className="flex text-warning">
            <Icon name="warning" size="sm" />
          </span>
        </span>
        <span className="flex items-center gap-3">
          <CategoryIcon icon="housing" color="blue" size="sm" />
          Housing
        </span>
        <span className="flex items-center gap-3">
          <CategoryIcon icon="subscriptions" color="violet" size="sm" />
          Subscriptions
          <span className="flex text-warning">
            <Icon name="warning" size="sm" />
          </span>
        </span>
      </span>
    ),
  },
  {
    label: "Operations",
    where: "A bare category icon, 14 px, in its colour",
    content: (
      <span className="flex flex-col gap-2 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="flex text-palette-orange">
            <Icon name="restaurants" size="sm" />
          </span>
          Restaurants
        </span>
        <span className="flex items-center gap-1.5">
          <span className="flex text-palette-teal">
            <Icon name="transport" size="sm" />
          </span>
          Transport
        </span>
        <span className="flex items-center gap-1.5">
          <span className="flex text-palette-pink">
            <Icon name="shopping" size="sm" />
          </span>
          Shopping
        </span>
      </span>
    ),
  },
  {
    label: "Buttons",
    where: "16 px, and 14 px in a small one",
    content: (
      <span className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" icon="import">
          Import
        </Button>
        <Button variant="secondary" size="sm" icon="add">
          Add
        </Button>
      </span>
    ),
  },
  {
    label: "Navigation",
    where: "20 px beside the screen's name",
    content: (
      <span className="flex flex-col gap-1 text-sm">
        <span className="flex items-center gap-2 rounded-md bg-accent px-2 py-1.5 font-medium">
          <Icon name="operations" size="lg" />
          Operations
        </span>
        <span className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
          <Icon name="review" size="lg" />
          Review
        </span>
      </span>
    ),
  },
  {
    label: "Tiles",
    where: "32 px with 16, 40 px with 20 (a detail)",
    content: (
      <span className="flex items-center gap-3">
        <CategoryIcon icon="groceries" color="green" />
        <CategoryIcon icon="restaurants" color="orange" />
        <CategoryIcon icon="groceries" color="green" size="lg" />
        <CategoryIcon icon="restaurants" color="orange" size="lg" />
      </span>
    ),
  },
] satisfies ReadonlyArray<Row>;

/** One scheme's half of the board: a row per size or place, a column per variant. */
function SchemeBoard({ scheme }: { scheme: "light" | "dark" }) {
  return (
    <section
      data-color-scheme={scheme}
      className="flex flex-col gap-3 rounded-lg bg-background p-4 text-foreground"
    >
      <h2 className="text-base font-semibold">{scheme === "light" ? "Light" : "Dark"}</h2>
      <div className="flex flex-col rounded-lg border bg-card px-3">
        <div className="grid grid-cols-2 gap-2 py-3 lg:grid-cols-9">
          <span className="col-span-2 text-xs text-muted-foreground lg:col-span-1">Variant</span>
          {VARIANTS.map((variant) => (
            <span key={variant.id} className="flex flex-col lg:col-span-2">
              <span className="text-sm font-semibold">{variant.heading}</span>
              <span className="text-xs text-muted-foreground">{variant.onScreen}</span>
            </span>
          ))}
        </div>
        {ROWS.map((row) => (
          <div key={row.label} className="grid grid-cols-2 gap-2 border-t py-3 lg:grid-cols-9">
            <span className="col-span-2 flex flex-col lg:col-span-1">
              <span className="text-sm font-medium">{row.label}</span>
              <span className="text-xs text-muted-foreground">{row.where}</span>
            </span>
            {VARIANTS.map((variant) => (
              <span
                key={variant.id}
                data-icon-variant={variant.id}
                className="flex items-start gap-2 lg:col-span-2"
              >
                <span className="w-3 shrink-0 text-xs font-semibold">{variant.letter}</span>
                {row.content}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Both schemes, one above the other. */
function ComparisonBoard() {
  return (
    <div className="flex flex-col gap-6">
      <SchemeBoard scheme="light" />
      <SchemeBoard scheme="dark" />
    </div>
  );
}

/**
 * A study for #299 ("Icons look thin and blurry"), temporary: the same icons, in the places the
 * app draws them, at today's stroke and at three candidates, side by side in both schemes. The
 * maintainer picks a letter; the next change sets it in `globals.css` (`--icon-stroke`, and a
 * stroke per size for D), brings every text that says "stroke 1.5" in line (`docs/design.md`,
 * "Icons"; `icon.tsx`; `icon.stories.tsx`), and this board goes. Its screenshots, at 1× and 2×
 * device pixel ratio and at a phone's width, are `e2e/icon-comparison.e2e.ts`'s.
 *
 * Motion: none; nothing moves.
 *
 * Don't: read a variant's look from Storybook's zoom, which resamples it: compare at 100 %.
 */
const meta = {
  title: "Foundations/Icon comparison",
  component: ComparisonBoard,
} satisfies Meta<typeof ComparisonBoard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Board: Story = {};
