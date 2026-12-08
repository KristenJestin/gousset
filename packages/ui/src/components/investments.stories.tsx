import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { ReactNode } from "react";

import { InFrench } from "../stories/in-french";
import { AppShell, Block, NavLink, Page, TabLink } from "./app-shell";
import { Button } from "./button";
import { ValueChart } from "./value-chart";
import type { ValueDay } from "./value-chart";
import {
  HandPriceForm,
  InvestmentFigures,
  InvestmentFiguresSkeleton,
  InvestmentOperations,
  InvestmentsOverall,
  InvestmentOperationsSkeleton,
  OperationForm,
  PositionSplit,
  PositionsTable,
  PositionsTableSkeleton,
} from "./investments";
import type {
  HandPriceErrors,
  InvestmentOperationRow,
  OperationFormErrors,
  OperationFormValues,
  OverallFigures,
  PositionRow,
} from "./investments";

// An investment account's page, piece by piece (docs/wireframes, screen 4; #250, #251), on made-up
// data: the Northbank PEA of the fixture, its ISINs in the country code XX, which no country has.
// The screenshots' clock is the 24th of October 2026: a price of the 16th is 8 days old, past the
// 5 days after which it is stale.

const eur = (minor: number) => ({ minor, currency: "EUR" });

const unit = (value: string) => ({ value, currency: "EUR" });

/** What the PEA's cash holds once the month's purchases are paid. */
const CASH = eur(1178);

/** A fresh price, fetched yesterday. */
const WORLD: PositionRow = {
  id: "world",
  name: "World Index ETF",
  isin: "XX0000000002",
  quantity: "27.4",
  averageCost: unit("142.2708029197"),
  cost: eur(389_822),
  incomplete: false,
  value: {
    price: { unit: unit("152.5"), day: "23 Oct.", value: eur(417_850), byHand: false },
  },
};

/** A stale price: the last one fetched is 8 days old. */
const EMERGING: PositionRow = {
  id: "emerging",
  name: "Emerging Markets ETF",
  isin: "XX0000000010",
  quantity: "4.8873",
  averageCost: unit("24.5527806355"),
  cost: eur(12_000),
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
};

/** A price the user entered by hand, four days ago. */
const GREEN: PositionRow = {
  id: "green",
  name: "Green Energy ETF",
  isin: "XX0000000043",
  quantity: "8.5",
  averageCost: unit("56.4705882353"),
  cost: eur(48_000),
  incomplete: false,
  value: { price: { unit: unit("61.4"), day: "20 Oct.", value: eur(52_190), byHand: true } },
};

/** No symbol at the source for its ISIN: shown at cost, and a price can be entered by hand. */
const BOND: PositionRow = {
  id: "bond",
  name: "Euro bond fund",
  isin: "XX0000000035",
  quantity: "10",
  averageCost: unit("100"),
  cost: eur(100_000),
  incomplete: false,
  value: { noPrice: "No symbol found at the source" },
};

const POSITIONS: ReadonlyArray<PositionRow> = [EMERGING, WORLD];

/** A fresh price, a stale one, one entered by hand and one missing, by name. */
const PRICED: ReadonlyArray<PositionRow> = [EMERGING, BOND, GREEN, WORLD];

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

/** `PRICED` with each one's gain: its value less its cost here, as nothing was sold. */
const GAINS: ReadonlyArray<PositionRow> = [
  { ...EMERGING, gain: { total: eur(766), percent: 0.0638 } },
  { ...BOND, gain: { missing: "No price" } },
  { ...GREEN, gain: { total: eur(4190), percent: 0.0873 } },
  { ...WORLD, gain: { total: eur(28_028), percent: 0.0719 } },
];

const INCOMPLETE: PositionRow = {
  id: "sold",
  name: "Euro bond fund",
  isin: "XX0000000035",
  quantity: "-1.5",
  averageCost: null,
  cost: eur(0),
  incomplete: true,
  value: { noPrice: "No symbol found at the source" },
};

