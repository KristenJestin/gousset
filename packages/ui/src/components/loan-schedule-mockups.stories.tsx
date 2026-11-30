import type { Meta, StoryObj } from "@storybook/react-vite";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { focusRing } from "../lib/form-classes";
import { cn } from "../lib/utils";
import { Page } from "./app-shell";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { FileDrop } from "./file-drop";
import { Icon } from "./icon";
import { Sheet } from "./sheet";

// #286's grey mockups, to choose a layout before the real components are written: a loan account's
// amortization schedule on its page, and the sheet where it is pasted or its file dropped. A: the
// whole schedule in a block of its own under the balance chart; B: a summary card on the page, the
// table in a sheet. Nothing here is a component of packages/ui. The loan is made up: 120,000.00 EUR
// borrowed, 240 instalments of 640.00 EUR on the 10th, as on the screenshots' day, 30 Nov. 2026.

/** Where an instalment stands today: paid by a line, past with no line matched, or to come. */
type Standing = "paid" | "unmatched" | "coming";

/** One row of the schedule, every text written out. */
type Instalment = {
  number: number;
  day: string;
  instalment: string;
  interest: string;
  insurance: string;
  capital: string;
  left: string;
  standing: Standing;
};

/** A figure of the summary, every text written out. */
type Shown = { label: string; value: string; line: string };

/** What the paste sheet holds: nothing yet, a table read, or a table refused. */
type Reading = "blank" | "read" | "refused";

/** A row of the made-up loan: each instalment is 640.00, its insurance 25.00. */
function row(
  number: number,
  day: string,
  interest: string,
  capital: string,
  left: string,
  standing: Standing,
) {
  return {
    number,
    day,
    instalment: "€640.00",
    interest,
    insurance: "€25.00",
    capital,
    left,
    standing,
  };
}

/** The first rows, as the pasted table gives them. */
const FIRST: ReadonlyArray<Instalment> = [
  row(1, "10 Oct. 2025", "€210.00", "€405.00", "€119,595.00", "paid"),
  row(2, "10 Nov. 2025", "€209.40", "€405.60", "€119,189.40", "paid"),
  row(3, "10 Dec. 2025", "€208.80", "€406.20", "€118,783.20", "paid"),
];

/** The last three past rows: the 13th's line is not imported yet. */
const RECENT: ReadonlyArray<Instalment> = [
  row(12, "10 Sep. 2026", "€203.40", "€411.60", "€115,100.40", "paid"),
  row(13, "10 Oct. 2026", "€202.80", "€412.20", "€114,688.20", "unmatched"),
  row(14, "10 Nov. 2026", "€202.20", "€412.80", "€114,275.40", "paid"),
];

/** The next three rows. */
const NEXT: ReadonlyArray<Instalment> = [
  row(15, "10 Dec. 2026", "€201.60", "€413.40", "€113,862.00", "coming"),
  row(16, "10 Jan. 2027", "€201.00", "€414.00", "€113,448.00", "coming"),
  row(17, "10 Feb. 2027", "€200.40", "€414.60", "€113,033.40", "coming"),
];

const SUMMARY: ReadonlyArray<Shown> = [
  { label: "Borrowed", value: "€120,000.00", line: "On 26 Sep. 2025, over 240 instalments" },
  { label: "Capital left today", value: "€114,275.40", line: "Repaid €5,724.60" },
  { label: "Interest paid", value: "€2,885.40", line: "Over 14 instalments" },
  { label: "Insurance paid", value: "€350.00", line: "Over 14 instalments" },
  { label: "Next instalment", value: "€640.00", line: "10 Dec. 2026 · capital €413.40" },
];

/** Mockup B's card: three figures. */
const COMPACT: ReadonlyArray<Shown> = [
  { label: "Capital left today", value: "€114,275.40", line: "Repaid €5,724.60 of €120,000.00" },
  { label: "Interest paid", value: "€2,885.40", line: "And €350.00 of insurance" },
  { label: "Next instalment", value: "€640.00", line: "On 10 Dec. 2026" },
];

