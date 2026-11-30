import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

// #252's grey mockups, to choose a layout before the real components are written: an investment
// account's net contributions, gain and annualised return on the investments page, each of its
// positions' gain, and the returns over all accounts. A: the wireframe's four figures, in the row of
// figures; B: a "Returns" block of its own beside the figures. Nothing here is a component of
// packages/ui. The figures are made up, as on the screenshots' day, 30 Nov. 2026.

/** A figure of the row, every text written out. */
type Shown = { label: string; value: string; line?: string };

/** A position's row, every text written out. */
type Held = {
  name: string;
  isin: string;
  units: string;
  value: string;
  gain: string;
  percent: string;
  rate: string;
};

/** An account as the mockups show it. */
type Account = {
  name: string;
  chips: ReadonlyArray<string>;
  value: Shown;
  contributed: Shown;
  gain: Shown;
  annualised: Shown;
  /** The figures the row already has (#250, #251). */
  others: ReadonlyArray<Shown>;
  years: ReadonlyArray<{ year: string; amount: string }>;
  realised: string;
  latent: string;
  positions: ReadonlyArray<Held>;
};

const PEA: Account = {
  name: "Northbank PEA",
  chips: ["PEA", "Northbank"],
  value: {
    label: "Value",
    value: "€4,180",
    line: "At the latest prices, with the cash",
  },
  contributed: {
    label: "Net contributions",
    value: "€3,900",
    line: "2025: €2,100 · 2026: €1,800",
  },
  gain: {
    label: "Gain",
    value: "+€280 · +7.2%",
    line: "Realised +€35 · latent +€245",
  },
  annualised: {
    label: "Annualised return",
    value: "6.4% a year",
    line: "Since 14 Mar. 2025",
  },
  others: [
    { label: "Total at cost", value: "€3,935" },
    { label: "Positions at cost", value: "€3,934" },
    { label: "Cash", value: "€1" },
  ],
  years: [
    { year: "2025", amount: "€2,100" },
    { year: "2026", amount: "€1,800" },
  ],
  realised: "+€35",
  latent: "+€245",
  positions: [
    {
      name: "World index ETF",
      isin: "XX0000000002",
      units: "23.1",
      value: "€3,521",
      gain: "+€240",
      percent: "+7.3%",
      rate: "6.6%",
    },
    {
      name: "Emerging markets ETF",
      isin: "XX0000000010",
      units: "6.3",
      value: "€658",
      gain: "+€5",
      percent: "+0.8%",
      rate: "Under a year",
    },
  ],
};

/** Opened under a year ago: no annualised return yet. */
const LIFE: Account = {
  name: "Harbour Life",
  chips: ["Life insurance", "Harbour"],
  value: {
    label: "Value",
    value: "€3,062",
    line: "At the latest prices, with the cash",
  },
  contributed: {
    label: "Net contributions",
    value: "€3,000",
    line: "2026: €3,000",
  },
  gain: {
    label: "Gain",
    value: "+€62 · +2.1%",
    line: "Realised €0 · latent +€62",
  },
  annualised: {
    label: "Annualised return",
    value: "—",
    line: "Under a year: since 2 June 2026",
  },
  others: [
    { label: "Total at cost", value: "€3,000" },
    { label: "Positions at cost", value: "€2,950" },
    { label: "Cash", value: "€50" },
  ],
  years: [{ year: "2026", amount: "€3,000" }],
  realised: "€0",
  latent: "+€62",
  positions: [
    {
      name: "Euro bond fund",
      isin: "XX0000000028",
      units: "29.5",
      value: "€3,012",
      gain: "+€62",
      percent: "+2.1%",
      rate: "Under a year",
    },
  ],
};

/** A position with no price: no value, so no gain nor return, and why. */
const SECURITIES: Account = {
  name: "Riverside securities",
  chips: ["Securities account", "Riverside"],
  value: {
    label: "Value",
    value: "—",
    line: "No price for Invented Tech Fund",
  },
  contributed: {
    label: "Net contributions",
    value: "€2,000",
    line: "2025: €2,000",
  },
  gain: {
    label: "Gain",
    value: "—",
    line: "No value: no price for Invented Tech Fund",
  },
  annualised: {
    label: "Annualised return",
    value: "—",
    line: "No value to measure it against",
  },
  others: [
    { label: "Total at cost", value: "€2,000" },
    { label: "Positions at cost", value: "€1,990" },
    { label: "Cash", value: "€10" },
  ],
  years: [{ year: "2025", amount: "€2,000" }],
  realised: "—",
  latent: "—",
  positions: [
    {
      name: "Invented Tech Fund",
      isin: "XX0000000036",
      units: "12",
      value: "—",
      gain: "—",
      percent: "No price",
      rate: "—",
    },
  ],
};

