import type { Meta, StoryObj } from "@storybook/react-vite";

import { FilterLinks } from "../lib/filter-links";
import type { RenderFilterLink } from "../lib/filter-links";
import { FilterAnchor, FilterLink } from "./filter-link";

/** What a page gives: a link to the same list with the filter added; here, a dead one. */
const render: RenderFilterLink = (_target, children, title) => (
  <FilterAnchor href="#lines" title={title}>
    {children}
  </FilterAnchor>
);

/**
 * A name a line shows (its merchant, category, account or subject) as a link to the lines that
 * share it (#415). `FilterAnchor` is its look, which the app turns into a router link; `FilterLink`
 * is what a component draws: the page's link when it gives links (`FilterLinks`), else the name
 * alone, so that a story or a preview shows plain text.
 *
 * The name reads as text and is underlined when pointed at or focused, with a 2 px focus ring; its
 * title says what it does ("Show only the lines of Riverside Bakery").
 *
 * Motion: none of its own; the underline comes at once.
 *
 * Don't: put it inside a button (a link in a button is invalid markup), or colour it as a link: it
 * is a name before it is one.
 */
const meta = {
  title: "Operations/FilterLink",
  component: FilterLink,
  args: {
    target: { kind: "merchant", id: "riverside-bakery", name: "Riverside Bakery" },
    children: "Riverside Bakery",
  },
  decorators: [
    (Story) => (
      <FilterLinks value={render}>
        <Story />
      </FilterLinks>
    ),
  ],
} satisfies Meta<typeof FilterLink>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A merchant's name, a link. */
export const Default: Story = {};

/** Without links from the page, the name alone. */
export const Plain: Story = {
  decorators: [
    (Story) => (
      <FilterLinks value={undefined}>
        <Story />
      </FilterLinks>
    ),
  ],
};