/** The bank's table as it is copied from its site: tabs between the columns. */
const PASTED = [
  "No.\tDate\tInstalment\tInterest\tInsurance\tCapital\tCapital left",
  "1\t10/10/2025\t640.00\t210.00\t25.00\t405.00\t119,595.00",
  "2\t10/11/2025\t640.00\t209.40\t25.00\t405.60\t119,189.40",
  "3\t10/12/2025\t640.00\t208.80\t25.00\t406.20\t118,783.20",
  "4\t10/01/2026\t640.00\t208.20\t25.00\t406.80\t118,376.40",
  "5\t10/02/2026\t640.00\t207.60\t25.00\t407.40\t117,969.00",
  "6\t10/03/2026\t640.00\t207.00\t25.00\t408.00\t117,561.00",
  "7\t10/04/2026\t640.00\t206.40\t25.00\t408.60\t117,152.40",
  "…",
].join("\n");

/** The same table, its 6th row's capital mistyped: 418.00 for 408.00. */
const MISTYPED = PASTED.replace("\t408.00\t", "\t418.00\t");

const TEXTS = { blank: "", read: PASTED, refused: MISTYPED };

const CAPTION_A =
  "Mockup A · the whole schedule on the page, under the balance chart; the grey blocks are the page as today";

const CAPTION_B =
  "Mockup B · a summary card on the page, the table and its replacement in a sheet; the grey blocks are as today";

const CAPTION_EMPTY =
  "No schedule yet · A's block, then B's card, each where the schedule goes; the grey blocks are as today";

const SCHEDULE_LINE =
  "240 instalments of €640.00 on the 10th, 10 Oct. 2025 to 10 Sep. 2045 · pasted on 2 Oct. 2025";

const SPLIT_LINE =
  "A line that pays an instalment is split: its interest and insurance spent in Housing › Mortgage, its capital set aside.";

const TODAY = "Today, 30 Nov. 2026";

const PASTE_HELP =
  "Copy the amortization table from the bank's site or its PDF and paste it here, or drop the CSV file the bank gives.";

const PASTE_HINT =
  "One instalment a line: its day, the instalment, its interest, insurance and capital, and the capital left.";

const REFUSAL =
  "Row 6, 10 Mar. 2026: the instalment is not its interest, insurance and capital (€640.00 against €207.00 + €25.00 + €418.00 = €650.00). Correct the row and paste the table again: nothing is saved until every row adds up.";

const READ_HEAD = "240 instalments read, 10 Oct. 2025 to 10 Sep. 2045";

const READ_TOTALS =
  "Borrowed €120,000.00 · interest €27,600.00 · insurance €6,000.00 in all · every row adds up";

const EMPTY_HELP =
  "Paste the bank's amortization table or drop its CSV file: the balance follows it, and the line paying each instalment is split into interest and capital.";

const EMPTY_SHORT =
  "Paste the bank's table, or drop its file: it gives the balance and splits each instalment.";

/** Which mockup the block below belongs to. */
function Caption({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium text-muted-foreground uppercase">{children}</p>;
}

/** A block of the page as it is today, drawn grey: only the schedule is new. */
function AsToday({ title, tall = false }: { title: string; tall?: boolean }) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-muted-foreground md:p-6"
    >
      <h2 className="text-base font-semibold">{title}</h2>
      <div className={cn("rounded-lg bg-muted", tall ? "h-40" : "h-12")} />
    </section>
  );
}

/** The loan's page as today, grey, the schedule's part in its place under the balance chart. */
function LoanPage({
  caption,
  scheduled,
  children,
}: {
  caption: string;
  scheduled: boolean;
  children: ReactNode;
}) {
  return (
    <Page
      title="Home loan"
      description={caption}
      actions={
        <>
          {scheduled ? null : <Button>Note a balance</Button>}
          <Button variant="secondary">Close the account</Button>
        </>
      }
    >
      <AsToday title="Figures" />
      <AsToday title="Balance check" />
      <AsToday title="Balance over time" tall />
      {children}
      <AsToday title="Settings" />
      <AsToday title="Lines" tall />
    </Page>
  );
}