/** The returns over all accounts in euros, one left out. */
const OVERALL = {
  contributed: "€6,900",
  gain: "+€342 · +5.0%",
  total: "+€342",
  rate: "5.8% a year",
  leftOut: "Riverside securities is left out: no price for Invented Tech Fund.",
  rows: [
    { name: "Northbank PEA", contributed: "€3,900", gain: "+€280", rate: "6.4%" },
    { name: "Harbour Life", contributed: "€3,000", gain: "+€62", rate: "Under a year" },
    { name: "Riverside securities", contributed: "€2,000", gain: "—", rate: "No price" },
  ],
};

/** A mockup under a line saying which one it is. */
function Mockup({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs font-medium uppercase">{caption}</p>
      {children}
    </div>
  );
}

function Chips({ chips }: { chips: ReadonlyArray<string> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <span key={chip} className="bg-muted text-muted-foreground rounded-full px-2 text-xs">
          {chip}
        </span>
      ))}
    </div>
  );
}

/** One box of the row of figures. */
function Box({ shown }: { shown: Shown }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3 sm:w-44">
      <span className="text-muted-foreground text-xs">{shown.label}</span>
      <span className="text-lg font-semibold tabular-nums">{shown.value}</span>
      {shown.line === undefined ? null : (
        <span className="text-muted-foreground text-xs">{shown.line}</span>
      )}
    </div>
  );
}

/** What a position's card says under its name, on a phone. */
function cardLine(held: Held, withRate: boolean): string {
  const rate = withRate ? ` · ${held.rate}` : "";

  return `${held.units} units · gain ${held.gain}, ${held.percent}${rate}`;
}

