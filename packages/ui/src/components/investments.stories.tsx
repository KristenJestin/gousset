import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { ReactNode } from "react";

import { InFrench } from "../stories/in-french";
import { operationFolds } from "../lib/operation-folds";
import type { OperationFold } from "../lib/operation-folds";
import { AppShell, Block, NavLink, Page, TabLink } from "./app-shell";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { ValueChart } from "./value-chart";
import type { ValueDay } from "./value-chart";
import {
  HandPriceForm,
  InvestmentHeadline,
  InvestmentHeadlineSkeleton,
  InvestmentOperations,
  InvestmentsOverall,
  InvestmentOperationsSkeleton,
  OperationForm,
  PositionsTable,
  PositionsTableSkeleton,
} from "./investments";
import type {
  HandPriceErrors,
  InvestmentOperationRow,
  InvestmentOperationsProps,
  OperationFormErrors,
  OperationFormValues,
  OverallFigures,
  PositionRow,
} from "./investments";

// The investments screen, piece by piece (docs/prototypes/1.0/04-investments.html, #511; #250,
// #251), on made-up data: the Northbank PEA of the fixture, its ISINs in the country code XX, which
// no country has. Its headline, the chart of its value over what was put in, its positions with
// their share of the value, its operations folded by month; and the screen whole, at 1440 and on a
// phone. The screenshots' clock is the 24th of October 2026: a price of the 16th is 8 days old,
// past the 5 days after which it is stale.

const eur = (minor: number) => ({ minor, currency: "EUR" });

const unit = (value: string) => ({ value, currency: "EUR" });

/** What the PEA's cash holds once the month's purchases are paid. */
const CASH = eur(1178);

/** The PEA's value: its positions at their prices and its cash. */
const WORTH = eur(431_794);

/** A fresh price, fetched yesterday: 96.8 % of the value. */
const WORLD: PositionRow = {
  id: "world",
  name: "World Index ETF",
  isin: "XX0000000002",
  quantity: "27.4",
  averageCost: unit("142.2708029197"),
  incomplete: false,
  value: {
    price: { unit: unit("152.5"), day: "23 Oct.", value: eur(417_850), byHand: false },
  },
  share: 417_850 / 431_794,
};

/** A stale price: the last one fetched is 8 days old. */
const EMERGING: PositionRow = {
  id: "emerging",
  name: "Emerging Markets ETF",
  isin: "XX0000000010",
  quantity: "4.8873",
  averageCost: unit("24.5527806355"),
  incomplete: false,
  value: {
    price: {
      unit: unit("26.12"),
      day: "16 Oct.",
      value: eur(12_766),
      byHand: false,
      staleDays: 8,
    },
  },
  share: 12_766 / 431_794,
};

/** A price the user entered by hand, four days ago. */
const GREEN: PositionRow = {
  id: "green",
  name: "Green Energy ETF",
  isin: "XX0000000043",
  quantity: "8.5",
  averageCost: unit("56.4705882353"),
  incomplete: false,
  value: { price: { unit: unit("61.4"), day: "20 Oct.", value: eur(52_190), byHand: true } },
};

/** No symbol at the source for its ISIN: no value, and a price can be entered by hand. */
const BOND: PositionRow = {
  id: "bond",
  name: "Euro bond fund",
  isin: "XX0000000035",
  quantity: "10",
  averageCost: unit("100"),
  incomplete: false,
  value: { noPrice: "No symbol found at the source" },
};

const POSITIONS: ReadonlyArray<PositionRow> = [EMERGING, WORLD];

/** A fresh price, a stale one, one entered by hand and one missing, by name: no share known. */
const PRICED: ReadonlyArray<PositionRow> = [EMERGING, BOND, GREEN, WORLD].map((each) => ({
  ...each,
  share: undefined,
}));

