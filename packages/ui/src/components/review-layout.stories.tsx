import type { Meta, StoryObj } from "@storybook/react-vite";

import { Count } from "./amount";
import { Block } from "./data-block";
import { CountChip, ReviewCell, ReviewColumn, ReviewGrid, ReviewStatus } from "./review-layout";
import { TextLink } from "./text-link";

function Placeholder({ title, lines }: { title: string; lines: number }) {
  return (
    <Block title={title}>
      <ul className="flex flex-col divide-y text-sm text-muted-foreground">
        {Array.from({ length: lines }, (_, index) => (
          <li key={index} className="flex h-10 items-center">
            Row {index + 1}
          </li>
        ))}
      </ul>
    </Block>
  );
}

/**
 * The monthly review's pieces (#508): the status line under the page's title (the day, the
 * statements behind on the warning's fill, the link to import, and the made-up notice), and its
 * blocks in two columns of matching weight (3:2) from 1024 px; one column below, in the phone's
 * order: to review, still to come, where the money went, money in.
 *
 * Motion: none of their own.
 */
const meta = {
  title: "Layout/Review layout",
  component: ReviewGrid,
  args: { children: null },
  render: () => (
    <div className="flex max-w-6xl flex-col gap-6">
      <ReviewStatus
        day="Day 7 of 31"
        imports={{
          text: "2 of 5 accounts imported to Dec 7",
          behind: true,
          rest: "Deferred card to Dec 6, Livret A and Northbank PEA to Nov 30",
        }}
        action={<TextLink href="#import">Import</TextLink>}
        notice="Made-up data: every account, line and amount here is invented."
      />
      <ReviewGrid>
        <ReviewColumn column="main">
          <ReviewCell order={1}>
            <Block
              title="To review"
              aside="in December"
              badge={
                <CountChip>
                  <Count value={4} locale="en" />
                </CountChip>
              }
            >
              <p className="flex h-10 items-center text-sm text-muted-foreground">Lines</p>
            </Block>
          </ReviewCell>
          <ReviewCell order={3}>
            <Placeholder title="Where the money went" lines={5} />
          </ReviewCell>
        </ReviewColumn>
        <ReviewColumn column="side">
          <ReviewCell order={2}>
            <Placeholder title="Still to come" lines={6} />
          </ReviewCell>
          <ReviewCell order={4}>
            <Placeholder title="Money in" lines={2} />
          </ReviewCell>
        </ReviewColumn>
      </ReviewGrid>
    </div>
  ),
} satisfies Meta<typeof ReviewGrid>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};

/** On a phone: one column, to review first, then still to come. */
export const Phone: Story = { globals: { viewport: { value: "mobile1", isRotated: false } } };

/** Every statement imported: the line says it plainly, with no fill. */
export const AllImported: Story = {
  render: () => (
    <ReviewStatus
      day="Day 7 of 31"
      imports={{ text: "5 of 5 accounts imported to Dec 7", behind: false }}
    />
  ),
};

/** Benefit credits that expire this month or the next, each on the warning's fill (#515). */
export const ExpiringCredits: Story = {
  render: () => (
    <ReviewStatus
      day="Day 7 of 31"
      imports={{ text: "5 of 5 accounts imported to Dec 7", behind: false }}
      warnings={["€42.00 on MealCard expires Dec 31", "€15.00 on GiftCard expires Jan 15"]}
      action={<TextLink href="#import">Import</TextLink>}
    />
  ),
};