/** The positions table, its gain column and, in B, its annualised return's. */
function Positions({ account, withRate }: { account: Account; withRate: boolean }) {
  return (
    <section className="bg-card flex flex-col rounded-lg border">
      <h3 className="border-b p-3 font-semibold">Positions</h3>
      <table className="hidden w-full text-sm sm:table">
        <thead className="text-muted-foreground text-xs">
          <tr>
            <th className="p-3 text-left font-medium">Position</th>
            <th className="p-3 text-right font-medium">Units</th>
            <th className="p-3 text-right font-medium">Value</th>
            <th className="p-3 text-right font-medium">Gain</th>
            {withRate ? <th className="p-3 text-right font-medium">A year</th> : null}
          </tr>
        </thead>
        <tbody>
          {account.positions.map((held) => (
            <tr key={held.isin} className="border-t">
              <td className="p-3">
                <div>{held.name}</div>
                <div className="text-muted-foreground font-mono text-xs">{held.isin}</div>
              </td>
              <td className="p-3 text-right tabular-nums">{held.units}</td>
              <td className="p-3 text-right tabular-nums">{held.value}</td>
              <td className="p-3 text-right tabular-nums">
                <div>{held.gain}</div>
                <div className="text-muted-foreground text-xs">{held.percent}</div>
              </td>
              {withRate ? <td className="p-3 text-right tabular-nums">{held.rate}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col divide-y sm:hidden">
        {account.positions.map((held) => (
          <li key={held.isin} className="flex flex-col gap-1 p-3 text-sm">
            <div className="flex justify-between gap-3">
              <span className="font-medium">{held.name}</span>
              <span className="tabular-nums">{held.value}</span>
            </div>
            <span className="text-muted-foreground text-xs">{cardLine(held, withRate)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A: the wireframe's four figures lead the row, the figures at cost after them. */
function AccountA({ account }: { account: Account }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{account.name}</h2>
      <Chips chips={account.chips} />
      <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
        <Box shown={account.value} />
        <Box shown={account.contributed} />
        <Box shown={account.gain} />
        <Box shown={account.annualised} />
        {account.others.map((shown) => (
          <Box key={shown.label} shown={shown} />
        ))}
      </div>
      <Positions account={account} withRate={false} />
    </div>
  );
}

/** A: over all accounts, the same figures in a strip above the account. */
function OverallA() {
  return (
    <section className="bg-muted flex flex-col gap-2 rounded-lg p-3 text-sm">
      <span className="font-medium">All investment accounts, in euros</span>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <span>{`Net contributions ${OVERALL.contributed}`}</span>
        <span>{`Gain ${OVERALL.gain}`}</span>
        <span>{`Annualised return ${OVERALL.rate}`}</span>
      </div>
      <span className="text-muted-foreground text-xs">{OVERALL.leftOut}</span>
    </section>
  );
}

/** A row of B's returns block. */
function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** B: a "Returns" block of its own, the gain first, then where it comes from. */
function ReturnsB({ account }: { account: Account }) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-lg border p-4 md:w-80">
      <h3 className="font-semibold">Returns</h3>
      <div className="flex flex-col">
        <span className="text-2xl font-semibold tabular-nums">{account.gain.value}</span>
        <span className="text-muted-foreground text-xs">Gain: value less net contributions</span>
      </div>
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <Line label="Net contributions" value={account.contributed.value} />
        {account.years.map((each) => (
          <Line key={each.year} label={`In ${each.year}`} value={each.amount} />
        ))}
      </div>
      <div className="flex flex-col gap-1.5 border-t pt-3">
        <Line label="Realised" value={account.realised} />
        <Line label="Latent" value={account.latent} />
      </div>
      <div className="flex flex-col gap-0.5 border-t pt-3">
        <Line label="Annualised return" value={account.annualised.value} />
        {account.annualised.line === undefined ? null : (
          <span className="text-muted-foreground text-xs">{account.annualised.line}</span>
        )}
      </div>
    </section>
  );
}

/** B: the row keeps its figures; the returns block stands beside it. */
function AccountB({ account }: { account: Account }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{account.name}</h2>
      <Chips chips={account.chips} />
      <div className="flex flex-col gap-4 md:flex-row md:items-start">
        <div className="grid flex-1 grid-cols-2 content-start gap-3 sm:flex sm:flex-wrap">
          <Box shown={account.value} />
          {account.others.map((shown) => (
            <Box key={shown.label} shown={shown} />
          ))}
        </div>
        <ReturnsB account={account} />
      </div>
      <Positions account={account} withRate />
    </div>
  );
}

/** B: over all accounts, each account's returns in a list, and their total. */
function OverallB() {
  return (
    <section className="bg-card flex flex-col rounded-lg border text-sm">
      <h2 className="border-b p-3 font-semibold">All investment accounts, in euros</h2>
      <ul className="flex flex-col divide-y">
        {OVERALL.rows.map((row) => (
          <li key={row.name} className="flex items-center gap-3 p-3">
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <span className="w-16 text-right tabular-nums">{row.contributed}</span>
            <span className="w-14 text-right tabular-nums">{row.gain}</span>
            <span className="text-muted-foreground w-24 text-right">{row.rate}</span>
          </li>
        ))}
        <li className="flex items-center gap-3 p-3 font-medium">
          <span className="min-w-0 flex-1">All but those left out</span>
          <span className="w-16 text-right tabular-nums">{OVERALL.contributed}</span>
          <span className="w-14 text-right tabular-nums">{OVERALL.total}</span>
          <span className="w-24 text-right">{OVERALL.rate}</span>
        </li>
      </ul>
      <p className="text-muted-foreground border-t p-3 text-xs">{OVERALL.leftOut}</p>
    </section>
  );
}

function MockupA() {
  return (
    <Mockup caption="Mockup A · the wireframe's four figures, in the row of figures">
      <div className="flex flex-col gap-6">
        <OverallA />
        <AccountA account={PEA} />
      </div>
    </Mockup>
  );
}

function MockupAReasons() {
  return (
    <Mockup caption="Mockup A · a figure not told says why">
      <div className="flex flex-col gap-6">
        <AccountA account={LIFE} />
        <AccountA account={SECURITIES} />
      </div>
    </Mockup>
  );
}

function MockupB() {
  return (
    <Mockup caption="Mockup B · a Returns block beside the figures">
      <div className="flex flex-col gap-6">
        <OverallB />
        <AccountB account={PEA} />
      </div>
    </Mockup>
  );
}

function MockupBReasons() {
  return (
    <Mockup caption="Mockup B · a figure not told says why">
      <div className="flex flex-col gap-6">
        <AccountB account={LIFE} />
        <AccountB account={SECURITIES} />
      </div>
    </Mockup>
  );
}

/**
 * Grey mockups for #252, not components: an investment account's returns on the investments page,
 * for the maintainer to choose a layout before the interface is written. Two variants, on a desktop
 * and on a phone, and the cases where a figure is not told.
 *
 * - A, the wireframe's block 1 (docs/wireframes, screen 4): value, net contributions (by year under
 *   it), gain (amount and percent, realised and latent under it) and annualised return lead the row
 *   of figures, the figures at cost after them; the positions table gains a gain column; over all
 *   accounts, a strip above the account.
 * - B: the row keeps its figures and a "Returns" block stands beside it, the gain first, then the
 *   net contributions by year, the realised and latent parts and the annualised return; the
 *   positions table gains a gain and an annualised return column; over all accounts, a list of
 *   each account's returns and their total.
 * - Not told: an account opened under a year ago has no annualised return, and says since when; an
 *   account with a position without a price has no value, gain nor return, and says which.
 *
 * Motion: none, a mockup.
 */
const meta = {
  title: "Mockups/Returns",
  component: MockupA,
} satisfies Meta<typeof MockupA>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A: over all accounts in a strip, then the PEA's four figures and its positions' gain. */
export const A: Story = {};

export const APhone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A: an account under a year old, and one with a position without a price. */
export const AReasons: Story = { render: () => <MockupAReasons /> };

/** B: over all accounts in a list, then the PEA with its Returns block. */
export const B: Story = { render: () => <MockupB /> };

export const BPhone: Story = {
  render: () => <MockupB />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** B: the same two accounts whose figures are not all told. */
export const BReasons: Story = { render: () => <MockupBReasons /> };
