import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { usePageLanguage } from "../hooks/use-page-language";
import { formatMoney, formatQuantity, formatRate, formatUnitAmount } from "../lib/money";
import type { Money, UnitAmount } from "../lib/money";
import { staggerDelay } from "../lib/stagger";
import { cn } from "../lib/utils";
import { FigureBox } from "./account-figures";
import { Amount, AmountSkeleton } from "./amount";
import { Breakdown } from "./breakdown";
import { Button } from "./button";
import { Chip } from "./chip";
import { DatePicker } from "./date-picker";
import { Dialog } from "./dialog";
import { FormMessage } from "./form-message";
import { Icon } from "./icon";
import type { IconName } from "./icon";
import { IconButton } from "./icon-button";
import { Menu, MenuItem, MenuSeparator } from "./menu";
import { MoneyField } from "./money-field";
import { Select } from "./select";
import { Sheet } from "./sheet";
import { Skeleton, SkeletonFrame } from "./skeleton";
import { TextField } from "./text-field";
import { ValueChart } from "./value-chart";
import type { ValueDay } from "./value-chart";

// An investment account's page (docs/wireframes, screen 4; #250): its figures, its positions by
// ISIN and its operations, at cost and at their latest price (#251), and the price entered by hand.
// Its head reads at a glance (#399): the value large, then its gain, net contributions and
// annualised return (#252) on one line; its cost and cash only when it holds positions, with their
// split by security. Over all accounts, a strip says the same by currency, with their chart.

/** What an operation is, in the order the form offers them. */
const INVESTMENT_KINDS = ["deposit", "withdrawal", "purchase", "sale", "dividend", "fee"] as const;

export type InvestmentKind = (typeof INVESTMENT_KINDS)[number];

/**
 * Money in or out of the account (a deposit, a withdrawal), told apart from what happens inside it
 * (a trade, a dividend, a fee) by its icon: the wireframe's note 5.
 */
const KIND_ICONS = {
  deposit: "transfer",
  withdrawal: "transfer",
  purchase: "investments",
  sale: "investments",
  dividend: "savings",
  fee: "merchant",
} as const satisfies { [Kind in InvestmentKind]: IconName };

export type InvestmentFiguresProps = {
  /** The account's institution, as a chip ("Northbank"). */
  institution?: string;
  /** Its tax envelope, already worded, as a chip ("PEA"). */
  envelope?: string;
  /** Said as a chip when the account is closed, already worded ("Closed on 3 Feb."). */
  closed?: string;
  /**
   * Its cash and what its open positions cost: only for an account kept by its lines that holds
   * positions. Left out (an account kept by its balance, all cash; one holding nothing, worth its
   * cash), neither they nor the total at cost are shown: no figure twice.
   */
  holdings?: { cash: Money; positionsCost: Money };
  /**
   * The day of the balance its value is, already worded ("20 Nov."): an account kept by its
   * balance. Left out, its value is at the latest prices, with its cash.
   */
  notedOn?: string;
  /**
   * Its value (#251): its positions at their latest price, with its cash, told only when every
   * open position is valued in its currency; otherwise why not, already worded ("1 position has no
   * price in EUR"). Left out, the row has no value.
   */
  value?: { withCash: Money } | { missing: string };
  /** Its net contributions (#252): over all time, and by calendar year, oldest first. */
  contributed?: ContributionsFigure;
  /** Its gain (#252); or, already worded, why it is not told. */
  gain?: GainFigure | { missing: string };
  /** Its annualised return (#252); or, already worded, why it is not told. */
  annualised?: RateFigure | { missing: string };
};

/** A gain: the value less what was put in, its realised and latent parts adding up to it. */
export type GainFigure = {
  total: Money;
  /** The total over what was put in, as a fraction (0.072 is 7.2 %); null when nothing net was. */
  percent: number | null;
  /** Its realised and latent parts; null when they are not told apart (#370): no line for them. */
  parts: { realised: Money; latent: Money } | null;
};

/** Net contributions: over all time, and by calendar year, oldest first. */
export type ContributionsFigure = {
  total: Money;
  byYear: ReadonlyArray<{ year: string; amount: Money }>;
};

/** A yearly rate, as a fraction (0.064 is 6.4 % a year), since a day already worded. */
export type RateFigure = { rate: number; since: string };

/** A figure not told: a dash, and why beside it. */
function NotTold({ why }: { why: string }) {
  return (
    <>
      <span aria-hidden="true" className="font-semibold text-muted-foreground">
        —
      </span>
      <span className="text-xs text-muted-foreground">{why}</span>
    </>
  );
}

/** One figure of the head's line: what it is, its value, a note under it. */
function HeadFigure({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap items-baseline gap-x-2">{children}</dd>
      {note === undefined || note === "" ? null : (
        <dd className="text-xs text-muted-foreground">{note}</dd>
      )}
    </div>
  );
}

/** The gain: its amount and share, its realised and latent parts under it; or why not. */
function GainLine({ gain }: { gain: GainFigure | { missing: string } }) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  if ("missing" in gain) {
    return (
      <HeadFigure label={messages.gain}>
        <NotTold why={gain.missing} />
      </HeadFigure>
    );
  }

  const signed = (money: Money) => formatMoney(money, { locale, sign: "always" });
  const { parts } = gain;

  return (
    <HeadFigure
      label={messages.gain}
      note={
        parts === null
          ? undefined
          : messages.gainParts(signed(parts.realised), signed(parts.latent))
      }
    >
      <Amount value={gain.total} size="md" sign="always" locale={locale} />
      {gain.percent === null ? null : (
        <span className="text-sm font-medium text-muted-foreground tabular-nums">
          {formatRate(gain.percent, { locale, sign: "always" })}
        </span>
      )}
    </HeadFigure>
  );
}

