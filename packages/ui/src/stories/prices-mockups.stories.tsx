import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

import { FigureBox } from "../components/account-figures";
import { Card } from "../components/card";
import { Chip } from "../components/chip";
import { Icon } from "../components/icon";
import { Sheet } from "../components/sheet";
import { formatMoney, formatQuantity, formatUnitAmount } from "../lib/money";
import type { Money, UnitAmount } from "../lib/money";
import { cn } from "../lib/utils";

// #251's mockups (daily prices of investment positions), drawn in grey with the theme's neutral
// tokens, on made-up data: the Northbank PEA of the fixture, its ISINs in the country code XX,
// which no country has. They are not components: the maintainer chooses between the variants from
// these pictures, then the real components are built and this file goes.

const LOCALE = "en";

const eur = (minor: number): Money => ({ minor, currency: "EUR" });

const unit = (value: string): UnitAmount => ({ value, currency: "EUR" });

const money = (amount: Money) => formatMoney(amount, { locale: LOCALE });

/** A price older than this many days says it is stale (docs/data-model.md, v0.6). */
const STALE_AFTER_DAYS = 5;

/** Why a position has no price: each is said to the user, with what they can do about it. */
type MissingReason = "no-symbol" | "switched-off" | "not-fetched";

type Priced = {
  kind: "priced";
  /** The price of one unit, in the security's currency. */
  unit: UnitAmount;
  /** The day of the price, already worded; the screenshots' clock is the 24th of October. */
  day: string;
  ageInDays: number;
  /** Entered by the user rather than fetched. */
  byHand: boolean;
  /** Quantity × price. */
  value: Money;
};

type Missing = { kind: "missing"; reason: MissingReason };

type Position = {
  id: string;
  name: string;
  isin: string;
  quantity: string;
  averageCost: UnitAmount;
  /** What the quantity held cost, fees included: what a position with no price is shown at. */
  cost: Money;
  price: Priced | Missing;
};

const REASONS = {
  "no-symbol": "No symbol found at the source",
  "switched-off": "Price fetching is switched off",
  "not-fetched": "Not fetched yet",
} as const satisfies { [Reason in MissingReason]: string };

const CASH = eur(1178);

/** A fresh price, fetched yesterday. */
const WORLD: Position = {
  id: "world",
  name: "World Index ETF",
  isin: "XX0000000002",
  quantity: "27.4",
  averageCost: unit("142.2708029197"),
  cost: eur(389_822),
  price: {
    kind: "priced",
    unit: unit("152.50"),
    day: "23 Oct.",
    ageInDays: 1,
    byHand: false,
    value: eur(417_850),
  },
};

/** A stale price: the last one fetched is 8 days old. */
const EMERGING: Position = {
  id: "emerging",
  name: "Emerging Markets ETF",
  isin: "XX0000000010",
  quantity: "4.8873",
  averageCost: unit("24.5527806355"),
  cost: eur(12_000),
  price: {
    kind: "priced",
    unit: unit("26.12"),
    day: "16 Oct.",
    ageInDays: 8,
    byHand: false,
    value: eur(12_766),
  },
};

/** A price the user entered by hand, four days ago. */
const GREEN: Position = {
  id: "green",
  name: "Green Energy ETF",
  isin: "XX0000000043",
  quantity: "8.5",
  averageCost: unit("56.4705882353"),
  cost: eur(48_000),
  price: {
    kind: "priced",
    unit: unit("61.40"),
    day: "20 Oct.",
    ageInDays: 4,
    byHand: true,
    value: eur(52_190),
  },
};

/** No symbol found at the source for its ISIN: shown at cost, and the user can enter a price. */
const BOND: Position = {
  id: "bond",
  name: "Euro bond fund",
  isin: "XX0000000035",
  quantity: "10",
  averageCost: unit("100.0000"),
  cost: eur(100_000),
  price: { kind: "missing", reason: "no-symbol" },
};

/** The same position once the user has entered its price: the account's total can be told. */
const BOND_PRICED: Position = {
  ...BOND,
  price: {
    kind: "priced",
    unit: unit("101.80"),
    day: "22 Oct.",
    ageInDays: 2,
    byHand: true,
    value: eur(101_800),
  },
};

