import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { usePageLanguage } from "../hooks/use-page-language";
import { formatMoney, formatQuantity, formatRate, formatUnitAmount } from "../lib/money";
import type { Money, UnitAmount } from "../lib/money";
import type { OperationFold } from "../lib/operation-folds";
import { cn } from "../lib/utils";
import { Amount, AmountSkeleton } from "./amount";
import { Button } from "./button";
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

/** A yearly rate, as a fraction (0.064 is 6.4 % a year), over a period already worded. */
export type ReturnFigure = { rate: number; period: string } | { missing: string };

export type InvestmentHeadlineProps = {
  /** The account's name, in the headline's label: "Value · Northbank PEA". */
  name: string;
  /** Said under the label when the account is closed, already worded ("Closed on Feb 3"). */
  closed?: string;
  /** What was put in, net (#252): what the value is read against. */
  putIn: Money;
  /**
   * What the employer paid in (#530), apart from `putIn`, the user's own: the value is read
   * against both. Left out when it paid nothing.
   */
  employer?: Money;
  /**
   * Its value (#251, #491): its positions at their latest price with its cash, or its latest noted
   * balance on an account kept by its balance (`notedOn`, already worded); or, without a price in
   * its currency, why not ("2 positions have no price in EUR"), with what to do about it.
   */
  value:
    | { worth: Money; notedOn?: string }
    | { missing: string; onEnterPrices?: () => void; fetchHint?: string };
  /** Its annualised return over its period (#252), or why none is told. */
  annualised?: ReturnFigure;
  /** Its gain on what it holds and what it realised; left out when they are not told apart. */
  parts?: { latent: Money; realised: Money };
  /** The day of its prices, already worded, and whether they were entered by hand or fetched. */
  prices?: { day: string; origin: "entered" | "fetched" | "both" };
};

/** A figure in the explaining line: the ink, a little bolder than its words. */
function Strong({ children }: { children: ReactNode }) {
  return <b className="font-medium text-foreground tabular-nums">{children}</b>;
}

/**
 * An investment account's headline (#511; docs/prototypes/1.0/04-investments.html, decisions 1, 2
 * and 6). One figure answers "how much is it worth": its value, large, the same as on Accounts and
 * on the account's page (#491); one sentence explains it against what was put in ("€1,098.81 more
 * than the €8,050.00 you put in"). Under it one line: its return a year over its period ("+13.6% a
 * year, over 1 year and 11 months"), its gain on what it holds and what it realised, the day of
 * its prices. Without a value, the headline is what was put in, said so, then why the value is not
 * known and "Enter prices", the page's main action; nothing at cost stands in for a value.
 *
 * Motion: when a figure changes (an operation entered, a price entered), its digits roll to the
 * new value (200 ms, ease-out; `Amount`); the rest changes at once. Cut under reduced motion.
 */