/** Every reason a position has no price, as the page words them. */
const REASONS: ReadonlyArray<PositionRow> = [
  BOND,
  {
    ...BOND,
    id: "pacific",
    name: "Pacific Index ETF",
    isin: "XX0000000051",
    value: { noPrice: "Prices are not fetched" },
  },
  {
    ...BOND,
    id: "tech",
    name: "Invented Tech Fund",
    isin: "XX0000000069",
    value: { noPrice: "Price in another currency (USD)" },
  },
  {
    ...BOND,
    id: "small",
    name: "Small Caps ETF",
    isin: "XX0000000077",
    value: { noPrice: "The last price fetch failed" },
  },
  {
    ...BOND,
    id: "new",
    name: "Invented New Fund",
    isin: "XX0000000085",
    value: { noPrice: "No price yet" },
  },
];

/** `POSITIONS` with each one's gain and its share of the value. */
const GAINS: ReadonlyArray<PositionRow> = [
  { ...EMERGING, gain: { total: eur(766), percent: 0.0638 } },
  { ...WORLD, gain: { total: eur(28_028), percent: 0.0719 } },
];

const INCOMPLETE: PositionRow = {
  id: "sold",
  name: "Euro bond fund",
  isin: "XX0000000035",
  quantity: "-1.5",
  averageCost: null,
  incomplete: true,
  value: { noPrice: "No symbol found at the source" },
};

const LONG: PositionRow = {
  id: "long",
  name: "Global sustainable leaders equity index fund, accumulating units, hedged to the euro",
  isin: "XX0000000093",
  quantity: "1234.0347",
  averageCost: unit("10.0012"),
  incomplete: false,
  value: {
    price: { unit: unit("10.52"), day: "23 Oct.", value: eur(1_298_204), byHand: false },
  },
};

const onPrice = { onEnterPrice: () => undefined, onDeletePrice: () => undefined };

const WORLD_PURCHASE: InvestmentOperationRow = {
  id: "world",
  day: "14 Oct.",
  kind: "purchase",
  amount: eur(-33_550),
  security: "World Index ETF",
  quantity: "2.2",
  fees: eur(99),
  paired: false,
};

const OCTOBER: ReadonlyArray<InvestmentOperationRow> = [
  {
    id: "fee",
    day: "28 Oct.",
    kind: "fee",
    amount: eur(-150),
    security: null,
    quantity: null,
    fees: eur(0),
    paired: false,
  },
  WORLD_PURCHASE,
  {
    id: "emerging",
    day: "14 Oct.",
    kind: "purchase",
    amount: eur(-1200),
    security: "Emerging Markets ETF",
    quantity: "0.4453",
    fees: eur(0),
    paired: false,
  },
  {
    id: "deposit",
    day: "12 Oct.",
    kind: "deposit",
    amount: eur(35_000),
    security: null,
    quantity: null,
    fees: eur(0),
    paired: true,
  },
];

const SEPTEMBER: ReadonlyArray<InvestmentOperationRow> = [
  {
    id: "dividend",
    day: "25 Sept.",
    kind: "dividend",
    amount: eur(412),
    security: "Emerging Markets ETF",
    quantity: null,
    fees: eur(52),
    paired: false,
  },
  {
    id: "sale",
    day: "3 Sept.",
    kind: "sale",
    amount: eur(14_210),
    security: "Euro bond fund",
    quantity: "1",
    fees: eur(0),
    paired: false,
  },
  {
    id: "withdrawal",
    day: "1 Sept.",
    kind: "withdrawal",
    amount: eur(-5000),
    security: null,
    quantity: null,
    fees: eur(0),
    paired: false,
  },
];

/**
 * The PEA's operations by month since March 2025, as the core counts them: October open, then
 * September and August, the rest of 2026, and 2025.
 */
const MONTHS = [
  { month: "2026-10", operations: 4, dividends: 0 },
  { month: "2026-09", operations: 3, dividends: 1 },
  { month: "2026-08", operations: 4, dividends: 0 },
  { month: "2026-06", operations: 12, dividends: 1 },
  { month: "2026-01", operations: 18, dividends: 0 },
  { month: "2025-12", operations: 26, dividends: 1 },
  { month: "2025-03", operations: 22, dividends: 0 },
];