/** The net contributions, each year's under them. */
function ContributedLine({ contributed }: { contributed: ContributionsFigure }) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  const years = contributed.byYear.map((each) =>
    messages.contributedYear(each.year, formatMoney(each.amount, { locale })),
  );

  return (
    <HeadFigure label={messages.contributed} note={years.join(" · ")}>
      <Amount value={contributed.total} size="md" locale={locale} />
    </HeadFigure>
  );
}

/** The annualised return, since when; or why not. */
function AnnualisedLine({ annualised }: { annualised: RateFigure | { missing: string } }) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  if ("missing" in annualised) {
    return (
      <HeadFigure label={messages.annualised}>
        <NotTold why={annualised.missing} />
      </HeadFigure>
    );
  }

  return (
    <HeadFigure label={messages.annualised} note={messages.rateSince(annualised.since)}>
      <span className="text-base font-medium tabular-nums">
        {formatRate(annualised.rate, { locale, sign: "always" })}
      </span>
    </HeadFigure>
  );
}

/**
 * An investment account's head (docs/wireframes, screen 4, block 1; #399): its institution and
 * envelope as chips; its value large, at the latest prices with its cash (#251) or its latest noted
 * balance (#370); under it, one line with its gain (amount and share of what was put in, its
 * realised and latent parts under it when they are told apart, #370), its net contributions (each
 * year's under them) and its annualised return since its first flow (#252). A figure that cannot be
 * told is a dash, with why beside it. Only an account kept by its lines that holds positions shows
 * its total at cost, its positions at cost and its cash, in boxes under the head: on any other,
 * they would repeat its value.
 *
 * Motion: when a figure changes (an operation entered, a price entered), its digits roll to the
 * new value (200 ms, ease-out; `Amount`); a rate or a share changes at once. Cut under reduced
 * motion.
 */
export function InvestmentFigures({
  institution,
  envelope,
  closed,
  holdings,
  notedOn,
  value,
  contributed,
  gain,
  annualised,
}: InvestmentFiguresProps) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const hasChips = institution !== undefined || envelope !== undefined || closed !== undefined;
  const hasLine = contributed !== undefined || gain !== undefined || annualised !== undefined;

  return (
    <div data-slot="investment-figures" className="flex flex-col gap-4">
      {hasChips ? (
        <div className="flex flex-wrap gap-2">
          {envelope === undefined ? null : <Chip>{envelope}</Chip>}
          {institution === undefined ? null : <Chip>{institution}</Chip>}
          {closed === undefined ? null : <Chip>{closed}</Chip>}
        </div>
      ) : null}
      {value === undefined ? null : (
        <div data-slot="investment-value" className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{messages.value}</span>
          {"withCash" in value ? (
            <>
              <Amount value={value.withCash} size="lg" locale={locale} />
              <span className="text-xs text-muted-foreground">
                {notedOn === undefined ? messages.valueNote : messages.valueNotedOn(notedOn)}
              </span>
            </>
          ) : (
            <span className="flex flex-wrap items-baseline gap-x-2">
              <NotTold why={value.missing} />
            </span>
          )}
        </div>
      )}
      {hasLine ? (
        <dl data-slot="investment-returns" className="flex flex-wrap gap-x-8 gap-y-3">
          {gain === undefined ? null : <GainLine gain={gain} />}
          {contributed === undefined ? null : <ContributedLine contributed={contributed} />}
          {annualised === undefined ? null : <AnnualisedLine annualised={annualised} />}
        </dl>
      ) : null}
      {holdings === undefined ? null : (
        <div data-slot="investment-costs" className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
          <FigureBox label={messages.totalAtCost}>
            <Amount
              value={{
                ...holdings.cash,
                minor: holdings.cash.minor + holdings.positionsCost.minor,
              }}
              size="md"
              locale={locale}
            />
          </FigureBox>
          <FigureBox label={messages.positionsAtCost}>
            <Amount value={holdings.positionsCost} size="md" locale={locale} />
          </FigureBox>
          <FigureBox label={messages.cash}>
            <Amount value={holdings.cash} size="md" locale={locale} />
          </FigureBox>
        </div>
      )}
    </div>
  );
}

/** `InvestmentFigures` on its way: the chips' place, the value, the line of three figures. */
export function InvestmentFiguresSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4">
        <div className="flex gap-2">
          <Skeleton className="h-5 w-12 rounded-full" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
        <div className="flex flex-col gap-1">
          <Skeleton className="h-3 w-12" />
          <AmountSkeleton size="lg" />
          <Skeleton className="h-3 w-32" />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          {Array.from({ length: 3 }, (_, index) => (
            <div key={index} className="flex flex-col gap-1">
              <Skeleton className="h-3 w-20" />
              <AmountSkeleton size="md" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonFrame>
  );
}

/** One security's share of an account's positions at their value. */
export type SplitRow = { id: string; name: string; value: Money };

/**
 * An account's positions split by security (#399): each one's value at its latest price, a bar
 * of it against the largest, largest first; the cash apart, under them. Drawn only when every
 * position is valued in the account's currency, as its value is. A security's name is never cut
 * (#494): it wraps where its column ends.
 *
 * Motion: drawn at once when it appears; when a price changes, each bar moves to its new length in
 * 200 ms (ease-out) and the amounts roll (`Breakdown`); cut under reduced motion.
 */
export function PositionSplit({
  positions,
  cash,
  label,
}: {
  positions: ReadonlyArray<SplitRow>;
  cash: Money;
  /** What the split shows, for assistive technology: "Northbank PEA by security". */
  label: string;
}) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  return (
    <section aria-label={label} data-slot="position-split" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{messages.split}</h3>
      <Breakdown
        rows={positions
          .toSorted((a, b) => b.value.minor - a.value.minor)
          .map((each) => ({ id: each.id, name: each.name, amount: each.value }))}
        footnote={messages.cashApart(formatMoney(cash, { locale }))}
        wholeNames
      />
    </section>
  );
}