export function InvestmentHeadline({
  name,
  closed,
  putIn,
  employer,
  value,
  annualised,
  parts,
  prices,
}: InvestmentHeadlineProps) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const money = (amount: Money) => formatMoney(amount, { locale });
  const signed = (amount: Money) => formatMoney(amount, { locale, sign: "always" });

  if ("missing" in value) {
    return (
      <div data-slot="investment-headline" className="flex flex-col gap-4">
        <dl className="flex flex-col gap-1">
          <dt className="text-sm text-muted-foreground">{messages.headlinePutIn(name)}</dt>
          <dd>
            <Amount value={putIn} size="lg" locale={locale} />
          </dd>
          <dd className="text-sm text-soft-foreground">{messages.valueUnknown(value.missing)}</dd>
          {closed === undefined ? null : (
            <dd className="text-sm text-muted-foreground">{closed}</dd>
          )}
        </dl>
        {value.onEnterPrices === undefined ? null : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button icon="edit" onClick={value.onEnterPrices}>
              {messages.enterPrices}
            </Button>
            {value.fetchHint === undefined ? null : (
              <span className="text-xs text-muted-foreground">{value.fetchHint}</span>
            )}
          </div>
        )}
      </div>
    );
  }

  const paid = putIn.minor + (employer?.minor ?? 0);
  const gain = { ...value.worth, minor: value.worth.minor - paid };

  // What the value is read against: the user's own, and the employer's beside it (#530).
  const against =
    employer === undefined
      ? { same: messages.sameAsPutIn(money(putIn)), than: messages.thanPutIn(money(putIn)) }
      : {
          same: messages.sameAsPutInWithEmployer(money(putIn), money(employer)),
          than: messages.thanPutInWithEmployer(money(putIn), money(employer)),
        };

  return (
    <div data-slot="investment-headline" className="flex flex-col gap-4">
      <dl className="flex flex-col gap-1">
        <dt className="text-sm text-muted-foreground">{messages.headlineValue(name)}</dt>
        <dd data-slot="investment-value">
          <Amount value={value.worth} size="lg" locale={locale} />
        </dd>
        <dd data-slot="investment-why" className="text-sm text-soft-foreground">
          {gain.minor === 0 ? (
            against.same
          ) : (
            <>
              <Strong>
                {gain.minor < 0
                  ? messages.gainLess(money({ ...gain, minor: -gain.minor }))
                  : messages.gainMore(money(gain))}
              </Strong>{" "}
              {against.than}
            </>
          )}
        </dd>
        {closed === undefined ? null : <dd className="text-sm text-muted-foreground">{closed}</dd>}
      </dl>
      <p
        data-slot="investment-explain"
        className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-soft-foreground"
      >
        {annualised === undefined ? null : (
          <span>
            {"missing" in annualised ? (
              messages.returnMissing(annualised.missing)
            ) : (
              <>
                {messages.returnLabel}{" "}
                <Strong>
                  {messages.rate(formatRate(annualised.rate, { locale, sign: "always" }))}
                </Strong>
                {`, ${messages.over(annualised.period)}`}
              </>
            )}
          </span>
        )}
        {parts === undefined ? null : (
          <span>
            {messages.gain} <Strong>{signed(parts.latent)}</Strong> {messages.onWhatYouHold},{" "}
            <Strong>{signed(parts.realised)}</Strong> {messages.realised}
          </span>
        )}
        {value.notedOn === undefined ? null : (
          <span>
            {messages.notedOn} <Strong>{value.notedOn}</Strong>
          </span>
        )}
        {prices === undefined ? null : (
          <span>
            {messages.pricesOf} <Strong>{prices.day}</Strong>
            {prices.origin === "both"
              ? null
              : `, ${prices.origin === "entered" ? messages.pricesByHand : messages.pricesFetched}`}
          </span>
        )}
      </p>
    </div>
  );
}

/** `InvestmentHeadline` on its way: the label, the value, the sentence and the line under it. */
export function InvestmentHeadlineSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Skeleton className="h-4 w-40" />
          <AmountSkeleton size="lg" />
          <Skeleton className="h-4 w-64" />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-2">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
    </SkeletonFrame>
  );
}

/** The returns over every investment account of one currency whose gain is told (#252). */
export type OverallFigures = {
  /** Their currency: amounts of two currencies are never added up. */
  currency: string;
  contributed: Money;
  /** What the employers paid in (#530); left out when they paid nothing. */
  employer?: Money;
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
            {each.employer === undefined ? null : (
              <OverallLine label={messages.employerContributed}>
                <Amount value={each.employer} size="sm" locale={locale} />
              </OverallLine>
            )}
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
  /** The security's name ("World index ETF"): whole, it wraps. */
  name: string;
  isin: string | null;
  /** Exact, as Gousset holds it (`2.9791`); below zero for an incomplete position. */
  quantity: string;
  /** What one unit held cost; null when nothing is held. */
  averageCost: UnitAmount | null;
  /** More was sold than held: some earlier operations are missing. */
  incomplete: boolean;
  /**
   * Its value at its latest price (#251); or, already worded, why it has none ("No symbol found at
   * the source"): it then has no value, never its cost in its place (#511, decision 6).
   */
  value: { price: PositionPrice } | { noPrice: string };
  /** Its share of the account's value, a fraction (0.96); left out while the value is unknown. */
  share?: number;
  /**
   * Its gain (#252): its value less what the account's cash put into it, and that as a share; or,
   * already worded, why it is not told ("No price").
   */
  gain?: PositionGain;
};