/** The folds on a day of the month under way, October's and September's rows read. */
function foldsOn(
  today: string,
  rows: { readonly [id: string]: ReadonlyArray<InvestmentOperationRow> },
): Pick<InvestmentOperationsProps, "current" | "folds"> {
  const { current, folds } = operationFolds(MONTHS, today);

  return {
    current,
    folds: folds.map((fold: OperationFold) => ({ ...fold, rows: rows[fold.id] })),
  };
}

const FOLDS = foldsOn("2026-10-24", { "2026-10": OCTOBER });

/** On the 3rd of November: the month under way has no operation yet, and says so. */
const FOLDS_NONE_YET = foldsOn("2026-11-03", { "2026-10": OCTOBER });

/** September opened: its rows read, the dividend among them. */
const FOLDS_OPENED = foldsOn("2026-10-24", { "2026-10": OCTOBER, "2026-09": SEPTEMBER });

/**
 * The headline (#511, decisions 1 and 2): the value, the same as on Accounts; "€267.94 more than
 * the €4,050.00 you put in"; the return a year over its period, the gain's parts, the prices' day.
 * 4,317.94 − 4,050.00 = 267.94, of which the positions' 287.94 latent and 20.00 of fees realised.
 */
const meta = {
  title: "Investments/InvestmentFigures",
  component: InvestmentHeadline,
  args: {
    name: "Northbank PEA",
    putIn: eur(405_000),
    value: { worth: WORTH },
    annualised: { rate: 0.052, period: "1 year and 7 months" },
    parts: { realised: eur(-2000), latent: eur(28_794) },
    prices: { day: "23 Oct.", origin: "fetched" },
  },
} satisfies Meta<typeof InvestmentHeadline>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Figures: Story = {};

/**
 * Without a price (#511, decision 6): what was put in is the headline, said so; why the value is
 * not known, and "Enter prices", the main action, with where to turn on price fetching.
 */
export const FiguresValueMissing: Story = {
  args: {
    value: {
      missing: "2 positions have no price in EUR",
      onEnterPrices: () => undefined,
      fetchHint:
        "or turn on price fetching in Settings, Investments (only the ISINs leave the server)",
    },
  },
};

/** Worth less than what was put in: "less", the gain's sign written. */
export const FiguresLoss: Story = {
  args: {
    value: { worth: eur(381_200) },
    annualised: { rate: -0.041, period: "1 year and 7 months" },
    parts: { realised: eur(-2000), latent: eur(-21_800) },
  },
};

/** An account nothing was put in: worth its cash. */
export const FiguresEmpty: Story = {
  args: {
    putIn: eur(0),
    value: { worth: eur(0) },
    annualised: { missing: "Nothing paid in" },
    parts: undefined,
    prices: undefined,
  },
};

export const FiguresClosed: Story = { args: { closed: "Closed on Feb 3" } };

/**
 * A company PER (#530): 100.00 of the user's own and 504.00 the employer paid in, worth 630.00;
 * the gain, 26.00, is read against both.
 */
export const FiguresWithEmployer: Story = {
  args: {
    name: "Company PER",
    putIn: eur(10_000),
    employer: eur(50_400),
    value: { worth: eur(63_000) },
    annualised: { missing: "Under a year" },
    parts: { realised: eur(0), latent: eur(2600) },
  },
};

export const FiguresLoading: Story = { render: () => <InvestmentHeadlineSkeleton /> };

export const FiguresFrench: Story = {
  args: { annualised: { rate: 0.052, period: "1 an et 7 mois" } },
  render: (args) => (
    <InFrench>
      <InvestmentHeadline {...args} />
    </InFrench>
  ),
};

export const FiguresPhone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** As every figure is told: the return over its period, its parts, its prices entered by hand. */
export const FiguresReturns: Story = {
  args: { prices: { day: "Dec 4", origin: "entered" } },
};