const PACIFIC: Position = {
  id: "pacific",
  name: "Pacific Index ETF",
  isin: "XX0000000051",
  quantity: "2.5",
  averageCost: unit("100.0000"),
  cost: eur(25_000),
  price: { kind: "missing", reason: "switched-off" },
};

const SMALL: Position = {
  id: "small",
  name: "Small Caps ETF",
  isin: "XX0000000069",
  quantity: "3",
  averageCost: unit("100.0000"),
  cost: eur(30_000),
  price: { kind: "missing", reason: "not-fetched" },
};

type ScenarioName = "partial" | "all-priced" | "no-price-reasons";

/** By name, as the account holds them. */
const SCENARIOS = {
  partial: [EMERGING, BOND, GREEN, WORLD],
  "all-priced": [EMERGING, BOND_PRICED, GREEN, WORLD],
  "no-price-reasons": [BOND, PACIFIC, SMALL, WORLD],
} as const satisfies { [Name in ScenarioName]: ReadonlyArray<Position> };

type PositionsProps = { positions: ReadonlyArray<Position> };

/** The account's value: every position at its last price, plus the cash; null if one has none. */
function totalOf(positions: ReadonlyArray<Position>): Money | null {
  let minor = CASH.minor;

  for (const position of positions) {
    if (position.price.kind === "missing") {
      return null;
    }

    minor += position.price.value.minor;
  }

  return eur(minor);
}

function costOf(positions: ReadonlyArray<Position>): Money {
  return eur(positions.reduce((sum, position) => sum + position.cost.minor, 0));
}

const isStale = (price: Priced) => price.ageInDays > STALE_AFTER_DAYS;

/** A grey stand-in for a button: the neutral one is dark, never the accent colour. */
function GrayButton({
  children,
  tone = "plain",
  size = "sm",
}: {
  children: string;
  tone?: "plain" | "strong" | "ghost";
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md font-medium whitespace-nowrap",
        size === "sm" ? "h-8 px-3 text-xs" : "h-9 px-4 text-sm",
        tone === "plain" && "border border-input bg-card",
        tone === "strong" && "bg-foreground text-background",
        tone === "ghost" && "bg-transparent",
      )}
    >
      {children}
    </button>
  );
}

/** A grey stand-in for a field: its label, a box holding its value, and a line of help. */
function MockField({
  label,
  hint,
  dimmed = false,
  children,
}: {
  label: string;
  hint?: string;
  dimmed?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", dimmed && "opacity-50")}>
      <span className="text-sm font-medium">{label}</span>
      <div className="flex h-9 items-center justify-between gap-2 rounded-md border border-input bg-card px-3 text-sm">
        {children}
      </div>
      {hint === undefined ? null : <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** A grey stand-in for a switch: the dark track when on, the thumb at its end. */
function GraySwitch({ on, label }: { on: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={cn(
        "inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5",
        on ? "justify-end bg-foreground" : "justify-start bg-input",
      )}
    >
      <span className={cn("size-4 rounded-full shadow-sm", on ? "bg-background" : "bg-card")} />
    </button>
  );
}

function StaleNote({ days }: { days: number }) {
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      <Icon name="warning" size="sm" />
      {`Stale · ${days} days old`}
    </span>
  );
}

function AccountHead() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-lg font-semibold">Northbank PEA</h1>
      <Chip>PEA</Chip>
      <Chip>Northbank</Chip>
    </div>
  );
}

/**
 * The account's figures: its value first (the total of the positions at their last price and the
 * cash), told only when every position has a price; otherwise a dash that says what is missing.
 */
function Figures({ positions }: PositionsProps) {
  const total = totalOf(positions);
  const missing = positions.filter((position) => position.price.kind === "missing").length;

  return (
    <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
      <FigureBox label="Value">
        {total === null ? (
          <>
            <span className="text-xl font-semibold text-muted-foreground">—</span>
            <span className="text-xs text-muted-foreground">
              {missing === 1 ? "1 position has no price" : `${missing} positions have no price`}
            </span>
          </>
        ) : (
          <>
            <span className="text-xl font-semibold tabular-nums">{money(total)}</span>
            <span className="text-xs text-muted-foreground">At last prices, with cash</span>
          </>
        )}
      </FigureBox>
      <FigureBox label="Positions at cost">
        <span className="text-xl font-semibold tabular-nums">{money(costOf(positions))}</span>
      </FigureBox>
      <FigureBox label="Cash">
        <span className="text-xl font-semibold tabular-nums">{money(CASH)}</span>
      </FigureBox>
    </div>
  );
}

