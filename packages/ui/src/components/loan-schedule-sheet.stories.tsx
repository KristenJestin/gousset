import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { LoanScheduleSheet } from "./loan-schedule-sheet";
import type { LoanRead } from "./loan-schedule-sheet";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/** The bank's table as it is copied from its site: tabs between the columns. */
const PASTED = [
  "No.\tDate\tInstalment\tInterest\tInsurance\tCapital\tCapital left",
  "1\t10/01/2026\t640.00\t210.00\t25.00\t405.00\t119,595.00",
  "2\t10/02/2026\t640.00\t209.40\t25.00\t405.60\t119,189.40",
  "3\t10/03/2026\t640.00\t208.80\t25.00\t406.20\t118,783.20",
].join("\n");

const TOTALS =
  "Borrowed €120,000.00 · interest €27,600.00 · insurance €6,000.00 in all · every row adds up";

const HELP =
  "Copy the amortization table from the bank's site or its PDF and paste it here, or drop the CSV file the bank gives.";

const READ: LoanRead = {
  head: "240 instalments read, 10 Jan. 2026 to 10 Dec. 2045",
  totals: TOTALS,
  rows: [
    {
      dueOn: "2026-01-10",
      day: "10 Jan. 2026",
      interest: eur(21_000),
      insurance: eur(2500),
      capital: eur(40_500),
      capitalLeft: eur(11_959_500),
    },
    {
      dueOn: "2026-02-10",
      day: "10 Feb. 2026",
      interest: eur(20_940),
      insurance: eur(2500),
      capital: eur(40_560),
      capitalLeft: eur(11_918_940),
    },
    {
      dueOn: "2026-03-10",
      day: "10 Mar. 2026",
      interest: eur(20_880),
      insurance: eur(2500),
      capital: eur(40_620),
      capitalLeft: eur(11_878_320),
    },
  ],
  more: "And 237 more rows.",
};

/** A table that starts mid-loan (#396): its first capital is no borrowed amount. */
const MID_LOAN: LoanRead = {
  ...READ,
  head: "2 instalments read, 5 Sep. 2026 to 5 Oct. 2026",
  totals:
    "Capital left on 5 Aug. 2026 €132,720.14 · interest €752.27 · insurance €84.00 in all · every row adds up",
  rows: [],
  more: undefined,
};

const WRITTEN_OFF =
  "The bank wrote off €0.39 on 5 Jun. 2034: its last row closes the debt at 0.00, though the capital repaid falls short of what was borrowed by that rounding gap. No money moves for it.";

const REFUSED =
  "Row 3: the instalment is not its interest, insurance and capital, to the cent. Correct the row and read the table again: nothing is saved until every row adds up.";

/** The sheet as a page holds it: the text typed, a file's name, and the presses on its button. */
function Taking({
  initial,
  read,
  error,
  busy = false,
  startsMidLoan = false,
}: {
  initial: string;
  read?: LoanRead;
  error?: string;
  busy?: boolean;
  startsMidLoan?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState(initial);
  const [midLoan, setMidLoan] = useState(startsMidLoan);
  const [events, setEvents] = useState<ReadonlyArray<string>>([]);

  return (
    <>
      <p data-testid="events">{events.join(", ")}</p>
      <LoanScheduleSheet
        open={open}
        onOpenChange={setOpen}
        title="Replace the schedule"
        description={HELP}
        text={text}
        onTextChange={setText}
        onFile={(file) => setEvents((seen) => [...seen, `file ${file.name}`])}
        midLoan={midLoan}
        onMidLoanChange={(checked) => {
          setMidLoan(checked);
          setEvents((seen) => [...seen, `mid-loan ${checked ? "on" : "off"}`]);
        }}
        read={read}
        error={error}
        busy={busy}
        onSubmit={() => setEvents((seen) => [...seen, read === undefined ? "read" : "save"])}
      />
    </>
  );
}

/**
 * The sheet that takes a loan's amortization schedule (#286): the bank's table pasted, or its CSV
 * file dropped, read and shown before it is saved; a table refused says why under the text, naming
 * its row, and nothing is saved. A table with no number column is said to start mid-loan by a tick
 * (#396).
 *
 * Motion: it slides in and out as every `Sheet` does; the reading appears at once, and the
 * checkbox ticks as every `Checkbox` does.
 */
const meta = {
  title: "Accounts/LoanScheduleSheet",
  component: Taking,
  args: { initial: "" },
} satisfies Meta<typeof Taking>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Nothing pasted yet: its button reads the table. */
export const Blank: Story = {};

/** A table pasted and read, not saved yet: its button saves it. */
export const Read: Story = { args: { initial: PASTED, read: READ } };

/** A table whose last row closes the debt with a rounding gap: the sheet names the gap it took. */
export const ReadWithRoundingGap: Story = {
  args: { initial: PASTED, read: { ...READ, writtenOff: WRITTEN_OFF } },
};

/** A table said to start mid-loan, read: its first capital is the capital left before it (#396). */
export const ReadMidLoan: Story = {
  args: { initial: PASTED, read: MID_LOAN, startsMidLoan: true },
};

/** A table whose 3rd row does not add up: refused under the text, nothing saved. */
export const Refused: Story = { args: { initial: PASTED, error: REFUSED } };

export const Phone: Story = {
  args: { initial: PASTED, read: READ },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <Taking initial={PASTED} read={READ} />
    </InFrench>
  ),
};