/**
 * An account kept by its balance (#370): worth its latest noted balance, 2,640.00, against its
 * transfers in, 2,400.00; its gain does not split into realised and latent, so no part is said.
 */
export const FiguresReturnsKeptByBalance: Story = {
  args: {
    putIn: eur(240_000),
    value: { worth: eur(264_000), notedOn: "Jan 1" },
    annualised: { rate: 0.0942, period: "2 years" },
    parts: undefined,
    prices: undefined,
  },
};

/** A return not told says why: an account opened under a year ago. */
export const FiguresReturnsNotTold: Story = {
  args: { annualised: { missing: "Under a year: since June 2, 2026" } },
};

/** On a phone the explaining line wraps, a figure to a line. */
export const FiguresReturnsPhone: Story = {
  ...FiguresReturns,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const FiguresReturnsFrench: Story = {
  ...FiguresReturns,
  render: (args) => (
    <InFrench>
      <InvestmentHeadline {...args} />
    </InFrench>
  ),
};

/** The returns over all accounts, one strip per currency, with what is left out. */
const OVERALL: ReadonlyArray<OverallFigures> = [
  {
    currency: "EUR",
    contributed: eur(705_000),
    gain: { total: eur(32_994), percent: 0.0468 },
    annualised: { rate: 0.0481 },
    leftOut: "Left out, their gain unknown: Riverside securities",
  },
  {
    currency: "USD",
    contributed: { minor: 150_000, currency: "USD" },
    gain: { total: { minor: 4210, currency: "USD" }, percent: 0.0281 },
    annualised: { missing: "Under a year: since 2 June 2026" },
  },
];

/** A day of a value chart, as a bank day: UTC midnight. */
const dayOf = (day: string, valueMinor: number, contributedMinor: number): ValueDay => ({
  date: new Date(`${day}T00:00:00Z`),
  valueMinor,
  contributedMinor,
});

/**
 * #399's invented PEA at Northbank, kept by its balance: 500.00 EUR in on 1 September 2026 and
 * 250.00 EUR on 15 October, three balances noted, the last 812.30 EUR on 20 November. The day of
 * the second payment is drawn between two balances, as the core draws it.
 */
const NOTED_DAYS: ReadonlyArray<ValueDay> = [
  dayOf("2026-09-30", 51_200, 50_000),
  dayOf("2026-10-15", 63_877, 75_000),
  dayOf("2026-10-31", 77_400, 75_000),
  dayOf("2026-11-20", 81_230, 75_000),
];

/**
 * The PEA kept by its lines, worth 4,317.94 EUR on 23 October: 4,050.00 EUR paid in since March
 * 2025, its value read at each month's end.
 */
const PRICED_DAYS: ReadonlyArray<ValueDay> = [
  dayOf("2025-03-14", 100_000, 100_000),
  dayOf("2025-04-30", 101_420, 100_000),
  dayOf("2025-06-30", 152_380, 150_000),
  dayOf("2025-08-29", 208_900, 210_000),
  dayOf("2025-10-31", 214_310, 210_000),
  dayOf("2025-12-31", 271_520, 260_000),
  dayOf("2026-02-27", 318_040, 310_000),
  dayOf("2026-04-30", 352_260, 360_000),
  dayOf("2026-06-30", 371_830, 360_000),
  dayOf("2026-08-31", 404_480, 405_000),
  dayOf("2026-10-23", 431_794, 405_000),
];

/** Without a price: what was put in alone, stepping on each payment, as the core gives it. */
const PUT_IN_DAYS: ReadonlyArray<ValueDay> = [
  dayOf("2025-03-14", 100_000, 100_000),
  dayOf("2025-06-02", 150_000, 150_000),
  dayOf("2025-08-04", 210_000, 210_000),
  dayOf("2025-12-01", 260_000, 260_000),
  dayOf("2026-02-02", 310_000, 310_000),
  dayOf("2026-04-01", 360_000, 360_000),
  dayOf("2026-08-03", 405_000, 405_000),
  dayOf("2026-10-24", 405_000, 405_000),
];

/** An account's first block as the page composes it: its headline, its chart under a rule. */
function Glance({ children }: { children: ReactNode }) {
  return <div className="flex max-w-5xl flex-col gap-6">{children}</div>;
}

/**
 * #399's PEA kept by its balance, at a glance: its value once, the sentence against what was put
 * in, the chart through its three noted balances.
 */
function KeptByBalance() {
  return (
    <Glance>
      <InvestmentHeadline
        name="Northbank PEA"
        putIn={eur(75_000)}
        value={{ worth: eur(81_230), notedOn: "Nov 20" }}
        annualised={{ missing: "Under a year: since Sept 1, 2026" }}
      />
      <ValueChart
        days={NOTED_DAYS}
        currency="EUR"
        title="Since Sept 30, 2026"
        label="Value of Northbank PEA over time, with its net contributions"
        emptyText="No balance noted yet."
      />
    </Glance>
  );
}

export const AccountKeptByBalance: Story = { render: () => <KeptByBalance /> };

/**
 * A PEA kept by its lines, at a glance (#511, decisions 1 to 3): its headline, then its value over
 * what was put in since March 2025, euros on the axis and the year where it turns.
 */
export const AccountKeptByLines: Story = {
  render: (args) => (
    <Glance>
      <InvestmentHeadline {...args} />
      <ValueChart
        days={PRICED_DAYS}
        currency="EUR"
        title="Since Mar 14, 2025"
        label="Value of Northbank PEA over time, with its net contributions"
        emptyText="No value told yet."
      />
    </Glance>
  ),
};

export const AccountKeptByLinesPhone: Story = {
  ...AccountKeptByLines,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * No price yet (#511, decision 6): the headline is what was put in, "Enter prices" the main action;
 * the chart draws what was put in alone and says when the value starts.
 */
export const AccountWithoutPrice: Story = {
  render: () => (
    <Glance>
      <InvestmentHeadline
        name="Northbank PEA"
        putIn={eur(405_000)}
        value={{ missing: "2 positions have no price in EUR", onEnterPrices: () => undefined }}
      />
      <ValueChart
        days={PUT_IN_DAYS}
        currency="EUR"
        title="Since Mar 14, 2025"
        label="Value of Northbank PEA over time, with its net contributions"
        emptyText="No value told yet."
        valueMissing="The value line starts once each position has a price."
      />
    </Glance>
  ),
};

export const AccountWithoutPricePhone: Story = {
  ...AccountWithoutPrice,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const AccountKeptByBalanceFrench: Story = {
  render: () => (
    <InFrench>
      <KeptByBalance />
    </InFrench>
  ),
};

export const Overall: Story = { render: () => <InvestmentsOverall overall={OVERALL} /> };

/** Over all accounts of each currency, with the chart of their value over time (#399). */
export const OverallWithChart: Story = {
  render: () => (
    <InvestmentsOverall
      overall={OVERALL.map((each) =>
        each.currency === "EUR" ? { ...each, history: PRICED_DAYS } : each,
      )}
    />
  ),
};

export const OverallPhone: Story = {
  ...Overall,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const caption = "Positions of Northbank PEA";

/**
 * Positions (#511, decision 4): each name whole with its ISIN under it, its units, its average
 * cost to the cent, its price and that price's day, its value with its share of the account's as a
 * small bar, its gain; then the cash with its share. A priced position's menu enters a price.
 */
export const Positions: Story = {
  render: () => (
    <PositionsTable
      positions={GAINS}
      cash={CASH}
      cashShare={1178 / 431_794}
      label={caption}
      {...onPrice}
    />
  ),
};

/**
 * Variant A (#251): a fresh price, a stale one (8 days), one entered by hand ("by hand", its menu
 * deletes it), and one with no symbol at the source: "No price" on the warning's fill, why, and
 * "Enter a price"; no value, so no share.
 */
export const PositionsPrices: Story = {
  render: () => <PositionsTable positions={PRICED} cash={CASH} label={caption} {...onPrice} />,
};

/** On a phone the table keeps the position, its value and its gain; "Enter a price" goes under. */
export const PositionsPricesPhone: Story = {
  ...PositionsPrices,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Cash below zero: a position is more than the value, which its bar and its figure stop at. */
export const PositionsNegativeCash: Story = {
  render: () => (
    <PositionsTable
      positions={GAINS.slice(0, 1).map((each) => ({ ...each, share: 1.08 }))}
      cash={eur(-8000)}
      cashShare={-0.08}
      label={caption}
    />
  ),
};

/** Each position's gain and its share of what was put in, with its share of the value. */
export const PositionsGains: Story = {
  ...Positions,
};

/** On a phone: the position, its value and its gain. */
export const PositionsGainsPhone: Story = {
  ...Positions,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Every reason a position has no price, under "No price"; each can be priced by hand. */
export const PositionsNoPriceReasons: Story = {
  render: () => <PositionsTable positions={REASONS} cash={CASH} label={caption} {...onPrice} />,
};

/** Read only: no price can be entered. */
export const PositionsReadOnly: Story = {
  render: () => <PositionsTable positions={PRICED} cash={CASH} label={caption} />,
};

export const PositionsEmpty: Story = {
  render: () => <PositionsTable positions={[]} cash={eur(35_000)} label={caption} />,
};

/** More was sold than held: some earlier operations are missing, whatever came after. */
export const PositionsIncomplete: Story = {
  render: () => (
    <PositionsTable positions={[INCOMPLETE, ...POSITIONS]} cash={CASH} label={caption} />
  ),
};

export const PositionsLongNames: Story = {
  render: () => <PositionsTable positions={[LONG, ...POSITIONS]} cash={CASH} label={caption} />,
};

export const PositionsLoading: Story = { render: () => <PositionsTableSkeleton /> };

export const PositionsFrench: Story = {
  render: () => (
    <InFrench>
      <PositionsTable
        positions={[INCOMPLETE, ...PRICED]}
        cash={CASH}
        label={caption}
        {...onPrice}
      />
    </InFrench>
  ),
};

/** On a phone a long name wraps in its row. */
export const PositionsPhone: Story = {
  ...PositionsLongNames,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const label = "Operations of Northbank PEA";

const edits = { onCorrect: () => undefined, onDelete: () => undefined };

/**
 * The operations folded by month (#511, decision 5): October open, each row "Purchase · 2.2
 * units" with its security whole under it; September and August one row each, the rest of 2026
 * one row, 2025 one row, each saying what it holds.
 */
export const Operations: Story = {
  render: () => <InvestmentOperations {...FOLDS} label={label} {...edits} />,
};

/** The month under way has no operation yet: it says so above the latest one. */
export const OperationsNoneYet: Story = {
  render: () => <InvestmentOperations {...FOLDS_NONE_YET} label={label} {...edits} />,
};

/** September opened in place, its dividend and its tax under the security. */
export const OperationsOpened: Story = {
  render: () => <InvestmentOperations {...FOLDS_OPENED} label={label} {...edits} />,
};

export const OperationsEmpty: Story = {
  render: () => <InvestmentOperations folds={[]} label={label} />,
};

export const OperationsLongNames: Story = {
  render: () => (
    <InvestmentOperations
      {...foldsOn("2026-10-24", {
        "2026-10": [
          { ...WORLD_PURCHASE, id: "long", security: LONG.name, quantity: "0.0347" },
          ...OCTOBER,
        ],
      })}
      label={label}
      {...edits}
    />
  ),
};

/** The row just entered slides in from the side; cut under reduced motion. */
export const OperationsJustEntered: Story = {
  render: () => <InvestmentOperations {...FOLDS} label={label} justChanged="world" {...edits} />,
};

/** A fold whose rows could not be read says so, and more of a long month come with a button. */
export const OperationsOlderFailed: Story = {
  render: () => (
    <InvestmentOperations
      current={null}
      folds={FOLDS.folds.map((fold, index) =>
        index === 0
          ? {
              ...fold,
              onShowMore: () => undefined,
              error: "Older operations could not be loaded.",
            }
          : fold,
      )}
      label={label}
    />
  ),
};

export const OperationsLoading: Story = { render: () => <InvestmentOperationsSkeleton /> };

export const OperationsFrench: Story = {
  render: () => (
    <InFrench>
      <InvestmentOperations {...FOLDS_OPENED} label={label} onCorrect={() => undefined} />
    </InFrench>
  ),
};

export const OperationsPhone: Story = {
  ...OperationsLongNames,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const PURCHASE: OperationFormValues = {
  kind: "purchase",
  bookedOn: "2026-10-14",
  amountMinor: 33_550,
  isin: "XX0000000002",
  securityName: "World Index ETF",
  quantity: "2,2",
  unitPrice: "152.05",
  feesMinor: 99,
  paidBy: "user",
};

/** What `PURCHASE`'s figures give, as the page computes it: 2.2 × 152.05 + 0.99. */
const PURCHASE_GIVES = 33_550;

function FormStory({
  initial,
  errors,
  tradeAmount,
}: {
  initial: OperationFormValues;
  errors?: OperationFormErrors;
  tradeAmount?: (values: OperationFormValues) => number | null;
}) {
  const [open, setOpen] = useState(true);

  return (
    <>
      <Button onClick={() => setOpen(true)}>Add an operation</Button>
      <OperationForm
        open={open}
        onOpenChange={setOpen}
        title="Add an operation"
        description="An operation on Northbank PEA, as the broker's statement writes it."
        submitLabel="Add the operation"
        currency="EUR"
        initial={initial}
        errors={errors}
        tradeAmount={tradeAmount}
        onSubmit={() => setOpen(false)}
      />
    </>
  );
}

/** A purchase: its security, units, unit price, fees and what the cash paid. */
export const FormPurchase: Story = { render: () => <FormStory initial={PURCHASE} /> };

/** A deposit: a day, an amount, and who paid it. */
export const FormDeposit: Story = {
  render: () => (
    <FormStory initial={{ ...PURCHASE, kind: "deposit", amountMinor: 35_000, feesMinor: null }} />
  ),
};

/** A deposit the employer paid into a PER (#530): who paid it, under its amount. */
export const FormEmployerDeposit: Story = {
  render: () => (
    <FormStory
      initial={{
        ...PURCHASE,
        kind: "deposit",
        amountMinor: 12_600,
        feesMinor: null,
        paidBy: "employer",
      }}
    />
  ),
};

/** A dividend: its ISIN, the amount paid in and the tax withheld. */
export const FormDividend: Story = {
  render: () => (
    <FormStory initial={{ ...PURCHASE, kind: "dividend", amountMinor: 412, feesMinor: 52 }} />
  ),
};

/** A fee: its ISIN only when charged on one security. */
export const FormFee: Story = {
  render: () => (
    <FormStory
      initial={{ ...PURCHASE, kind: "fee", isin: "", amountMinor: 150, feesMinor: null }}
    />
  ),
};

/** A refusal shows under the field at fault: an ISIN whose check digit does not hold. */
export const FormRefused: Story = {
  render: () => (
    <FormStory
      initial={{ ...PURCHASE, isin: "XX0000000003" }}
      errors={{
        isin: "This is not an ISIN: two letters, nine letters or digits, then its check digit. Check it for a typo.",
      }}
    />
  ),
};

/**
 * An amount typed otherwise than its quantity, price and fees give (a broker's rounding): kept, and
 * the difference said under it.
 */
export const FormAmountDiffers: Story = {
  render: () => (
    <FormStory initial={{ ...PURCHASE, amountMinor: 33_512 }} tradeAmount={() => PURCHASE_GIVES} />
  ),
};

export const FormFrench: Story = {
  render: () => (
    <InFrench>
      <FormStory initial={PURCHASE} />
    </InFrench>
  ),
};

export const FormPhone: Story = {
  ...FormPurchase,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

function HandPriceStory({ errors }: { errors?: HandPriceErrors }) {
  const [open, setOpen] = useState(true);

  return (
    <>
      <Button onClick={() => setOpen(true)}>Enter a price</Button>
      <HandPriceForm
        open={open}
        onOpenChange={setOpen}
        description="Euro bond fund: one unit's price on a day, in EUR."
        currency="EUR"
        today="2026-10-24"
        initial={{ day: "2026-10-24", price: "101,80" }}
        errors={errors}
        onSubmit={() => setOpen(false)}
      />
    </>
  );
}

/**
 * A price entered by hand (#251): its day, not after today, and one unit's price in the
 * security's currency. A side sheet from the right on a wide screen.
 */
export const HandPrice: Story = { render: () => <HandPriceStory /> };

/** A bottom sheet on a phone, its whole width. */
export const HandPricePhone: Story = {
  ...HandPrice,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A refusal shows under the field at fault: a price of zero. */
export const HandPriceRefused: Story = {
  render: () => (
    <HandPriceStory
      errors={{
        price: "Enter a number above zero with at most 10 decimals, as 101,80 or 101.80.",
      }}
    />
  ),
};

export const HandPriceFrench: Story = {
  render: () => (
    <InFrench>
      <HandPriceStory />
    </InFrench>
  ),
};

/** The screen whole, as the page composes it (#511): Morgan's PEA, prices entered by hand. */
function Screen({ title }: { title: string }) {
  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={<NavLink icon="investments" label={title} href="#investments" />}
      footer={null}
      tabBar={<TabLink icon="investments" label={title} href="#investments" />}
    >
      <Page
        title={title}
        actions={
          <Button icon="add" variant="secondary">
            Add an operation
          </Button>
        }
      >
        <Block title="Northbank PEA">
          <div className="flex flex-col gap-6">
            <InvestmentHeadline
              name="Northbank PEA"
              putIn={eur(805_000)}
              value={{ worth: eur(914_881) }}
              annualised={{ rate: 0.136, period: "1 year and 11 months" }}
              parts={{ latent: eur(110_447), realised: eur(-566) }}
              prices={{ day: "Dec 4", origin: "entered" }}
            />
            <div className="flex flex-col gap-2 border-t pt-4">
              <ValueChart
                days={PRICED_DAYS}
                currency="EUR"
                title="Since Mar 14, 2025"
                label="Value of Northbank PEA over time, with its net contributions"
                emptyText="No value told yet."
              />
            </div>
          </div>
        </Block>
        <Block title="Positions">
          <PositionsTable
            positions={[
              {
                ...WORLD,
                name: "Northfund Global Small Companies Index ETF",
                gain: { total: eur(28_028), percent: 0.0719 },
              },
              { ...EMERGING, gain: { total: eur(766), percent: 0.0638 } },
            ]}
            cash={CASH}
            cashShare={1178 / 431_794}
            label={caption}
            {...onPrice}
          />
        </Block>
        <Block title="Operations">
          <InvestmentOperations {...FOLDS} label={label} {...edits} />
        </Block>
      </Page>
    </AppShell>
  );
}

/** Securities' names are whole (#494), wrapping where their column ends. */
export const SplitOnTheScreen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <Screen title="Investments" />,
};

export const SplitOnTheScreenFrench: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <InFrench>
      <Screen title="Placements" />
    </InFrench>
  ),
};

/** Sam, no investment account yet: what the screen will hold, and the two ways to start. */
export const ScreenEmpty: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <Page title="Investments">
      <Block title="Northbank PEA">
        <EmptyState
          icon="investments"
          title="No investment account yet"
          description="Add a securities account, a PEA or a life insurance contract: Gousset follows what you put in, what it is worth at the latest prices, and its yearly return."
          links={
            <>
              <Button variant="primary" icon="add">
                Add an investment account
              </Button>
              <Button variant="secondary">Import a broker&apos;s statement</Button>
            </>
          }
        />
      </Block>
    </Page>
  ),
};