/** A position's gain, or why it is not told. */
export type PositionGain = { total: Money; percent: number | null } | { missing: string };

/** A position's latest price, and what its units are worth at it. */
export type PositionPrice = {
  /** One unit's price, in the security's currency. */
  unit: UnitAmount;
  /** The price's day, already worded ("Dec 4"). */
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
  /** The account's cash, its last row, and its share of the value when the value is known. */
  cash: Money;
  cashShare?: number;
  /** The table's caption, for screen readers ("Positions of Northbank PEA"). */
  label: string;
  /** Offers to enter a price by hand for any position, priced or not, by its id. */
  onEnterPrice?: (id: string) => void;
  /** Offers to delete a position's price entered by hand, by its id. */
  onDeletePrice?: (id: string) => void;
};

const headClasses = "py-2 pr-3 text-xs font-medium text-muted-foreground";

/** Only from a large screen up: the units, the average cost and the price. */
const wideOnly = "hidden lg:table-cell";

type PositionsMessages = ReturnType<typeof useUiMessages>["investments"];

/** A warning under a position's name: some of its earlier operations are missing. */
function PositionNote({ children }: { children: string }) {
  return (
    <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
      <Icon name="warning" size="sm" />
      {children}
    </span>
  );
}

/** The width of a share's bar, in pixels: 64, as the wireframe draws it. */
const SHARE_WIDTH = 64;

/**
 * An amount with its share's bar: before it, as the wireframe draws it, from 1280 px; under it on a
 * narrower large screen, whose columns leave a security's name its room (#502).
 */
const shareAndAmount =
  "inline-flex flex-col-reverse items-end gap-1 xl:flex-row xl:items-center xl:justify-end xl:gap-2";

/**
 * A position's share of the account's value, as a small bar in the ink by its value (#511,
 * decision 4), its figure for screen readers; from a large screen up. Both stop at all of the value
 * and at none: with cash below zero, the positions are worth more than the account.
 */
function ShareBar({ share }: { share: number }) {
  const locale = usePageLanguage();
  const messages = useUiMessages().investments;
  const part = Math.max(Math.min(share, 1), 0);
  const filled = part * SHARE_WIDTH;

  return (
    <span data-slot="position-share" className="hidden items-center lg:inline-flex">
      <svg aria-hidden="true" width={SHARE_WIDTH} height="6" className="overflow-visible">
        <rect width={SHARE_WIDTH} height="6" rx="3" className="fill-muted" />
        {filled === 0 ? null : (
          <rect width={Math.max(filled, 2)} height="6" rx="3" className="fill-chart-1" />
        )}
      </svg>
      <span className="sr-only">{messages.share(formatRate(part, { locale }))}</span>
    </span>
  );
}

/** A position's price: its figure to the cent, its day under it, and whether it is by hand. */
function PriceCell({ price, messages }: { price: PositionPrice; messages: PositionsMessages }) {
  const locale = usePageLanguage();

  return (
    <span className="flex flex-col items-end gap-0.5">
      <span>{formatUnitAmount(price.unit, locale, "toTheCent")}</span>
      <span className="text-xs text-muted-foreground">
        {price.byHand ? messages.priceByHand(price.day) : price.day}
      </span>
      {price.staleDays === undefined ? null : (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Icon name="warning" size="sm" />
          {messages.stale(price.staleDays)}
        </span>
      )}
    </span>
  );
}