/** The schedule's block: its title, a line under it maybe, its button, then what it holds. */
function ScheduleBlock({
  line,
  action,
  children,
}: {
  line?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Schedule"
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold">Schedule</h2>
          {line === undefined ? null : <p className="text-sm text-muted-foreground">{line}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** One box of a summary. */
function Figure({ shown }: { shown: Shown }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{shown.label}</span>
      <span className="text-lg font-semibold tabular-nums">{shown.value}</span>
      <span className="text-xs text-muted-foreground">{shown.line}</span>
    </div>
  );
}

/** Whether a line paid the instalment: the line's label, none matched yet, or still to come. */
function Mark({ standing }: { standing: Standing }) {
  switch (standing) {
    case "paid":
      return (
        <span className="inline-flex items-center gap-1">
          <Icon name="check" size="sm" />
          ECH PRET 0001234
        </span>
      );
    case "unmatched":
      return (
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          <Icon name="warning" size="sm" />
          No line matched
        </span>
      );
    case "coming":
      return <span className="text-muted-foreground">To come</span>;
  }
}

/** The rows folded away, before or after: a press shows them. */
function Fold({ label }: { label: string }) {
  return (
    <div className="flex justify-center">
      <Button variant="quiet" size="sm" icon="expand">
        {label}
      </Button>
    </div>
  );
}

/** An instalment in the table, from 640 px. */
function Row({ instalment }: { instalment: Instalment }) {
  return (
    <tr className="border-t">
      <td className="p-2">{instalment.day}</td>
      <td className="p-2 text-right tabular-nums">{instalment.instalment}</td>
      <td className="p-2 text-right tabular-nums">{instalment.interest}</td>
      <td className="p-2 text-right tabular-nums">{instalment.insurance}</td>
      <td className="p-2 text-right tabular-nums">{instalment.capital}</td>
      <td className="p-2 text-right tabular-nums">{instalment.left}</td>
      <td className="p-2">
        <Mark standing={instalment.standing} />
      </td>
    </tr>
  );
}

/** What an instalment is made of, on one line. */
function partsOf(instalment: Instalment) {
  return `Interest ${instalment.interest} · insurance ${instalment.insurance} · capital ${instalment.capital}`;
}

/** An instalment on a phone: its day and amount, its parts, then what is left and its mark. */
function Item({ instalment }: { instalment: Instalment }) {
  return (
    <li className="flex flex-col gap-1 py-3">
      <div className="flex justify-between gap-3 text-sm">
        <span className="font-medium">{instalment.day}</span>
        <span className="tabular-nums">{instalment.instalment}</span>
      </div>
      <span className="text-xs text-muted-foreground">{partsOf(instalment)}</span>
      <div className="flex justify-between gap-3 text-xs">
        <span className="text-muted-foreground">Left {instalment.left}</span>
        <Mark standing={instalment.standing} />
      </div>
    </li>
  );
}

/** The schedule, folded around today: a table from 640 px, a list below. */
function Instalments() {
  return (
    <div className="flex flex-col gap-2">
      <Fold label="Show the 11 earlier instalments" />
      <table className="hidden w-full text-sm sm:table">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="p-2 text-left font-medium">Day</th>
            <th className="p-2 text-right font-medium">Instalment</th>
            <th className="p-2 text-right font-medium">Interest</th>
            <th className="p-2 text-right font-medium">Insurance</th>
            <th className="p-2 text-right font-medium">Capital</th>
            <th className="p-2 text-right font-medium">Capital left</th>
            <th className="p-2 text-left font-medium">Paid by</th>
          </tr>
        </thead>
        <tbody>
          {RECENT.map((instalment) => (
            <Row key={instalment.number} instalment={instalment} />
          ))}
          <tr className="border-t bg-muted">
            <td colSpan={7} className="px-2 py-1 text-xs font-medium text-muted-foreground">
              {TODAY}
            </td>
          </tr>
          {NEXT.map((instalment) => (
            <Row key={instalment.number} instalment={instalment} />
          ))}
        </tbody>
      </table>
      <ul aria-label="Instalments" className="flex flex-col divide-y sm:hidden">
        {RECENT.map((instalment) => (
          <Item key={instalment.number} instalment={instalment} />
        ))}
        <li className="bg-muted px-2 py-1 text-xs font-medium text-muted-foreground">{TODAY}</li>
        {NEXT.map((instalment) => (
          <Item key={instalment.number} instalment={instalment} />
        ))}
      </ul>
      <Fold label="Show the 223 later instalments, to 10 Sep. 2045" />
    </div>
  );
}

/** What the pasted table gave, before it is saved: its span, its totals and its first rows. */
function ReadOut() {
  return (
    <section aria-label="What was read" className="flex flex-col gap-2 rounded-lg border p-3">
      <p className="text-sm font-medium">{READ_HEAD}</p>
      <p className="text-xs text-muted-foreground">{READ_TOTALS}</p>
      <table className="w-full text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 text-left font-medium">Day</th>
            <th className="py-1 text-right font-medium">Interest</th>
            <th className="hidden py-1 text-right font-medium sm:table-cell">Insurance</th>
            <th className="py-1 text-right font-medium">Capital</th>
            <th className="py-1 text-right font-medium">Left</th>
          </tr>
        </thead>
        <tbody>
          {FIRST.map((instalment) => (
            <tr key={instalment.number} className="border-t">
              <td className="py-1">{instalment.day}</td>
              <td className="py-1 text-right tabular-nums">{instalment.interest}</td>
              <td className="hidden py-1 text-right tabular-nums sm:table-cell">
                {instalment.insurance}
              </td>
              <td className="py-1 text-right tabular-nums">{instalment.capital}</td>
              <td className="py-1 text-right tabular-nums">{instalment.left}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">And 237 more rows.</p>
    </section>
  );
}

/** The table pasted or the bank's file dropped, then what was read of it, or why it is refused. */
function PasteFields({ reading }: { reading: Reading }) {
  const id = useId();
  const refused = reading === "refused";

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium">
          The table, pasted
        </label>
        <textarea
          id={id}
          rows={9}
          defaultValue={TEXTS[reading]}
          placeholder="Paste the table here"
          aria-invalid={refused || undefined}
          className={cn(
            "w-full resize-y rounded-md border bg-card p-3 font-mono text-xs whitespace-pre",
            focusRing,
            refused ? "border-destructive" : "border-input",
          )}
        />
        {refused ? (
          <p className="text-xs font-medium text-destructive">{REFUSAL}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{PASTE_HINT}</p>
        )}
      </div>
      <FileDrop
        label="Or drop the bank's CSV file"
        description="One instalment a line, as the bank exports it"
        accept=".csv"
        onFiles={() => undefined}
      />
      {reading === "read" ? <ReadOut /> : null}
    </>
  );
}

/** Mockup A's sheet: the table to paste or the file to drop, nothing else. */
function PasteSheet({
  open,
  onOpenChange,
  reading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reading: Reading;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Replace the schedule"
      description={PASTE_HELP}
      size="lg"
      onSubmit={(event) => event.preventDefault()}
      actions={<Button type="submit">Save the schedule</Button>}
    >
      <PasteFields reading={reading} />
    </Sheet>
  );
}

/** Mockup B's sheet: the summary, the whole table folded around today, then its replacement. */
function TableSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="The schedule of Home loan"
      description={SCHEDULE_LINE}
      size="xl"
      onSubmit={(event) => event.preventDefault()}
      actions={<Button type="submit">Save the new schedule</Button>}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {SUMMARY.map((shown) => (
          <Figure key={shown.label} shown={shown} />
        ))}
      </div>
      <Instalments />
      <p className="text-xs text-muted-foreground">{SPLIT_LINE}</p>
      <h3 className="text-base font-semibold">Replace the schedule</h3>
      <PasteFields reading="blank" />
    </Sheet>
  );
}

/** Mockup A: the whole schedule in its block; its button opens the paste sheet. */
function MockupA({ reading }: { reading?: Reading }) {
  const [open, setOpen] = useState(reading !== undefined);

  return (
    <LoanPage caption={CAPTION_A} scheduled>
      <ScheduleBlock
        line={SCHEDULE_LINE}
        action={
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Replace the schedule
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {SUMMARY.map((shown) => (
            <Figure key={shown.label} shown={shown} />
          ))}
        </div>
        <Instalments />
        <p className="text-xs text-muted-foreground">{SPLIT_LINE}</p>
      </ScheduleBlock>
      <PasteSheet open={open} onOpenChange={setOpen} reading={reading ?? "blank"} />
    </LoanPage>
  );
}

/** Mockup B: a summary card on the page; its button opens the sheet with the whole schedule. */
function MockupB({ opened = false }: { opened?: boolean }) {
  const [open, setOpen] = useState(opened);

  return (
    <LoanPage caption={CAPTION_B} scheduled>
      <ScheduleBlock
        action={
          <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
            Show the schedule
          </Button>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {COMPACT.map((shown) => (
            <Figure key={shown.label} shown={shown} />
          ))}
        </div>
      </ScheduleBlock>
      <TableSheet open={open} onOpenChange={setOpen} />
    </LoanPage>
  );
}

/** Both mockups before any schedule: a sentence and the button, where the schedule will be. */
function MockupEmpty() {
  return (
    <LoanPage caption={CAPTION_EMPTY} scheduled={false}>
      <Caption>Mockup A · its block</Caption>
      <ScheduleBlock>
        <EmptyState
          icon="calendar"
          title="No schedule yet"
          description={EMPTY_HELP}
          action={{ label: "Paste the schedule", onClick: () => undefined }}
        />
      </ScheduleBlock>
      <Caption>Mockup B · its card</Caption>
      <ScheduleBlock>
        <EmptyState
          size="compact"
          icon="calendar"
          title="No schedule yet"
          description={EMPTY_SHORT}
          action={{ label: "Add the schedule", onClick: () => undefined }}
        />
      </ScheduleBlock>
    </LoanPage>
  );
}

/**
 * Grey mockups for #286, not components: a loan account's amortization schedule on its page, for
 * the maintainer to choose a layout before the interface is written. Two variants, on a desktop and
 * on a phone, each with the sheet that takes the schedule; the page before any schedule; and a
 * pasted table refused.
 *
 * - A: a "Schedule" block under the balance chart: a summary (borrowed, capital left today,
 *   interest and insurance paid so far, the next instalment), then the table of instalments (day,
 *   instalment, interest, insurance, capital, capital left, and the line that paid it), folded
 *   around today. "Replace the schedule" opens a sheet with the text area and the file drop; what
 *   was read shows under them before it is saved.
 * - B: a compact card on the page (capital left, interest paid, next instalment); "Show the
 *   schedule" opens a wide sheet holding the summary, the whole table, and the text area and the
 *   file drop that replace it.
 * - Before any schedule: a sentence and the button, a block in A, one row in B; the loan is kept
 *   by noted balances meanwhile, "Note a balance" beside its title.
 * - Refused: a row whose instalment is not its interest, insurance and capital is said under the
 *   text area, with its number and day; nothing is saved.
 *
 * Motion: none, a mockup. The sheets would slide as every sheet does (docs/design.md).
 */
const meta = {
  title: "Mockups/Loan schedule",
  component: MockupA,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof MockupA>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A: the schedule's block on the loan's page, folded around today. */
export const A: Story = {};

export const APhone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A: "Replace the schedule" pressed, a table pasted and read, not saved yet. */
export const APaste: Story = { args: { reading: "read" } };

export const APastePhone: Story = {
  args: { reading: "read" },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** B: the summary card on the loan's page. */
export const B: Story = { render: () => <MockupB /> };

export const BPhone: Story = {
  render: () => <MockupB />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** B: "Show the schedule" pressed: the whole table, and the way to replace it, in a sheet. */
export const BSheet: Story = { render: () => <MockupB opened /> };

export const BSheetPhone: Story = {
  render: () => <MockupB opened />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** No schedule yet: A's block, then B's card. */
export const Empty: Story = { render: () => <MockupEmpty /> };

export const EmptyPhone: Story = {
  render: () => <MockupEmpty />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A table pasted whose 6th row does not add up: refused under the text area, nothing saved. */
export const Refused: Story = { args: { reading: "refused" } };

export const RefusedPhone: Story = {
  args: { reading: "refused" },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