/** The returns over every investment account of one currency whose gain is told (#252). */
export type OverallFigures = {
  /** Their currency: amounts of two currencies are never added up. */
  currency: string;
  contributed: Money;
  gain: { total: Money; percent: number | null };
  /** A yearly rate, as a fraction; or, already worded, why none is told. */
  annualised: { rate: number } | { missing: string };
  /** The accounts of the currency left out, already worded; left out when none is. */
  leftOut?: string;
  /**
   * Their value over time with their net contributions beneath it (#399), over every account of
   * the currency; left out or empty, no chart.
   */
  history?: ReadonlyArray<ValueDay>;
};

/** One figure of the strip over all accounts: what it is, then its value. */
function OverallLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-baseline gap-2">{children}</dd>
    </div>
  );
}

/**
 * The returns over all investment accounts (#252; mockup A), one strip per currency above the
 * account's blocks: their net contributions, their gain and its share, and their annualised return
 * or why none is told; under them, the accounts left out, then the chart of their value over time
 * and their net contributions beneath it (#399), as an account's own. Its figures wrap on a phone.
 *
 * Motion: an amount that changes rolls to its new value (200 ms, ease-out; `Amount`); a rate
 * changes at once; the chart's lines are uncovered from the left in 300 ms (`ValueChart`). Cut
 * under reduced motion.
 */
export function InvestmentsOverall({ overall }: { overall: ReadonlyArray<OverallFigures> }) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  return (
    <div data-slot="investments-overall" className="flex flex-col gap-3">
      {overall.map((each) => (
        <section key={each.currency} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
          <h2 className="font-medium">{messages.overall(each.currency)}</h2>
          <dl className="flex flex-wrap gap-x-6 gap-y-1">
            <OverallLine label={messages.contributed}>
              <Amount value={each.contributed} size="sm" locale={locale} />
            </OverallLine>
            <OverallLine label={messages.gain}>
              <Amount value={each.gain.total} size="sm" sign="always" locale={locale} />
              {each.gain.percent === null ? null : (
                <span className="text-muted-foreground tabular-nums">
                  {formatRate(each.gain.percent, { locale, sign: "always" })}
                </span>
              )}
            </OverallLine>
            <OverallLine label={messages.annualised}>
              {"missing" in each.annualised ? (
                <span className="text-muted-foreground">{each.annualised.missing}</span>
              ) : (
                <span className="font-medium tabular-nums">
                  {messages.rate(formatRate(each.annualised.rate, { locale, sign: "always" }))}
                </span>
              )}
            </OverallLine>
          </dl>
          {each.leftOut === undefined ? null : (
            <p className="text-xs text-muted-foreground">{each.leftOut}</p>
          )}
          {each.history === undefined || each.history.length === 0 ? null : (
            <ValueChart
              days={each.history}
              currency={each.currency}
              label={messages.overallChart(each.currency)}
              emptyText=""
            />
          )}
        </section>
      ))}
    </div>
  );
}

export type PositionRow = {
  id: string;
  /** The security's name ("World index ETF"). */
  name: string;
  isin: string | null;
  /** Exact, as Gousset holds it (`2.9791`); below zero for an incomplete position. */
  quantity: string;
  /** What one unit held cost; null when nothing is held. */
  averageCost: UnitAmount | null;
  /** What the quantity held cost, fees included. */
  cost: Money;
  /** More was sold than held: some earlier operations are missing. */
  incomplete: boolean;
  /**
   * Its value at its latest price (#251); or, already worded, why it has none ("No symbol found at
   * the source"): it is then shown at cost.
   */
  value: { price: PositionPrice } | { noPrice: string };
  /**
   * Its gain (#252): its value less what the account's cash put into it, and that as a share; or,
   * already worded, why it is not told ("No price"). Left out, the table has no gain column.
   */
  gain?: PositionGain;
};

/** A position's gain, or why it is not told. */
export type PositionGain = { total: Money; percent: number | null } | { missing: string };

/** A position's latest price, and what its units are worth at it. */
export type PositionPrice = {
  /** One unit's price, in the security's currency. */
  unit: UnitAmount;
  /** The price's day, already worded ("14 Nov."). */
  day: string;
  /** The units held at that price, in the security's currency. */
  value: Money;
  /** Entered by hand rather than fetched: it can be deleted. */
  byHand: boolean;
  /** How many days old a stale price is (docs/data-model.md, v0.6); left out while it is fresh. */
  staleDays?: number;
};

export type PositionsTableProps = {
  /** Open positions, by name, as the account holds them. */
  positions: ReadonlyArray<PositionRow>;
  /** The account's cash, its last row. */
  cash: Money;
  /** The table's caption, for screen readers ("Positions of Northbank PEA"). */
  label: string;
  /** Offers to enter a price by hand for any position, priced or not, by its id. */
  onEnterPrice?: (id: string) => void;
  /** Offers to delete a position's price entered by hand, by its id. */
  onDeletePrice?: (id: string) => void;
};

const headClasses = "py-2 pr-3 text-xs font-medium text-muted-foreground";

type PositionsMessages = ReturnType<typeof useUiMessages>["investments"];

/** A warning under a position's name: it is incomplete, or why it has no price. */
function PositionNote({ children }: { children: string }) {
  return (
    <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
      <Icon name="warning" size="sm" />
      {children}
    </span>
  );
}

/** Under a price's day: that it is stale, how old, and that it was entered by hand. */
function PriceNotes({ price, messages }: { price: PositionPrice; messages: PositionsMessages }) {
  return (
    <>
      {price.staleDays === undefined ? null : (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Icon name="warning" size="sm" />
          {messages.stale(price.staleDays)}
        </span>
      )}
      {price.byHand ? (
        <span className="text-xs text-muted-foreground">{messages.enteredByHand}</span>
      ) : null}
    </>
  );
}