const headClasses = "py-2 pr-3 text-xs font-medium text-muted-foreground";

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function Head({ children, end = false }: { children: string; end?: boolean }) {
  return (
    <th scope="col" className={cn(headClasses, end && "text-right")}>
      {children}
    </th>
  );
}

function MissingNote({ reason }: { reason: MissingReason }) {
  return (
    <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
      <Icon name="warning" size="sm" />
      {REASONS[reason]}
    </span>
  );
}

/**
 * Variant A: the price, the day of the price and the value as three more columns of the existing
 * table, after the cost. A stale price and a hand-entered one say so under their day; a position
 * with no price says why under its name, shows "Enter a price" in the price's place and keeps its
 * cost as its value, marked "at cost". On a phone each position is a card: its name and ISIN, then
 * a line each for the units, the cost, the price and the value.
 */
function PositionsA({ positions }: PositionsProps) {
  return (
    <>
      <table className="hidden w-full text-sm tabular-nums md:table">
        <caption className="sr-only">Positions of Northbank PEA, at their last price</caption>
        <thead>
          <tr className="border-b text-left">
            <Head>Position</Head>
            <Head>ISIN</Head>
            <Head end>Units</Head>
            <Head end>Average cost</Head>
            <Head end>Cost</Head>
            <Head end>Price</Head>
            <Head end>As of</Head>
            <th scope="col" className={cn(headClasses, "pr-0 text-right")}>
              Value
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {positions.map((position) => {
            const { price } = position;

            return (
              <tr key={position.id}>
                <th scope="row" className="py-3 pr-3 text-left align-top font-medium break-words">
                  <span className="flex flex-col gap-0.5">
                    <span>{position.name}</span>
                    {price.kind === "missing" ? <MissingNote reason={price.reason} /> : null}
                  </span>
                </th>
                <td className="py-3 pr-3 align-top font-mono text-xs text-muted-foreground">
                  {position.isin}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {formatQuantity(position.quantity, LOCALE)}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {formatUnitAmount(position.averageCost, LOCALE)}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {money(position.cost)}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {price.kind === "priced" ? (
                    formatUnitAmount(price.unit, LOCALE)
                  ) : (
                    <GrayButton>Enter a price</GrayButton>
                  )}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {price.kind === "priced" ? (
                    <span className="flex flex-col items-end gap-0.5">
                      <span>{price.day}</span>
                      {isStale(price) ? <StaleNote days={price.ageInDays} /> : null}
                      {price.byHand ? (
                        <span className="text-xs text-muted-foreground">Entered by hand</span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="py-3 text-right align-top whitespace-nowrap">
                  {price.kind === "priced" ? (
                    <span className="font-medium">{money(price.value)}</span>
                  ) : (
                    <span className="flex flex-col items-end gap-0.5 text-muted-foreground">
                      <span className="font-medium">{money(position.cost)}</span>
                      <span className="text-xs">at cost</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          <tr>
            <th scope="row" className="py-3 pr-3 text-left font-medium">
              Cash
            </th>
            <td colSpan={6} />
            <td className="py-3 text-right">{money(CASH)}</td>
          </tr>
        </tbody>
      </table>
      <ul
        aria-label="Positions of Northbank PEA, at their last price"
        className="flex flex-col divide-y text-sm md:hidden"
      >
        {positions.map((position) => {
          const { price } = position;

          return (
            <li key={position.id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{position.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{position.isin}</span>
              </div>
              <dl className="flex flex-col gap-1 tabular-nums">
                <Line label="Units">{formatQuantity(position.quantity, LOCALE)}</Line>
                <Line label="Cost">{money(position.cost)}</Line>
                {price.kind === "priced" ? (
                  <>
                    <Line label="Price">
                      <span className="flex flex-col items-end gap-0.5">
                        <span>{`${formatUnitAmount(price.unit, LOCALE)} · ${price.day}`}</span>
                        {isStale(price) ? <StaleNote days={price.ageInDays} /> : null}
                        {price.byHand ? (
                          <span className="text-xs text-muted-foreground">Entered by hand</span>
                        ) : null}
                      </span>
                    </Line>
                    <Line label="Value">
                      <span className="font-medium">{money(price.value)}</span>
                    </Line>
                  </>
                ) : (
                  <>
                    <Line label="Price">
                      <span className="text-muted-foreground">—</span>
                    </Line>
                    <Line label="Value">
                      <span className="flex flex-col items-end gap-0.5 text-muted-foreground">
                        <span className="font-medium">{money(position.cost)}</span>
                        <span className="text-xs">at cost</span>
                      </span>
                    </Line>
                  </>
                )}
              </dl>
              {price.kind === "missing" ? (
                <div className="flex items-center justify-between gap-3">
                  <MissingNote reason={price.reason} />
                  <GrayButton>Enter a price</GrayButton>
                </div>
              ) : null}
            </li>
          );
        })}
        <li className="flex items-center justify-between py-3 font-medium">
          <span>Cash</span>
          <span className="tabular-nums">{money(CASH)}</span>
        </li>
      </ul>
    </>
  );
}

/** Variant B's value: the main figure, with the price and its day under it, and a status chip. */
function ValueOfB({ position }: { position: Position }) {
  const { price } = position;

  if (price.kind === "missing") {
    return (
      <span className="flex flex-col items-end gap-1">
        <span className="font-medium text-muted-foreground">{money(position.cost)}</span>
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          <Chip>At cost</Chip>
          <GrayButton>Enter a price</GrayButton>
        </span>
      </span>
    );
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <span className="font-medium">{money(price.value)}</span>
      <span className="flex flex-wrap items-center justify-end gap-1.5 text-xs text-muted-foreground">
        <span>{`${formatUnitAmount(price.unit, LOCALE)} · ${price.day}`}</span>
        {isStale(price) ? <Chip>{`Stale · ${price.ageInDays} days`}</Chip> : null}
        {price.byHand ? <Chip>By hand</Chip> : null}
      </span>
    </span>
  );
}

/**
 * Variant B: the value as the main figure of each position, in the last column, with the price and
 * its day as a second line under it; a stale price, a hand-entered one and a position at cost each
 * carry a small chip on that line, and a position with no price says why under its name. The table
 * keeps its columns; on a phone the ISIN, the units and the cost go under the name, so that the
 * name and the value are side by side.
 */
function PositionsB({ positions }: PositionsProps) {
  return (
    <table className="w-full text-sm tabular-nums">
      <caption className="sr-only">Positions of Northbank PEA, at their last price</caption>
      <thead>
        <tr className="border-b text-left">
          <Head>Position</Head>
          <th scope="col" className={cn(headClasses, "hidden sm:table-cell")}>
            ISIN
          </th>
          <th scope="col" className={cn(headClasses, "hidden text-right sm:table-cell")}>
            Units
          </th>
          <th scope="col" className={cn(headClasses, "hidden text-right sm:table-cell")}>
            Cost
          </th>
          <th scope="col" className={cn(headClasses, "pr-0 text-right")}>
            Value
          </th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {positions.map((position) => (
          <tr key={position.id}>
            <th scope="row" className="py-3 pr-3 text-left align-top font-medium break-words">
              <span className="flex flex-col gap-0.5">
                <span>{position.name}</span>
                <span className="font-mono text-xs font-normal text-muted-foreground sm:hidden">
                  {position.isin}
                </span>
                <span className="text-xs font-normal text-muted-foreground sm:hidden">
                  {`${formatQuantity(position.quantity, LOCALE)} units · cost ${money(position.cost)}`}
                </span>
                {position.price.kind === "missing" ? (
                  <MissingNote reason={position.price.reason} />
                ) : null}
              </span>
            </th>
            <td className="hidden py-3 pr-3 align-top font-mono text-xs text-muted-foreground sm:table-cell">
              {position.isin}
            </td>
            <td className="hidden py-3 pr-3 text-right align-top whitespace-nowrap sm:table-cell">
              {formatQuantity(position.quantity, LOCALE)}
            </td>
            <td className="hidden py-3 pr-3 text-right align-top whitespace-nowrap sm:table-cell">
              {money(position.cost)}
            </td>
            <td className="py-3 text-right align-top">
              <ValueOfB position={position} />
            </td>
          </tr>
        ))}
        <tr>
          <th scope="row" className="py-3 pr-3 text-left font-medium">
            Cash
          </th>
          <td colSpan={3} className="hidden sm:table-cell" />
          <td className="py-3 text-right">{money(CASH)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function Variant({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-t pt-6">
      <header className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground">{note}</p>
      </header>
      {children}
    </section>
  );
}

/** Both variants, one over the other, on the same positions. */
function PositionsMockup({ scenario }: { scenario: ScenarioName }) {
  const positions = SCENARIOS[scenario];

  return (
    <div className="flex max-w-6xl flex-col gap-8 p-4 md:p-8">
      <Variant
        title="Variant A · price, day and value as columns"
        note="Desktop: three more columns in the table. Phone: a card per position, with a line each for price and value."
      >
        <AccountHead />
        <Figures positions={positions} />
        <PositionsA positions={positions} />
      </Variant>
      <Variant
        title="Variant B · value as the main figure"
        note="Price and day as a second line under the value; stale, by hand and at cost as a small chip."
      >
        <AccountHead />
        <Figures positions={positions} />
        <PositionsB positions={positions} />
      </Variant>
    </div>
  );
}

/**
 * The sheet that enters a price by hand, over the positions' list (variant B behind it): from a
 * position with no price, "Enter a price". The day cannot be after today; the price is for one
 * unit, in the currency of the security. The sheet is the shared one, drawn open in place; its
 * fields are grey stand-ins.
 */
const HAND_PRICE_NOTE =
  "Until a price is fetched or entered, this position stays shown at its cost, €1,000.00.";

function HandPriceMockup() {
  return (
    <>
      <div className="flex max-w-6xl flex-col gap-6 p-4 md:p-8">
        <AccountHead />
        <Figures positions={SCENARIOS.partial} />
        <PositionsB positions={SCENARIOS.partial} />
      </div>
      <Sheet
        open
        appear={false}
        onOpenChange={() => undefined}
        title="Enter a price"
        description="Euro bond fund · XX0000000035 · 10 units held"
        actions={
          <>
            <GrayButton tone="ghost" size="md">
              Cancel
            </GrayButton>
            <GrayButton tone="strong" size="md">
              Save the price
            </GrayButton>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <p className="text-muted-foreground">{HAND_PRICE_NOTE}</p>
          <MockField label="Day" hint="Not after today.">
            <span>24 Oct. 2026</span>
            <span className="flex text-muted-foreground">
              <Icon name="calendar" />
            </span>
          </MockField>
          <MockField label="Price" hint="For one unit, in euros, the currency of the security.">
            <span className="tabular-nums">101.80</span>
            <span className="text-muted-foreground">EUR</span>
          </MockField>
        </div>
      </Sheet>
    </>
  );
}

type PricesState = "worked" | "failed" | "off";

const LAST_WORKED = {
  worked: "24 Oct. 2026, 06:00 · 4 prices",
  failed: "22 Oct. 2026, 06:00 · 4 prices",
  off: "23 Oct. 2026, 06:00 · 4 prices",
} as const satisfies { [State in PricesState]: string };

const FAILED_NOTE =
  "The source did not answer. Gousset tries again tomorrow at 06:00; the prices held keep their day.";

const OFF_NOTE =
  "No price is fetched. Positions keep their last price, which turns stale after 5 days; a price can still be entered by hand.";

const SWITCH_HELP =
  "Once a day, Gousset asks the source for the last price of each security held in an investment account.";

const SOURCE_HELP = "Only the ISIN of each security is sent to the source, nothing else.";

/** What the job says of itself under the switch, and the note a state adds. */
function JobLines({ state }: { state: PricesState }) {
  return (
    <div className="flex flex-col gap-3 border-t pt-4 text-sm">
      <dl className="flex flex-col gap-2">
        <Line label="Last worked">{LAST_WORKED[state]}</Line>
        <Line label="Last failed">{state === "failed" ? "24 Oct. 2026, 06:00" : "Never"}</Line>
      </dl>
      {state === "failed" ? (
        <p className="flex items-start gap-2 rounded-md bg-muted p-3 text-xs">
          <Icon name="warning" size="sm" />
          {FAILED_NOTE}
        </p>
      ) : null}
      {state === "off" ? (
        <p className="flex items-start gap-2 rounded-md bg-muted p-3 text-xs">
          <Icon name="info" size="sm" />
          {OFF_NOTE}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The administrator's "Prices" section of the settings: a switch that takes effect at once, the
 * source (a select with one choice, "Yahoo Finance", and a line saying what is sent), and when the
 * job last worked and last failed. Off, the source is dimmed.
 */
function PricesCard({ state }: { state: PricesState }) {
  const on = state !== "off";

  return (
    <Card
      title="Prices"
      description="For everyone on this installation. Only the administrator sees this section."
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Fetch prices daily</span>
            <span className="text-xs text-muted-foreground">{SWITCH_HELP}</span>
          </div>
          <GraySwitch on={on} label="Fetch prices daily" />
        </div>
        <MockField label="Source" hint={SOURCE_HELP} dimmed={!on}>
          <span>Yahoo Finance</span>
          <span className="flex text-muted-foreground">
            <Icon name="selector" />
          </span>
        </MockField>
        <JobLines state={state} />
      </div>
    </Card>
  );
}

function SettingsMockup() {
  return (
    <div className="flex max-w-2xl flex-col gap-8 p-4 md:p-8">
      <section className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">On, the last fetch worked</p>
        <PricesCard state="worked" />
      </section>
      <section className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">On, the last fetch failed</p>
        <PricesCard state="failed" />
      </section>
      <section className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">Off</p>
        <PricesCard state="off" />
      </section>
    </div>
  );
}

/**
 * #251's mockups: daily prices of investment positions, in grey, to choose a design from. Not
 * components, and removed once the design is chosen. The screenshots' clock is the 24th of October
 * 2026, so a price of the 16th is 8 days old, past the 5 days after which it is stale.
 *
 * Motion, were these built: the rows fade and slide up on first paint (200 ms, staggered) and a
 * value that changes rolls to its new figure (200 ms), as the positions' table does; the sheet that
 * enters a price slides in from its edge (the right on a wide screen, the bottom on a phone) in
 * 300 ms, ease-out, and out in 200 ms, ease-in, while its backdrop fades; the settings' switch
 * moves in 150 ms and shows it is being saved. All of it is cut under reduced motion.
 */
const meta = {
  title: "Mockups/Prices",
  component: PositionsMockup,
  parameters: { layout: "fullscreen" },
  args: { scenario: "partial" },
} satisfies Meta<typeof PositionsMockup>;

export default meta;

type Story = StoryObj<typeof meta>;

const PHONE = { viewport: { value: "mobile1", isRotated: false } } as const;

/**
 * The positions' list, both variants over the same positions: a fresh price, a stale one (8 days),
 * a price entered by hand, and one with no symbol found at the source, shown at cost with "Enter a
 * price". The account's value is a dash, as one position has no price.
 */
export const Positions: Story = {};

export const PositionsPhone: Story = { globals: PHONE };

/** Every position has a price: the account's value is told, the cash included. */
export const PositionsAllPriced: Story = { args: { scenario: "all-priced" } };

export const PositionsAllPricedPhone: Story = {
  args: { scenario: "all-priced" },
  globals: PHONE,
};

/** The three reasons a position has no price: no symbol found, fetching switched off, not yet. */
export const PositionsNoPriceReasons: Story = { args: { scenario: "no-price-reasons" } };

export const PositionsNoPriceReasonsPhone: Story = {
  args: { scenario: "no-price-reasons" },
  globals: PHONE,
};

/** From the right on a wide screen. */
export const HandPrice: Story = { render: () => <HandPriceMockup /> };

/** A bottom sheet on a phone. */
export const HandPricePhone: Story = { render: () => <HandPriceMockup />, globals: PHONE };

/** The administrator's section, in three states: on and working, on and failed, off. */
export const Settings: Story = { render: () => <SettingsMockup /> };

export const SettingsPhone: Story = { render: () => <SettingsMockup />, globals: PHONE };
