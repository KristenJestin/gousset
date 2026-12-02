import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { LoanSchedule, LoanScheduleSkeleton } from "./loan-schedule";
import type { LoanInstalmentRow, LoanScheduleProps } from "./loan-schedule";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const MONTHS = [
  "Jan.",
  "Feb.",
  "Mar.",
  "Apr.",
  "May",
  "Jun.",
  "Jul.",
  "Aug.",
  "Sep.",
  "Oct.",
  "Nov.",
  "Dec.",
];

/**
 * The made-up loan of #286: 120,000.00 EUR borrowed, 640.00 EUR on the 10th, 25.00 EUR of
 * insurance, its interest going down by 0.60 EUR a month; 24 instalments from 10 Jan. 2026, the
 * first 11 due by the stories' day, the 10th paid by no line.
 */
function instalments(): ReadonlyArray<LoanInstalmentRow> {
  let left = 12_000_000;

  return Array.from({ length: 24 }, (_, index) => {
    const interest = 21_000 - index * 60;
    const capital = 64_000 - 2500 - interest;
    const year = 2026 + Math.floor(index / 12);

    left -= capital;

    return {
      dueOn: `${year}-${String((index % 12) + 1).padStart(2, "0")}-10`,
      day: `10 ${MONTHS[index % 12] ?? ""} ${year}`,
      instalment: eur(64_000),
      interest: eur(interest),
      insurance: eur(2500),
      capital: eur(capital),
      capitalLeft: eur(left),
      paidBy: index < 11 && index !== 9 ? "ECH PRET 0001234" : null,
      due: index < 11,
    };
  });
}

const FIGURES = [
  { label: "Borrowed", value: eur(12_000_000), line: "Over 24 instalments" },
  { label: "Capital left today", value: eur(11_551_200), line: "Repaid €4,488.00" },
  { label: "Interest paid", value: eur(227_700), line: "Over 11 instalments" },
  { label: "Insurance paid", value: eur(27_500), line: "Over 11 instalments" },
  { label: "Next instalment", value: eur(64_000), line: "10 Dec. 2026 · capital €411.60" },
];

const NOTE =
  "A line that pays an instalment is split: its interest and insurance spent, its capital set aside.";

/** The block with a counter of the presses on "Replace the schedule". */
function Replacing(props: Omit<LoanScheduleProps, "onReplace">) {
  const [pressed, setPressed] = useState(0);

  return (
    <div className="flex flex-col gap-2">
      <LoanSchedule {...props} onReplace={() => setPressed((count) => count + 1)} />
      <p data-testid="replaced">Replace pressed: {pressed}</p>
    </div>
  );
}

/**
 * A loan account's amortization schedule on its page (#286, mockup A): its span and the button
 * that replaces it, the summary, then the instalments folded around today, three on each side, a
 * table from 640 px and a list below. Each is paid by its line, past with no line matched, or to
 * come; a press shows the earlier, or the later, ones.
 *
 * Motion: none of its own; the rows unfolded are there at once.
 *
 * Loading: `LoanScheduleSkeleton`, its line, five figures and the rows.
 */
const meta = {
  title: "Accounts/LoanSchedule",
  component: Replacing,
  args: {
    summary: "24 instalments, 10 Jan. 2026 to 10 Dec. 2027",
    figures: FIGURES,
    instalments: instalments(),
    today: "Today, 30 Nov. 2026",
    note: NOTE,
    replaceLabel: "Replace the schedule",
  },
} satisfies Meta<typeof Replacing>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** A table whose last row wrote off a rounding gap: named under the table. */
export const WithRoundingGap: Story = {
  args: {
    writtenOff:
      "The bank wrote off €0.39 on 10 Dec. 2027: its last row closes the debt at 0.00, though the capital repaid falls short of what was borrowed by that rounding gap. No money moves for it.",
  },
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Every instalment to come: nothing folded before today. */
export const NothingDueYet: Story = {
  args: {
    instalments: instalments().map((row) => ({ ...row, due: false, paidBy: null })),
  },
};

export const Loading: Story = { render: () => <LoanScheduleSkeleton /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Replacing {...args} />
    </InFrench>
  ),
};