/** A position with no price, at its cost, said to be at cost. */
function AtCost({ cost, messages }: { cost: Money; messages: PositionsMessages }) {
  const locale = usePageLanguage();

  return (
    <span className="flex flex-col items-end gap-0.5 text-muted-foreground">
      <Amount value={cost} size="sm" locale={locale} />
      <span className="text-xs">{messages.atCost}</span>
    </span>
  );
}

/** A priced position's menu: enter another price, delete the one entered by hand. */
function PriceMenu({
  position,
  price,
  onEnterPrice,
  onDeletePrice,
}: {
  position: PositionRow;
  price: PositionPrice;
  onEnterPrice: (id: string) => void;
  onDeletePrice: ((id: string) => void) | undefined;
}) {
  const messages = useUiMessages().investments;

  return (
    <Menu
      align="end"
      trigger={<IconButton icon="more" label={messages.priceActions(position.name)} size="sm" />}
    >
      <MenuItem icon="edit" onSelect={() => onEnterPrice(position.id)}>
        {messages.enterPrice}
      </MenuItem>
      {price.byHand && onDeletePrice !== undefined ? (
        <>
          <MenuSeparator />
          <MenuItem icon="delete" destructive onSelect={() => onDeletePrice(position.id)}>
            {messages.deletePrice}
          </MenuItem>
        </>
      ) : null}
    </Menu>
  );
}

/** In a position's price's place when it has none: "Enter a price", or a dash when none can be. */
function EnterPrice({
  id,
  onEnterPrice,
}: {
  id: string;
  onEnterPrice: ((id: string) => void) | undefined;
}) {
  const messages = useUiMessages().investments;

  if (onEnterPrice === undefined) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <Button variant="secondary" size="sm" onClick={() => onEnterPrice(id)}>
      {messages.enterPrice}
    </Button>
  );
}

/** A position's gain and its share, or a dash and why. */
function GainCell({ gain }: { gain: PositionGain }) {
  const locale = usePageLanguage();

  if ("missing" in gain) {
    return (
      <span className="flex flex-col items-end gap-0.5 text-muted-foreground">
        <span aria-hidden="true">—</span>
        <span className="text-xs">{gain.missing}</span>
      </span>
    );
  }

  return (
    <span className="flex flex-col items-end gap-0.5">
      <Amount value={gain.total} size="sm" sign="always" locale={locale} />
      {gain.percent === null ? null : (
        <span className="text-xs text-muted-foreground">
          {formatRate(gain.percent, { locale, sign: "always" })}
        </span>
      )}
    </span>
  );
}

/** One line of a position's card on a phone: what it is, then its figure at the end. */
function CardLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex flex-col items-end gap-0.5 text-right">{children}</dd>
    </div>
  );
}

/**
 * An investment account's positions by ISIN (docs/wireframes, screen 4, block 4), at cost and at
 * their latest price (#251): the security, its ISIN, the units held, their average cost and what
 * they cost, then one unit's price, its day and what the units are worth; then the cash. A stale
 * price and one entered by hand say so under their day. A position with no price says why under its
 * name, offers "Enter a price" in the price's place and shows its cost as its value, "at cost"; a
 * priced one offers to enter another price, or to delete the one entered by hand, in its menu. An
 * incomplete position says that some earlier operations are missing. With their gains (#252), a
 * last column gives each one's gain and its share of what was put in, or a dash and why.
 *
 * On a wide screen it is a table; below Tailwind's `xl` the ISIN goes under the name and the
 * average cost leaves. Below `lg` (a phone, a tablet beside the sidebar) each position is a card:
 * its name and ISIN, then a line each for the units, the cost, the price, the value and the gain.
 *
 * Motion: the rows and the cards fade and slide up on first paint (200 ms, staggered); a cost or a
 * value that changes rolls to its new figure (200 ms); the menu fades and grows out of its button
 * (150 ms, `Menu`). Cut under reduced motion.
 */