/** A position with no price: "No price" on the warning's fill, why under it, and what to do. */
function NoPrice({
  id,
  why,
  onEnterPrice,
}: {
  id: string;
  why: string;
  onEnterPrice: ((id: string) => void) | undefined;
}) {
  const messages = useUiMessages().investments;

  return (
    <span data-slot="no-price" className="flex flex-col items-end gap-1 text-right">
      <span className="inline-flex items-center rounded-full bg-warning px-2 text-xs font-medium text-warning-foreground">
        {messages.noPrice}
      </span>
      <span className="text-xs text-muted-foreground">{why}</span>
      {onEnterPrice === undefined ? null : (
        <Button variant="secondary" size="sm" onClick={() => onEnterPrice(id)}>
          {messages.enterPrice}
        </Button>
      )}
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

/** A dash where a figure is not known. */
function Unknown() {
  return <span className="text-muted-foreground">—</span>;
}

/** A position's gain and its share of what was put in, or a dash and why. */
function GainCell({ gain }: { gain: PositionGain }) {
  const locale = usePageLanguage();

  if ("missing" in gain) {
    return (
      <span className="flex flex-col items-end gap-0.5 text-muted-foreground">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{gain.missing}</span>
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

/**
 * An investment account's positions (#511; docs/prototypes/1.0/04-investments.html, decision 4),
 * one table at every width: each security's name whole (it wraps) with its ISIN under it, its
 * units, its average cost to the cent, its price with that price's day (and "by hand"), its value
 * with its share of the account's value as a small bar in the ink, and its gain with its share of
 * what was put in; then the cash, with its share. "By security" has no list of its own any more:
 * its bars are in the rows. A position with no price says "No price" on the warning's fill, why
 * under it and "Enter a price", and has no value nor gain, a dash in their place. A priced
 * position's menu enters another price, or deletes the one entered by hand.
 *
 * On a phone the table keeps the position, its value and its gain: the units, the average cost,
 * the price and the bars come from a large screen up; a position with no price offers "Enter a
 * price" under its name there.
 *
 * Motion: none of its own; a value that changes rolls to its new figure (200 ms, `Amount`), the
 * menu fades and grows out of its button (150 ms, `Menu`). Cut under reduced motion.
 */
export function PositionsTable({
  positions,
  cash,
  cashShare,
  label,
  onEnterPrice,
  onDeletePrice,
}: PositionsTableProps) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const withMenu = onEnterPrice !== undefined;

  return (
    <div data-slot="positions">
      <table className="w-full text-sm tabular-nums">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className={headClasses}>
              {messages.position}
            </th>
            <th scope="col" className={cn(headClasses, wideOnly, "text-right")}>
              {messages.units}
            </th>
            <th scope="col" className={cn(headClasses, wideOnly, "text-right")}>
              {messages.averageCost}
            </th>
            <th scope="col" className={cn(headClasses, wideOnly, "text-right")}>
              {messages.price}
            </th>
            <th scope="col" className={cn(headClasses, "text-right")}>
              {messages.value}
            </th>
            <th scope="col" className={cn(headClasses, "text-right", !withMenu && "pr-0")}>
              {messages.gain}
            </th>
            {withMenu ? <td className="w-8" /> : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {positions.length === 0 ? (
            <tr>
              <td colSpan={7} className="py-3 text-muted-foreground">
                {messages.noPosition}
              </td>
            </tr>
          ) : null}
          {positions.map((position) => {
            const price = "price" in position.value ? position.value.price : undefined;

            return (
              <tr key={position.id}>
                <th scope="row" className="py-3 pr-3 text-left align-top font-medium break-words">
                  {/* Room for a long name on two lines, whatever the other columns say. */}
                  <span className="flex flex-col gap-0.5 lg:min-w-44">
                    <span data-slot="position-name">{position.name}</span>
                    {position.isin === null ? null : (
                      <span className="font-mono text-xs font-normal text-muted-foreground">
                        {position.isin}
                      </span>
                    )}
                    {position.incomplete ? (
                      <PositionNote>{messages.incomplete}</PositionNote>
                    ) : null}
                    {"noPrice" in position.value ? (
                      <span className="flex flex-col items-start gap-1 pt-1 font-normal lg:hidden">
                        <span className="inline-flex items-center rounded-full bg-warning px-2 text-xs font-medium text-warning-foreground">
                          {messages.noPrice}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {position.value.noPrice}
                        </span>
                        {onEnterPrice === undefined ? null : (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => onEnterPrice(position.id)}
                          >
                            {messages.enterPrice}
                          </Button>
                        )}
                      </span>
                    ) : null}
                  </span>
                </th>
                <td className={cn(wideOnly, "py-3 pr-3 text-right align-top whitespace-nowrap")}>
                  {formatQuantity(position.quantity, locale)}
                </td>
                <td className={cn(wideOnly, "py-3 pr-3 text-right align-top whitespace-nowrap")}>
                  {position.averageCost === null
                    ? null
                    : formatUnitAmount(position.averageCost, locale, "toTheCent")}
                </td>
                <td className={cn(wideOnly, "py-3 pr-3 text-right align-top whitespace-nowrap")}>
                  {price === undefined ? (
                    <NoPrice
                      id={position.id}
                      why={"noPrice" in position.value ? position.value.noPrice : ""}
                      onEnterPrice={onEnterPrice}
                    />
                  ) : (
                    <PriceCell price={price} messages={messages} />
                  )}
                </td>
                <td className="py-3 pr-3 text-right align-top">
                  {price === undefined ? (
                    <Unknown />
                  ) : (
                    <span className={shareAndAmount}>
                      {position.share === undefined ? null : <ShareBar share={position.share} />}
                      <Amount value={price.value} size="sm" locale={locale} />
                    </span>
                  )}
                </td>
                <td className={cn("py-3 text-right align-top", withMenu && "pr-3")}>
                  {position.gain === undefined ? <Unknown /> : <GainCell gain={position.gain} />}
                </td>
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
            <td className={wideOnly} />
            <td className={wideOnly} />
            <td className={wideOnly} />
            <td className="py-3 pr-3 text-right">
              <span className={shareAndAmount}>
                {cashShare === undefined ? null : <ShareBar share={cashShare} />}
                <Amount value={cash} size="sm" locale={locale} />
              </span>
            </td>
            <td />
            {withMenu ? <td /> : null}
          </tr>
        </tbody>
      </table>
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
  /** A deposit the employer paid (#530). */
  paidByEmployer?: boolean;
};

/** A row of the folded operations as the page gives it: its fold, and its rows once read. */
export type OperationFoldRows = OperationFold & {
  /** Its rows once read, newest first; left out until it is opened. */
  rows?: ReadonlyArray<InvestmentOperationRow>;
  /** While its rows are read. */
  loading?: boolean;
  /** Why its rows could not be read, already worded. */
  error?: string;
  /** Reads more of its rows ("Show more of this month"), or again what failed ("Try again"). */
  onShowMore?: () => void;
};

export type InvestmentOperationsProps = {
  /** Newest first: the latest month first, open; then the folded months, the rest, the years. */
  folds: ReadonlyArray<OperationFoldRows>;
  /** The month under way when it has no operation yet (`YYYY-MM`), said above the rest. */
  current?: string | null;
  /** What the list is, for screen readers ("Operations of Northbank PEA"). */
  label: string;
  /** A fold opened by the user, by its id: the page reads its rows. */
  onOpen?: (id: string) => void;
  /** The row just entered or corrected: it slides in from the side. */
  justChanged?: string;
  /** Offers to correct each row; left out, the rows are read only. */
  onCorrect?: (id: string) => void;
  /** Offers to delete each row. */
  onDelete?: (id: string) => void;
  /** The page's own words for an account with no operation; a general sentence otherwise. */
  emptyText?: string;
};

/** A row's title: its kind, with a trade's units ("Purchase · 2.7731 units"). */
function titleOf(row: InvestmentOperationRow, messages: PositionsMessages, locale: string) {
  const kind = messages.kinds[row.kind];

  return (row.kind === "purchase" || row.kind === "sale") && row.quantity !== null
    ? messages.kindUnits(kind, Math.abs(Number(row.quantity)), formatQuantity(row.quantity, locale))
    : kind;
}

/** What a row says under its title: its security whole, or what else tells it apart. */
function detailOf(row: InvestmentOperationRow, messages: PositionsMessages, locale: string) {
  switch (row.kind) {
    case "purchase":
    case "sale":
    case "fee": {
      return row.security;
    }

    case "dividend": {
      const tax = row.fees.minor > 0 ? messages.tax(formatMoney(row.fees, { locale })) : null;

      return [row.security, tax].filter((part) => part !== null).join(", ") || null;
    }

    case "deposit":
    case "withdrawal": {
      if (row.paidByEmployer === true) {
        return messages.byEmployer;
      }

      return row.paired ? messages.betweenAccounts : null;
    }
  }
}

/** A row's menu on a phone, where its two buttons would squeeze its words (decision 5). */
function OperationMenu({
  label,
  onCorrect,
  onDelete,
}: {
  label: string;
  onCorrect: (() => void) | undefined;
  onDelete: (() => void) | undefined;
}) {
  const messages = useUiMessages().investments;

  return (
    <Menu align="end" trigger={<IconButton icon="more" label={label} size="sm" />}>
      {onCorrect === undefined ? null : (
        <MenuItem icon="edit" onSelect={onCorrect}>
          {messages.correct}
        </MenuItem>
      )}
      {onDelete === undefined ? null : (
        <MenuItem icon="delete" destructive onSelect={onDelete}>
          {messages.delete}
        </MenuItem>
      )}
    </Menu>
  );
}

/** One operation: its day, its kind's icon, its title and what it moved, its cash. */
function OperationItem({
  row,
  justChanged,
  onCorrect,
  onDelete,
}: {
  row: InvestmentOperationRow;
  justChanged: string | undefined;
  onCorrect: ((id: string) => void) | undefined;
  onDelete: ((id: string) => void) | undefined;
}) {
  const messages = useUiMessages().investments;
  const locale = usePageLanguage();
  const title = titleOf(row, messages, locale);
  const detail = detailOf(row, messages, locale);
  const editable = onCorrect !== undefined || onDelete !== undefined;

  return (
    <li
      data-kind={row.kind}
      className={cn(
        "flex min-h-14 items-center gap-3 py-2 text-sm",
        row.id === justChanged &&
          "animate-in duration-200 ease-out fade-in fill-mode-both slide-in-from-left-2",
      )}
    >
      <span className="w-14 shrink-0 text-muted-foreground tabular-nums">{row.day}</span>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon name={KIND_ICONS[row.kind]} size="sm" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span data-slot="operation-title" className="font-medium break-words">
          {title}
        </span>
        {detail === null ? null : (
          <span data-slot="operation-detail" className="text-xs break-words text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
      <span className="flex shrink-0 flex-col items-end sm:flex-row sm:justify-end">
        <Amount
          value={row.amount}
          sign="always"
          tone={row.amount.minor > 0 ? "in" : "neutral"}
          size="sm"
          locale={locale}
          roll={false}
        />
        {editable ? (
          // Drawn into the row's padding, so that the row keeps its height.
          <span className="-my-1.5 flex sm:hidden">
            <OperationMenu
              label={messages.operationActions(title, row.day)}
              onCorrect={onCorrect === undefined ? undefined : () => onCorrect(row.id)}
              onDelete={onDelete === undefined ? undefined : () => onDelete(row.id)}
            />
          </span>
        ) : null}
      </span>
      {editable ? (
        <span className="hidden shrink-0 sm:flex">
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
      ) : null}
    </li>
  );
}

/** A month as a fold's title: "November 2026". */
function monthTitle(month: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T00:00:00Z`));
}

/**
 * An investment account's operations, folded by month (#511; docs/prototypes/1.0/04-investments
 * .html, decision 5), newest first. The month under way says "none yet" while it has no operation;
 * the latest month with operations is open; each of the two before it is one row ("October 2026 ·
 * 4 operations"), the rest of their year one row ("Earlier in 2026"), each older year one row,
 * each opening in place, its rows read when it first opens. A row is its day, its kind's icon, its
 * title ("Purchase · 2.7731 units") with its security whole under it, on a phone too, and its cash,
 * money in in the green with its +. A deposit and a withdrawal (money coming in or going out of the
 * account) wear the transfer's icon, a trade the investments'. `onCorrect` and `onDelete` add a
 * row's buttons; on a phone, one menu under its cash, so that no word of the row is broken.
 *
 * Motion: the row just entered or corrected slides in from the side and fades in (200 ms,
 * ease-out), as a newly added account does; a fold opens at once, as does a deleted row leave; a
 * phone's menu fades and grows out of its button (150 ms, `Menu`). Cut under reduced motion.
 */
export function InvestmentOperations({
  folds,
  current,
  label,
  onOpen,
  justChanged,
  onCorrect,
  onDelete,
  emptyText,
}: InvestmentOperationsProps) {
  const { investments: messages, states } = useUiMessages();
  const locale = usePageLanguage();
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());

  if (folds.length === 0) {
    return (
      <p
        data-slot="investment-operations"
        className="flex min-h-10 items-center text-sm text-muted-foreground"
      >
        {emptyText ?? messages.noOperation}
      </p>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(opened);

    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
      onOpen?.(id);
    }

    setOpened(next);
  };

  return (
    <section aria-label={label} data-slot="investment-operations" className="flex flex-col">
      {current === undefined || current === null ? null : (
        <div className="flex h-8 items-center gap-2 border-b text-xs font-medium text-muted-foreground">
          <span>{monthTitle(current, locale)}</span>
          <span className="font-normal">{messages.noneYet}</span>
        </div>
      )}
      {folds.map((fold, index) => {
        const title =
          fold.kind === "month" && fold.month !== null
            ? monthTitle(fold.month, locale)
            : fold.kind === "earlier"
              ? messages.earlierIn(fold.year)
              : fold.year;

        const open = index === 0 || opened.has(fold.id);
        const summary = messages.fold(fold.operations, fold.dividends);

        return (
          <section key={fold.id} aria-label={title} data-slot="operation-fold">
            {index === 0 ? (
              <h3 className="flex h-8 items-center gap-2 border-b text-xs font-medium text-muted-foreground">
                {title}
                <span className="font-normal">{summary}</span>
              </h3>
            ) : (
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-b text-left text-sm transition-colors duration-150 hover:bg-muted"
                  onClick={() => toggle(fold.id)}
                >
                  <span className={cn("flex text-muted-foreground", open && "rotate-180")}>
                    <Icon name="expand" size="sm" />
                  </span>
                  <span className="font-medium">{title}</span>
                  <span className="text-muted-foreground">{summary}</span>
                </button>
              </h3>
            )}
            {open ? (
              <div className="flex flex-col gap-2 pb-2">
                {fold.rows === undefined || fold.rows.length === 0 ? null : (
                  <ul className="flex flex-col divide-y">
                    {fold.rows.map((row) => (
                      <OperationItem
                        key={row.id}
                        row={row}
                        justChanged={justChanged}
                        onCorrect={onCorrect}
                        onDelete={onDelete}
                      />
                    ))}
                  </ul>
                )}
                {fold.loading === true && fold.rows === undefined ? (
                  <InvestmentOperationsSkeleton rows={Math.min(fold.operations, 5)} />
                ) : null}
                <FormMessage message={fold.error} />
                {fold.onShowMore === undefined ? null : (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={fold.onShowMore}
                      loading={fold.loading}
                    >
                      {fold.error === undefined ? messages.showMore : states.retry}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </section>
        );
      })}
    </section>
  );
}

/** `InvestmentOperations` on its way: as many rows as the loaded list shows, same height. */
export function InvestmentOperationsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col divide-y">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-14 items-center gap-3">
            <Skeleton className="h-3.5 w-10 shrink-0" />
            <Skeleton className="size-8 shrink-0 rounded-lg" />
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
  /** Who paid a deposit (#530): the user, or the employer; the user for any other kind. */
  paidBy: "user" | "employer";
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
 * amount, a deposit who paid it (the user, or the employer: #530); a purchase and a sale the
 * security's ISIN and name, the quantity, the unit price, the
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
      {kind === "deposit" ? (
        <Select
          label={messages.fields.paidBy}
          description={messages.fields.paidByHelp}
          items={[
            { value: "user", label: messages.fields.paidByUser },
            { value: "employer", label: messages.fields.paidByEmployer },
          ]}
          value={values.paidBy}
          onValueChange={(next) => change({ paidBy: next === "employer" ? "employer" : "user" })}
        />
      ) : null}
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