const LONG: PositionRow = {
  id: "long",
  name: "Global sustainable leaders equity index fund, accumulating units, hedged to the euro",
  isin: "XX0000000093",
  quantity: "1234.0347",
  averageCost: unit("10.0012"),
  cost: eur(1_234_183),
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

const OPERATIONS: ReadonlyArray<InvestmentOperationRow> = [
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
    id: "deposit",
    day: "12 Oct.",
    kind: "deposit",
    amount: eur(35_000),
    security: null,
    quantity: null,
    fees: eur(0),
    paired: true,
  },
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
 * The account's head (#399): its value large, at the latest prices with its cash (#251); its net
 * contributions, gain and annualised return (#252) on one line under it; then, as it holds
 * positions, its total at cost, its positions at cost and its cash in boxes. The envelope and the
 * institution as chips.
 */
const meta = {
  title: "Investments/InvestmentFigures",
  component: InvestmentFigures,
  args: {
    envelope: "PEA",
    institution: "Northbank",
    holdings: { cash: CASH, positionsCost: eur(401_822) },
    value: { withCash: eur(431_794) },
  },
} satisfies Meta<typeof InvestmentFigures>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Figures: Story = {};

/**
 * A position has no price, or one in another currency: no value is told, a dash says why. The
 * figures at cost stay.
 */
export const FiguresValueMissing: Story = {
  args: { value: { missing: "1 position has no price in EUR" } },
};

/** An account with nothing yet: worth its cash, nothing at cost to repeat it. */
export const FiguresEmpty: Story = {
  args: { holdings: undefined, value: { withCash: eur(0) } },
};

export const FiguresClosed: Story = { args: { closed: "Closed on 3 Feb." } };

export const FiguresLoading: Story = { render: () => <InvestmentFiguresSkeleton /> };

export const FiguresFrench: Story = {
  render: (args) => (
    <InFrench>
      <InvestmentFigures {...args} />
    </InFrench>
  ),
};

export const FiguresPhone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * Its returns (#252, mockup A): the net contributions, each year's under them; the gain, its share
 * of what was put in, its realised and latent parts; the annualised return since the first flow.
 * The value less the contributions is the gain: 4,317.94 − 4,050.00 = 267.94, of which the
 * positions' 287.94 latent and 20.00 of fees realised.
 */
export const FiguresReturns: Story = {
  args: {
    contributed: {
      total: eur(405_000),
      byYear: [
        { year: "2025", amount: eur(210_000) },
        { year: "2026", amount: eur(195_000) },
      ],
    },
    gain: {
      total: eur(26_794),
      percent: 0.0662,
      parts: { realised: eur(-2000), latent: eur(28_794) },
    },
    annualised: { rate: 0.052, since: "14 Mar. 2025" },
  },
};

/**
 * An account kept by its balance (#370): worth its latest noted balance, 2,640.00, against its
 * transfers in, 2,400.00; its gain does not split into realised and latent, so no line gives them.
 */
export const FiguresReturnsKeptByBalance: Story = {
  args: {
    holdings: undefined,
    notedOn: "1 Jan.",
    value: { withCash: eur(264_000) },
    contributed: {
      total: eur(240_000),
      byYear: [
        { year: "2024", amount: eur(120_000) },
        { year: "2025", amount: eur(120_000) },
      ],
    },
    gain: { total: eur(24_000), percent: 0.1, parts: null },
    annualised: { rate: 0.0942, since: "1 Jan. 2024" },
  },
};

/**
 * A figure not told says why: no value, so no gain; an account opened under a year ago, no
 * annualised return.
 */
export const FiguresReturnsNotTold: Story = {
  args: {
    value: { missing: "1 position has no price in EUR" },
    contributed: { total: eur(300_000), byYear: [{ year: "2026", amount: eur(300_000) }] },
    gain: { missing: "No value to measure it against" },
    annualised: { missing: "Under a year: since 2 June 2026" },
  },
};

/** On a phone the line of three wraps, the boxes at cost go two a line. */
export const FiguresReturnsPhone: Story = {
  ...FiguresReturns,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const FiguresReturnsFrench: Story = {
  ...FiguresReturns,
  render: (args) => (
    <InFrench>
      <InvestmentFigures {...args} />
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

/** An account's block as the page composes it (#399): its head, its chart, and what it holds. */
function Glance({ children }: { children: ReactNode }) {
  return <div className="flex max-w-3xl flex-col gap-6">{children}</div>;
}

/**
 * #399's PEA kept by its balance, at a glance: its value once, its gain, contributions and return
 * on one line, the chart through its three noted balances; no figure at cost, which would only
 * repeat its value.
 */
function KeptByBalance() {
  return (
    <Glance>
      <InvestmentFigures
        envelope="PEA"
        institution="Northbank"
        notedOn="20 Nov."
        value={{ withCash: eur(81_230) }}
        contributed={{
          total: eur(75_000),
          byYear: [{ year: "2026", amount: eur(75_000) }],
        }}
        gain={{ total: eur(6230), percent: 0.0831, parts: null }}
        annualised={{ missing: "Under a year: since 1 Sept. 2026" }}
      />
      <ValueChart
        days={NOTED_DAYS}
        currency="EUR"
        label="Value of Northbank PEA over time, with its net contributions"
        emptyText="No balance noted yet."
      />
    </Glance>
  );
}

export const AccountKeptByBalance: Story = { render: () => <KeptByBalance /> };

/**
 * A PEA kept by its lines with two positions, at a glance: its head, its chart, its figures at
 * cost, and its positions split by security, the cash apart.
 */
export const AccountKeptByLines: Story = {
  render: () => (
    <Glance>
      <InvestmentFigures
        envelope="PEA"
        institution="Northbank"
        holdings={{ cash: CASH, positionsCost: eur(401_822) }}
        value={{ withCash: eur(431_794) }}
        contributed={{
          total: eur(405_000),
          byYear: [
            { year: "2025", amount: eur(210_000) },
            { year: "2026", amount: eur(195_000) },
          ],
        }}
        gain={{
          total: eur(26_794),
          percent: 0.0662,
          parts: { realised: eur(-2000), latent: eur(28_794) },
        }}
        annualised={{ rate: 0.052, since: "14 Mar. 2025" }}
      />
      <ValueChart
        days={PRICED_DAYS}
        currency="EUR"
        label="Value of Northbank PEA over time, with its net contributions"
        emptyText="No value told yet."
      />
      <PositionSplit
        label="Northbank PEA by security"
        cash={CASH}
        positions={[
          { id: "world", name: "World Index ETF", value: eur(417_850) },
          { id: "emerging", name: "Emerging Markets ETF", value: eur(12_766) },
        ]}
      />
    </Glance>
  ),
};

export const AccountKeptByLinesPhone: Story = {
  ...AccountKeptByLines,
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
 * Positions by ISIN, at cost and at their latest price, then the cash; a priced position's menu
 * enters another price. One with no position holds only its cash.
 */
export const Positions: Story = {
  render: () => <PositionsTable positions={POSITIONS} cash={CASH} label={caption} {...onPrice} />,
};

/**
 * Variant A (#251): a fresh price, a stale one (8 days), one entered by hand (its menu deletes it),
 * and one with no symbol at the source, shown at cost with "Enter a price" in its price's place.
 */
export const PositionsPrices: Story = {
  render: () => <PositionsTable positions={PRICED} cash={CASH} label={caption} {...onPrice} />,
};

/** On a phone each position is a card: a line each for its units, cost, price and value. */
export const PositionsPricesPhone: Story = {
  ...PositionsPrices,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * Each position's gain (#252, mockup A): its value less what the cash put into it, and its share;
 * one with no price has none, and says so.
 */
export const PositionsGains: Story = {
  render: () => <PositionsTable positions={GAINS} cash={CASH} label={caption} {...onPrice} />,
};

/** On a phone the gain is the card's last line. */
export const PositionsGainsPhone: Story = {
  ...PositionsGains,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Every reason a position has no price, under its name; each can be priced by hand. */
export const PositionsNoPriceReasons: Story = {
  render: () => <PositionsTable positions={REASONS} cash={CASH} label={caption} {...onPrice} />,
};

/** Read only: no price can be entered, a missing one is a dash. */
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

/** On a phone each position is a card, a long name wrapping over its lines. */
export const PositionsPhone: Story = {
  ...PositionsLongNames,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const label = "Operations of Northbank PEA";

/**
 * The operations, newest first: each kind with its icon, money in or out of the account (the
 * transfer's icon) apart from what happens inside it, money in coloured. A row can be corrected or
 * deleted; older ones come with a button.
 */
export const Operations: Story = {
  render: () => (
    <InvestmentOperations
      rows={OPERATIONS}
      label={label}
      onCorrect={() => undefined}
      onDelete={() => undefined}
      onShowOlder={() => undefined}
    />
  ),
};

export const OperationsEmpty: Story = {
  render: () => <InvestmentOperations rows={[]} label={label} />,
};

export const OperationsLongNames: Story = {
  render: () => (
    <InvestmentOperations
      rows={[
        { ...WORLD_PURCHASE, id: "long", security: LONG.name, quantity: "0.0347" },
        ...OPERATIONS,
      ]}
      label={label}
      onCorrect={() => undefined}
      onDelete={() => undefined}
    />
  ),
};

/** The row just entered slides in from the side; cut under reduced motion. */
export const OperationsJustEntered: Story = {
  render: () => (
    <InvestmentOperations
      rows={OPERATIONS}
      label={label}
      justChanged="world"
      onCorrect={() => undefined}
      onDelete={() => undefined}
    />
  ),
};

export const OperationsOlderFailed: Story = {
  render: () => (
    <InvestmentOperations
      rows={OPERATIONS}
      label={label}
      onShowOlder={() => undefined}
      olderError="Older operations could not be loaded."
    />
  ),
};

export const OperationsLoading: Story = { render: () => <InvestmentOperationsSkeleton /> };

export const OperationsFrench: Story = {
  render: () => (
    <InFrench>
      <InvestmentOperations rows={OPERATIONS} label={label} onCorrect={() => undefined} />
    </InFrench>
  ),
};

export const OperationsPhone: Story = {
  ...Operations,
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

/** A deposit: a day and an amount, nothing else. */
export const FormDeposit: Story = {
  render: () => (
    <FormStory initial={{ ...PURCHASE, kind: "deposit", amountMinor: 35_000, feesMinor: null }} />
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

/** The split by security in its block, on its screen: a window here is as wide as the app's. */
function SplitScreen({ title }: { title: string }) {
  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={<NavLink icon="investments" label={title} href="#investments" />}
      footer={null}
      tabBar={<TabLink icon="investments" label={title} href="#investments" />}
    >
      <Page title={title}>
        <Block title="Northbank PEA">
          <PositionSplit
            label="Northbank PEA by security"
            cash={CASH}
            positions={[
              { id: "world", name: "World Index ETF", value: eur(417_850) },
              { id: "emerging", name: "Emerging Markets ETF", value: eur(12_766) },
              {
                id: "small",
                name: "Northfund Global Small Companies Index ETF",
                value: eur(8240),
              },
            ]}
          />
        </Block>
      </Page>
    </AppShell>
  );
}

/** Securities' names are whole (#494), wrapping where their column ends. */
export const SplitOnTheScreen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <SplitScreen title="Investments" />,
};

export const SplitOnTheScreenFrench: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <InFrench>
      <SplitScreen title="Placements" />
    </InFrench>
  ),
};