export function PositionsTable({
  positions,
  cash,
  label,
  onEnterPrice,
  onDeletePrice,
}: PositionsTableProps) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const withMenu = onEnterPrice !== undefined;
  const withGain = positions.some((each) => each.gain !== undefined);

  return (
    <div data-slot="positions">
      <table className="hidden w-full text-sm tabular-nums lg:table">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className={headClasses}>
              {messages.position}
            </th>
            <th scope="col" className={cn(headClasses, "hidden xl:table-cell")}>
              {messages.isin}
            </th>
            <th scope="col" className={cn(headClasses, "text-right")}>
              {messages.units}
            </th>
            <th scope="col" className={cn(headClasses, "hidden text-right xl:table-cell")}>
              {messages.averageCost}
            </th>
            <th scope="col" className={cn(headClasses, "text-right")}>
              {messages.cost}
            </th>
            <th scope="col" className={cn(headClasses, "text-right")}>
              {messages.price}
            </th>
            <th scope="col" className={cn(headClasses, "text-right")}>
              {messages.asOf}
            </th>
            <th
              scope="col"
              className={cn(headClasses, "text-right", !withMenu && !withGain && "pr-0")}
            >
              {messages.value}
            </th>
            {withGain ? (
              <th scope="col" className={cn(headClasses, "text-right", !withMenu && "pr-0")}>
                {messages.gain}
              </th>
            ) : null}
            {withMenu ? <td /> : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {positions.length === 0 ? (
            <tr>
              <td colSpan={withGain ? 10 : 9} className="py-3 text-muted-foreground">
                {messages.noPosition}
              </td>
            </tr>
          ) : null}
          {positions.map((position, index) => {
            const price = "price" in position.value ? position.value.price : undefined;

            return (
              <tr
                key={position.id}
                className={cn(
                  "animate-in duration-200 fade-in fill-mode-both slide-in-from-bottom-1",
                  staggerDelay(index),
                )}
              >
                <th scope="row" className="py-3 pr-3 text-left align-top font-medium break-words">
                  <span className="flex flex-col gap-0.5">
                    <span>{position.name}</span>
                    {position.isin === null ? null : (
                      <span className="font-mono text-xs font-normal text-muted-foreground xl:hidden">
                        {position.isin}
                      </span>
                    )}
                    {position.incomplete ? (
                      <PositionNote>{messages.incomplete}</PositionNote>
                    ) : null}
                    {"noPrice" in position.value ? (
                      <PositionNote>{position.value.noPrice}</PositionNote>
                    ) : null}
                  </span>
                </th>
                <td className="hidden py-3 pr-3 align-top font-mono text-xs text-muted-foreground xl:table-cell">
                  {position.isin}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {formatQuantity(position.quantity, locale)}
                </td>
                <td className="hidden py-3 pr-3 text-right align-top whitespace-nowrap xl:table-cell">
                  {position.averageCost === null
                    ? null
                    : formatUnitAmount(position.averageCost, locale)}
                </td>
                <td className="py-3 pr-3 text-right align-top">
                  <Amount value={position.cost} size="sm" locale={locale} />
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {price === undefined ? (
                    <EnterPrice id={position.id} onEnterPrice={onEnterPrice} />
                  ) : (
                    formatUnitAmount(price.unit, locale)
                  )}
                </td>
                <td className="py-3 pr-3 text-right align-top whitespace-nowrap">
                  {price === undefined ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <span className="flex flex-col items-end gap-0.5">
                      <span>{price.day}</span>
                      <PriceNotes price={price} messages={messages} />
                    </span>
                  )}
                </td>
                <td className={cn("py-3 text-right align-top", (withMenu || withGain) && "pr-3")}>
                  {price === undefined ? (
                    <AtCost cost={position.cost} messages={messages} />
                  ) : (
                    <Amount value={price.value} size="sm" locale={locale} />
                  )}
                </td>
                {withGain ? (
                  <td className={cn("py-3 text-right align-top", withMenu && "pr-3")}>
                    {position.gain === undefined ? null : <GainCell gain={position.gain} />}
                  </td>
                ) : null}
                {onEnterPrice === undefined ? null : (
                  <td className="w-8 py-2 align-top">
                    {price === undefined ? null : (
                      <PriceMenu
                        position={position}
                        price={price}
                        onEnterPrice={onEnterPrice}
                        onDeletePrice={onDeletePrice}
                      />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
          <tr>
            <th scope="row" className="py-3 pr-3 text-left font-medium">
              {messages.cash}
            </th>
            <td className="hidden xl:table-cell" />
            <td />
            <td className="hidden xl:table-cell" />
            <td />
            <td />
            <td />
            <td className={cn("py-3 text-right", (withMenu || withGain) && "pr-3")}>
              <Amount value={cash} size="sm" locale={locale} />
            </td>
            {withGain ? <td /> : null}
            {withMenu ? <td /> : null}
          </tr>
        </tbody>
      </table>
      <ul aria-label={label} className="flex flex-col divide-y text-sm lg:hidden">
        {positions.length === 0 ? (
          <li className="py-3 text-muted-foreground">{messages.noPosition}</li>
        ) : null}
        {positions.map((position, index) => {
          const price = "price" in position.value ? position.value.price : undefined;

          return (
            <li
              key={position.id}
              className={cn(
                "flex flex-col gap-2 py-3",
                "animate-in duration-200 fade-in fill-mode-both slide-in-from-bottom-1",
                staggerDelay(index),
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium break-words">{position.name}</span>
                  {position.isin === null ? null : (
                    <span className="font-mono text-xs text-muted-foreground">{position.isin}</span>
                  )}
                  {position.incomplete ? <PositionNote>{messages.incomplete}</PositionNote> : null}
                </div>
                {price === undefined || onEnterPrice === undefined ? null : (
                  <PriceMenu
                    position={position}
                    price={price}
                    onEnterPrice={onEnterPrice}
                    onDeletePrice={onDeletePrice}
                  />
                )}
              </div>
              <dl className="flex flex-col gap-1 tabular-nums">
                <CardLine label={messages.units}>
                  {formatQuantity(position.quantity, locale)}
                </CardLine>
                <CardLine label={messages.cost}>
                  <Amount value={position.cost} size="sm" locale={locale} />
                </CardLine>
                <CardLine label={messages.price}>
                  {price === undefined ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <>
                      <span>{`${formatUnitAmount(price.unit, locale)} · ${price.day}`}</span>
                      <PriceNotes price={price} messages={messages} />
                    </>
                  )}
                </CardLine>
                <CardLine label={messages.value}>
                  {price === undefined ? (
                    <AtCost cost={position.cost} messages={messages} />
                  ) : (
                    <Amount value={price.value} size="sm" locale={locale} />
                  )}
                </CardLine>
                {position.gain === undefined ? null : (
                  <CardLine label={messages.gain}>
                    <GainCell gain={position.gain} />
                  </CardLine>
                )}
              </dl>
              {"noPrice" in position.value ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <PositionNote>{position.value.noPrice}</PositionNote>
                  {onEnterPrice === undefined ? null : (
                    <Button variant="secondary" size="sm" onClick={() => onEnterPrice(position.id)}>
                      {messages.enterPrice}
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
        <li className="flex items-center justify-between gap-3 py-3">
          <span className="font-medium">{messages.cash}</span>
          <Amount value={cash} size="sm" locale={locale} />
        </li>
      </ul>
    </div>
  );
}

/** `PositionsTable` on its way: as many rows as it will show, then the cash's, same heights. */
export function PositionsTableSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        <div className="flex h-9 items-center">
          <Skeleton className="h-3 w-16" />
        </div>
        {Array.from({ length: rows + 1 }, (_, row) => (
          <div key={row} className="flex h-12 items-center gap-3">
            <Skeleton className="h-3.5 min-w-0 flex-1" />
            <Skeleton className="h-3.5 w-12 shrink-0" />
            <Skeleton className="h-3.5 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}

export type InvestmentOperationRow = {
  id: string;
  /** Already worded ("14 Oct."). */
  day: string;
  kind: InvestmentKind;
  /** The cash it moved, signed: a purchase's is negative. */
  amount: Money;
  /** A purchase's, a sale's and a dividend's security; a fee's when it names one. */
  security: string | null;
  /** A purchase's and a sale's, exact (`2.9791`). */
  quantity: string | null;
  /** A dividend's withholding tax, said after its security when there is one. */
  fees: Money;
  /** A deposit or a withdrawal paired with the other account's line, as a transfer. */
  paired: boolean;
};

export type InvestmentOperationsProps = {
  /** Newest first, as the page orders them. */
  rows: ReadonlyArray<InvestmentOperationRow>;
  /** What the list is, for screen readers ("Operations of Northbank PEA"). */
  label: string;
  /** The row just entered or corrected: it slides in from the side. */
  justChanged?: string;
  /** Offers to correct each row; left out, the rows are read only. */
  onCorrect?: (id: string) => void;
  /** Offers to delete each row. */
  onDelete?: (id: string) => void;
  /** "Show older operations": left out, every operation is shown. */
  onShowOlder?: () => void;
  loadingOlder?: boolean;
  /** Shown under the button when loading older operations failed. */
  olderError?: string;
  /** The page's own words for an account with no operation; a general sentence otherwise. */
  emptyText?: string;
};

/** What a row says after its kind: its units and security, or what else tells it apart. */
function detailOf(
  row: InvestmentOperationRow,
  messages: ReturnType<typeof useUiMessages>["investments"],
  locale: string,
): string | null {
  switch (row.kind) {
    case "purchase":
    case "sale": {
      return row.quantity === null || row.security === null
        ? row.security
        : messages.unitsOf(
            Number(row.quantity),
            formatQuantity(row.quantity, locale),
            row.security,
          );
    }

    case "dividend": {
      const tax = row.fees.minor > 0 ? messages.tax(formatMoney(row.fees, { locale })) : null;

      return [row.security, tax].filter((part) => part !== null).join(", ") || null;
    }

    case "fee": {
      return row.security;
    }

    case "deposit":
    case "withdrawal": {
      return row.paired ? messages.betweenAccounts : null;
    }
  }
}

/**
 * An investment account's operations (docs/wireframes, screen 4, block 5), newest first: the day,
 * the kind with its icon, what it moved (units of a security, a dividend's tax), and the cash,
 * money in coloured as the operations screen colours it. A deposit and a withdrawal (money coming
 * in or going out of the account) wear the transfer's icon, a trade the investments', so that the
 * two never read alike. `onCorrect` and `onDelete` add a row's buttons; `onShowOlder` a button
 * under the list.
 *
 * Motion: the row just entered or corrected slides in from the side and fades in (200 ms,
 * ease-out), as a newly added account does; a deleted row leaves at once. Cut under reduced
 * motion.
 */
export function InvestmentOperations({
  rows,
  label,
  justChanged,
  onCorrect,
  onDelete,
  onShowOlder,
  loadingOlder,
  olderError,
  emptyText,
}: InvestmentOperationsProps) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();

  if (rows.length === 0) {
    return (
      <p
        data-slot="investment-operations"
        className="flex min-h-10 items-center text-sm text-muted-foreground"
      >
        {emptyText ?? messages.noOperation}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={label} data-slot="investment-operations" className="flex flex-col divide-y">
        {rows.map((row) => {
          const detail = detailOf(row, messages, locale);

          return (
            <li
              key={row.id}
              data-kind={row.kind}
              className={cn(
                "flex min-h-12 items-center gap-3 py-2 text-sm",
                row.id === justChanged &&
                  "animate-in duration-200 ease-out fade-in fill-mode-both slide-in-from-left-2",
              )}
            >
              <span className="w-14 shrink-0 text-muted-foreground sm:w-16">{row.day}</span>
              <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  <span className="flex text-muted-foreground">
                    <Icon name={KIND_ICONS[row.kind]} />
                  </span>
                  {messages.kinds[row.kind]}
                </span>
                {detail === null ? null : (
                  <span className="truncate text-muted-foreground">{detail}</span>
                )}
              </span>
              <span className="flex shrink-0 justify-end sm:w-28">
                <Amount
                  value={row.amount}
                  sign="always"
                  tone={row.amount.minor > 0 ? "in" : "neutral"}
                  size="sm"
                  locale={locale}
                  roll={false}
                />
              </span>
              {onCorrect === undefined && onDelete === undefined ? null : (
                <span className="flex shrink-0">
                  {onCorrect === undefined ? null : (
                    <IconButton
                      icon="edit"
                      label={messages.correct}
                      size="sm"
                      onClick={() => onCorrect(row.id)}
                    />
                  )}
                  {onDelete === undefined ? null : (
                    <IconButton
                      icon="delete"
                      label={messages.delete}
                      size="sm"
                      onClick={() => onDelete(row.id)}
                    />
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {onShowOlder === undefined ? null : (
        <div className="flex flex-col items-start gap-2">
          <Button variant="secondary" size="sm" onClick={onShowOlder} loading={loadingOlder}>
            {messages.showOlder}
          </Button>
          <FormMessage message={olderError} />
        </div>
      )}
    </div>
  );
}

/** `InvestmentOperations` on its way: as many rows as the loaded list shows, same height. */
export function InvestmentOperationsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-12 items-center gap-3">
            <Skeleton className="h-3.5 w-10 shrink-0" />
            <Skeleton className="h-3.5 min-w-0 flex-1" />
            <AmountSkeleton size="sm" />
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}

/** What the operation form holds, as typed: the amount without its sign, which the kind gives. */
export type OperationFormValues = {
  kind: InvestmentKind;
  bookedOn: string;
  /** Minor units, as typed (no sign); null while empty or unreadable. */
  amountMinor: number | null;
  isin: string;
  securityName: string;
  /** As typed, with a comma or a point. */
  quantity: string;
  unitPrice: string;
  /** Fees, or a dividend's withholding tax; null while empty (none). */
  feesMinor: number | null;
};

/** Why the server refused the form, under the field at fault, or under the form. */
export type OperationFormErrors = {
  form?: string;
  bookedOn?: string;
  amount?: string;
  isin?: string;
  quantity?: string;
  unitPrice?: string;
  fees?: string;
};

export type OperationFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  /** The account's currency: the amount's and the fees' decimals. */
  currency: string;
  /** What the form starts from; a page that opens it anew changes its `key`. */
  initial: OperationFormValues;
  errors?: OperationFormErrors;
  /** While the form is sent: nothing closes it, its button is busy. */
  sending?: boolean;
  onSubmit: (values: OperationFormValues) => void;
  /** Something was typed: the page takes its refusal away. */
  onInput?: () => void;
  /**
   * What a purchase's or a sale's quantity, unit price and fees give as its amount, in minor units
   * without its sign; null when they give none. Left out, the amount is never prefilled.
   */
  tradeAmount?: (values: OperationFormValues) => number | null;
};

/** What the amount of a kind holds, when it is more than the cash it moved. */
function amountHelpOf(
  kind: InvestmentKind,
  messages: ReturnType<typeof useUiMessages>["investments"],
): string | undefined {
  switch (kind) {
    case "purchase": {
      return messages.fields.amountPaid;
    }

    case "sale": {
      return messages.fields.amountReceived;
    }

    case "dividend": {
      return messages.fields.amountDividend;
    }

    case "deposit":
    case "withdrawal":
    case "fee": {
      return undefined;
    }
  }
}

/** The kinds that trade units of a security. */
const isTrade = (kind: InvestmentKind) => kind === "purchase" || kind === "sale";

/** The kinds that name a security: a fee may, a deposit and a withdrawal never. */
const namesSecurity = (kind: InvestmentKind) => isTrade(kind) || kind === "dividend";

/**
 * What the amount's field says under it: what the amount of its kind holds, then, for a trade whose
 * amount differs from what its quantity, price and fees give, what they give.
 */
function useAmountHelp(
  values: OperationFormValues,
  currency: string,
  tradeAmount: OperationFormProps["tradeAmount"],
): string | undefined {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const { kind, amountMinor } = values;
  const computed = isTrade(kind) ? (tradeAmount?.(values) ?? null) : null;
  const help = amountHelpOf(kind, messages);

  if (computed === null || amountMinor === null || amountMinor === computed || help === undefined) {
    return help;
  }

  const said = kind === "sale" ? messages.computedSale : messages.computedPurchase;

  return `${help} ${said(formatMoney({ minor: computed, currency }, { locale }))}`;
}

type TradeFieldsProps = {
  values: OperationFormValues;
  errors: OperationFormErrors;
  onChange: (next: Partial<OperationFormValues>) => void;
};

/** A purchase's or a sale's own fields: the security's name, the quantity and the unit price. */
function TradeFields({ values, errors, onChange }: TradeFieldsProps) {
  const messages = useUiMessages().investments;

  return (
    <>
      <TextField
        label={messages.fields.securityName}
        description={messages.fields.securityNameHelp}
        value={values.securityName}
        onChange={(event) => onChange({ securityName: event.target.value })}
        autoComplete="off"
        maxLength={200}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label={messages.fields.quantity}
          description={messages.fields.decimalHelp}
          value={values.quantity}
          onChange={(event) => onChange({ quantity: event.target.value })}
          error={errors.quantity}
          inputMode="decimal"
          autoComplete="off"
          required
        />
        <TextField
          label={messages.fields.unitPrice}
          description={messages.fields.decimalHelp}
          value={values.unitPrice}
          onChange={(event) => onChange({ unitPrice: event.target.value })}
          error={errors.unitPrice}
          inputMode="decimal"
          autoComplete="off"
          required
        />
      </div>
    </>
  );
}

/**
 * An operation entered or corrected by hand, in a dialog (docs/design.md, "Actions and forms"):
 * its kind first, and the fields that kind takes. A deposit and a withdrawal take a day and an
 * amount; a purchase and a sale the security's ISIN and name, the quantity, the unit price, the
 * fees and the amount the cash paid or received; a dividend its ISIN, the amount paid in and the
 * tax withheld; a fee a day, an amount and, when charged on one security, its ISIN. Quantities and
 * prices are typed with a comma or a point; the amount without its sign. A refusal shows under its
 * field.
 *
 * A trade's amount follows what its quantity, price and fees give (`tradeAmount`) until one is
 * typed: then it is the user's (a broker rounds its own way) and is kept; emptied, it follows again
 * at the next change. An amount that differs from what they give is said under it, never refused.
 * An operation corrected starts with its own amount, kept.
 *
 * Motion: as `Dialog` (fades and grows in 200 ms, rises from the bottom on a phone in 300 ms); the
 * fields of another kind, the amount prefilled and the difference under it appear at once, with no
 * motion. Cut under reduced motion.
 */
export function OperationForm({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  currency,
  initial,
  errors = {},
  sending = false,
  onSubmit,
  onInput,
  tradeAmount,
}: OperationFormProps) {
  const messages = useUiMessages().investments;
  const [values, setValues] = useState(initial);
  // An amount given (typed, or the operation's own when corrected) is kept; none follows the trade.
  // Read only when a field changes, never drawn: a ref, not a state.
  const amountTyped = useRef(initial.amountMinor !== null);
  // Each prefill writes the amount field anew: its text is its own once mounted (`MoneyField`).
  const [prefills, setPrefills] = useState(0);
  const { kind } = values;

  const change = (next: Partial<OperationFormValues>) => {
    const merged = { ...values, ...next };

    const prefill =
      amountTyped.current || !isTrade(merged.kind) ? undefined : tradeAmount?.(merged);

    if (prefill === undefined || prefill === merged.amountMinor) {
      setValues(merged);
    } else {
      setValues({ ...merged, amountMinor: prefill });
      setPrefills((count) => count + 1);
    }

    onInput?.();
  };

  const typeAmount = (minor: number | null) => {
    amountTyped.current = minor !== null;
    setValues((current) => ({ ...current, amountMinor: minor }));
    onInput?.();
  };

  const amountHelp = useAmountHelp(values, currency, tradeAmount);

  return (
    <Dialog
      title={title}
      description={description}
      open={open}
      onOpenChange={onOpenChange}
      sending={sending}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(values);
      }}
      actions={
        <Button type="submit" loading={sending}>
          {submitLabel}
        </Button>
      }
    >
      <Select
        label={messages.fields.kind}
        items={INVESTMENT_KINDS.map((each) => ({ value: each, label: messages.kinds[each] }))}
        value={kind}
        onValueChange={(next) => {
          const chosen = INVESTMENT_KINDS.find((each) => each === next);

          if (chosen !== undefined) {
            change({ kind: chosen });
          }
        }}
        required
      />
      <DatePicker
        label={messages.fields.day}
        value={values.bookedOn}
        onValueChange={(day) => change({ bookedOn: day ?? values.bookedOn })}
        error={errors.bookedOn}
        required
      />
      {kind === "deposit" || kind === "withdrawal" ? null : (
        <TextField
          label={messages.fields.isin}
          description={kind === "fee" ? messages.fields.isinOptional : messages.fields.isinHelp}
          value={values.isin}
          onChange={(event) => change({ isin: event.target.value })}
          error={errors.isin}
          required={namesSecurity(kind)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={20}
        />
      )}
      {isTrade(kind) ? <TradeFields values={values} errors={errors} onChange={change} /> : null}
      <MoneyField
        key={prefills}
        label={messages.fields.amount}
        description={amountHelp}
        currency={currency}
        defaultValue={values.amountMinor}
        onValueChange={typeAmount}
        error={errors.amount}
        required
      />
      {isTrade(kind) || kind === "dividend" ? (
        <MoneyField
          label={kind === "dividend" ? messages.fields.tax : messages.fields.fees}
          currency={currency}
          defaultValue={values.feesMinor}
          onValueChange={(minor) => change({ feesMinor: minor })}
          error={errors.fees}
        />
      ) : null}
      <FormMessage message={errors.form} />
    </Dialog>
  );
}

/** What the price form holds, as typed. */
export type HandPriceValues = {
  /** The price's day, `YYYY-MM-DD`. */
  day: string;
  /** One unit's price, as typed, with a comma or a point. */
  price: string;
};

/** Why the server refused the price, under the field at fault, or under the form. */
export type HandPriceErrors = { form?: string; day?: string; price?: string };

export type HandPriceFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What is priced, already worded ("Euro bond fund: one unit's price on a day, in EUR."). */
  description: string;
  /** The security's currency: the price's. */
  currency: string;
  /** The latest day a price may be for: today, `YYYY-MM-DD`. */
  today: string;
  /** What the form starts from; a page that opens it anew changes its `key`. */
  initial: HandPriceValues;
  errors?: HandPriceErrors;
  /** While the price is sent: nothing closes the sheet, its button is busy. */
  sending?: boolean;
  onSubmit: (values: HandPriceValues) => void;
  /** Something was typed: the page takes its refusal away. */
  onInput?: () => void;
};

/**
 * A price entered by hand for a position (#251; docs/data-model.md, v0.6, `security_manual_price`),
 * in a side sheet (docs/design.md, "Actions and forms"): its day, not after today, and one unit's
 * price in the security's currency, typed with a comma or a point. It replaces that day's, and
 * values the position whatever it lacked. A refusal shows under its field.
 *
 * Motion: as `Sheet`: it slides in from the right on a wide screen, from the bottom on a phone, in
 * 300 ms, ease-out, and back out in 200 ms, ease-in, while its backdrop fades in and out in 200 ms.
 * Cut under reduced motion.
 */
export function HandPriceForm({
  open,
  onOpenChange,
  description,
  currency,
  today,
  initial,
  errors = {},
  sending = false,
  onSubmit,
  onInput,
}: HandPriceFormProps) {
  const messages = useUiMessages().investments;
  const [values, setValues] = useState(initial);

  const change = (next: Partial<HandPriceValues>) => {
    setValues({ ...values, ...next });
    onInput?.();
  };

  return (
    <Sheet
      title={messages.enterPrice}
      description={description}
      open={open}
      onOpenChange={onOpenChange}
      sending={sending}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(values);
      }}
      actions={
        <Button type="submit" loading={sending}>
          {messages.savePrice}
        </Button>
      }
    >
      <DatePicker
        label={messages.priceDay}
        description={messages.priceDayHelp}
        value={values.day}
        max={today}
        onValueChange={(day) => change({ day: day ?? values.day })}
        error={errors.day}
        required
      />
      <TextField
        label={messages.priceUnit}
        description={messages.priceUnitHelp(currency)}
        value={values.price}
        onChange={(event) => change({ price: event.target.value })}
        error={errors.price}
        inputMode="decimal"
        autoComplete="off"
        required
      />
      <FormMessage message={errors.form} />
    </Sheet>
  );
}
