import { createContext, useContext, useState } from "react";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { usePageLanguage } from "../hooks/use-page-language";
import { formatMoney } from "../lib/money";
import type { Money } from "../lib/money";
import { staggerDelay } from "../lib/stagger";
import { tileClasses } from "../lib/tile";
import { cn } from "../lib/utils";
import { Amount } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Chip } from "./chip";
import { Icon } from "./icon";
import { RestrictedAmount } from "./restricted-amount";
import { SegmentedChoice } from "./segmented-choice";
import { Skeleton, SkeletonFrame } from "./skeleton";

// The accounts overview (docs/wireframes, screen 3): the four totals, the accounts grouped under
// them, and the closed ones apart. Rows are plain flex rows, not an HTML `<table>`, like the rest
// of packages/ui's lists (`List`, `Breakdown`): a row is a single link, which a `<tr>` cannot be.
// The accounts are grouped by use (`AccountGroup`) or by bank (`BankGroup`, #209), as the user
// chooses (`AccountsGroupingChoice`), inside `GroupedAccounts`.

/** The accounts page's four groups, fixed by the account's kind (docs/data-model.md). */
export type AccountGroupId = "available" | "restricted" | "invested" | "owed";

/** How the accounts page groups the accounts: by use (the default), or by bank. */
export type AccountsGrouping = "use" | "bank";

/**
 * How a group and its rows come in: rising on the page's first paint (`rise`), or `still` once the
 * user has changed the grouping, when `GroupedAccounts`' fade alone shows the change.
 */
const EntranceContext = createContext<"rise" | "still">("rise");

/** Inside a `BankGroup`: its rows leave out their bank, which the group's heading names. */
const InBankGroupContext = createContext(false);

/** Whether an account's lines are imported one by one, or only its balance is noted. */
export type AccountTrackingMode = "lines" | "balance";

type AnchorProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children"> & {
  ref?: Ref<HTMLAnchorElement>;
};

export type AccountRowProps = AnchorProps & {
  /** As the user calls the account: "Current account". */
  name: string;
  /** The envelope's words, already translated ("PEA", "Life insurance", "Livret A"). */
  envelope?: string;
  /**
   * Its money locked, already worded ("Locked until 1 Mar 2050"): a PER before its retirement day
   * (#530), a chip after its envelope's.
   */
  locked?: string;
  /**
   * Its bank (#209): its avatar (24 px) before the name, and its name in a column of its own on a
   * wide screen. Left out, neither: the column stays empty. Inside a `BankGroup`, neither shows.
   */
  bank?: AvatarFace;
  /**
   * Its use, already translated ("Available", "Restricted use", "Savings and investments",
   * "Owed"): its chip inside a `BankGroup`, when it has no envelope. Elsewhere its group says it.
   */
  use?: string;
  tracking: AccountTrackingMode;
  /** How far its statements go, already worded ("31 Oct.", "noted on 26 Oct."); `null` for none yet. */
  through?: string | null;
  /** The import lags behind the month: a warning beside `through`. */
  behind?: boolean;
  /**
   * Its balance; an investment account's value, its positions with its cash (#491). `null` while
   * that value is unknown (a position has no price): "Value unknown", muted, in its place.
   */
  balance: Money | null;
  /** In the restricted-use group: its balance is hatched, not a plain figure. */
  restricted?: boolean;
  /** Shown apart, muted, inside `ClosedAccounts`. */
  closed?: boolean;
  /** Slides in from the side instead of fading in with the rest of its group. */
  justCreated?: boolean;
  /** Its place among the group's rows, for the staggered entrance. */
  index?: number;
};

/**
 * One account, a single link to its page (the app wraps it with its router's link, as
 * `app-shell`'s `NavLink`): its bank's avatar and its name, its envelope when it has one (and its
 * money locked, a PER before its retirement day), its
 * bank's name, how it is tracked, how far its statements go, and its balance. Inside a
 * `BankGroup`, no avatar nor bank column: its chip is its envelope, else its `use`.
 *
 * Motion: fades and slides up with its group on first paint (200 ms, staggered by `index`); with
 * `justCreated`, it slides in from the side instead (a newly added account). Once the grouping has
 * changed, it does not move: `GroupedAccounts` fades it in. Cut under reduced motion (the page's
 * global rule). The avatar does not move.
 */
export function AccountRow({
  name,
  envelope,
  locked,
  bank,
  use,
  tracking,
  through = null,
  behind = false,
  balance,
  restricted = false,
  closed = false,
  justCreated = false,
  index = 0,
  ...anchorProps
}: AccountRowProps) {
  const messages = useUiMessages();
  const locale = usePageLanguage();
  const entrance = useContext(EntranceContext);
  const inBankGroup = useContext(InBankGroupContext);

  const trackingLabel =
    tracking === "lines" ? messages.accounts.trackingLines : messages.accounts.trackingBalance;

  const chip = envelope ?? (inBankGroup ? use : undefined);

  return (
    <li
      className={cn(
        "fill-mode-both duration-200",
        justCreated && "animate-in slide-in-from-left-2 fade-in",
        !justCreated &&
          entrance === "rise" &&
          cn("animate-in slide-in-from-bottom-1 fade-in", !closed && staggerDelay(index)),
      )}
    >
      <a
        {...anchorProps}
        className="-mx-2 flex h-14 items-center gap-3 rounded-md px-2 transition-colors duration-150 ease-out hover:bg-muted"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {inBankGroup || bank === undefined ? null : (
            <Avatar name={bank.name} src={bank.src} color={bank.color} size="sm" />
          )}
          <span className={cn("truncate text-sm font-medium", closed && "text-muted-foreground")}>
            {name}
          </span>
          {chip === undefined ? null : <Chip>{chip}</Chip>}
          {locked === undefined ? null : <Chip>{locked}</Chip>}
        </span>
        {inBankGroup ? null : (
          <span className="hidden w-32 shrink-0 truncate text-sm text-muted-foreground sm:block">
            {bank?.name}
          </span>
        )}
        <span className="hidden w-16 shrink-0 text-sm text-muted-foreground md:block">
          {trackingLabel}
        </span>
        <span className="hidden w-36 shrink-0 items-center gap-1 text-sm text-muted-foreground md:flex">
          <span className="truncate">{through ?? messages.accounts.noStatement}</span>
          {behind ? <Icon name="warning" size="sm" label={messages.accounts.importBehind} /> : null}
        </span>
        <span className="flex w-24 shrink-0 justify-end">
          {balance === null ? (
            <span className="text-right text-sm text-muted-foreground">
              {messages.accounts.valueUnknown}
            </span>
          ) : restricted ? (
            <RestrictedAmount value={balance} size="sm" locale={locale} />
          ) : (
            <Amount value={balance} size="sm" locale={locale} />
          )}
        </span>
      </a>
    </li>
  );
}

export type AccountGroupProps = {
  id: AccountGroupId;
  /** The group's heading, already translated ("Available", "Savings and investments"). */
  title: string;
  /** One amount per currency held in the group, never converted. */
  totals: ReadonlyArray<Money>;
  /** Its place among the overview's groups, for the staggered entrance. */
  index?: number;
  /** `AccountRow`s, in order. */
  children: ReactNode;
};

/** A group's entrance: rising on first paint, staggered by its place; none once regrouped. */
function groupEntrance(entrance: "rise" | "still", index: number) {
  if (entrance === "still") {
    return undefined;
  }

  return cn(
    "animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-200",
    staggerDelay(index),
  );
}

/**
 * One group of the accounts overview by use: its heading, its total (one figure per currency,
 * hatched for the restricted-use group), then its accounts.
 *
 * Motion: fades and slides up on first paint (200 ms, staggered by `index`); once the grouping has
 * changed, it does not move (`GroupedAccounts` fades it in). Cut under reduced motion.
 */
export function AccountGroup({ id, title, totals, index = 0, children }: AccountGroupProps) {
  const locale = usePageLanguage();
  const entrance = useContext(EntranceContext);

  return (
    <section
      aria-label={title}
      data-slot="account-group"
      className={cn("flex flex-col", groupEntrance(entrance, index))}
    >
      <header className="flex h-10 items-center justify-between gap-3 border-b">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="flex items-center gap-3">
          {totals.map((total) =>
            id === "restricted" ? (
              <RestrictedAmount key={total.currency} value={total} size="sm" locale={locale} />
            ) : (
              <Amount
                key={total.currency}
                value={total}
                whole
                size="sm"
                locale={locale}
                roll={false}
              />
            ),
          )}
        </span>
      </header>
      <ul className="flex flex-col divide-y">{children}</ul>
    </section>
  );
}

export type BankGroupProps = {
  /** The bank's look and name; `null` for the accounts at no bank, a group shown last. */
  bank: AvatarFace | null;
  /** How many accounts it holds in the overview: "3 accounts" beside its name. */
  count: number;
  /**
   * Its net total, one amount per currency held, never converted: what it holds less what is owed
   * to it (a loan's balance is negative).
   */
  totals: ReadonlyArray<Money>;
  /**
   * When it both holds money and lends it (a current account and a loan): each side, one amount
   * per currency, said in small beside the net total: "(€798.70 held · −€42,300.00 owed)".
   */
  split?: { held: ReadonlyArray<Money>; owed: ReadonlyArray<Money> };
  /** Every account of it is of restricted use (a meal voucher card's issuer): its total is hatched. */
  restricted?: boolean;
  /** Its place among the overview's groups, for the staggered entrance. */
  index?: number;
  /** `AccountRow`s, in order: inside it they show no avatar nor bank, and their use as a chip. */
  children: ReactNode;
};

/** Amounts in several currencies, as text: "€798.70", "€798.70, $120.00". */
function writtenAmounts(amounts: ReadonlyArray<Money>, locale: string) {
  return amounts.map((amount) => formatMoney(amount, { locale })).join(", ");
}

/** The place of a bank's avatar for the accounts at no bank: a dashed tile. */
function NoBankTile() {
  return (
    <span
      aria-hidden="true"
      className={cn(
        tileClasses("md", "rounded"),
        "border border-dashed border-input text-muted-foreground",
      )}
    >
      <Icon name="bank" size="sm" />
    </span>
  );
}

/**
 * One group of the accounts overview by bank (#209): the bank's avatar (32 px), its name, how many
 * accounts it holds, and its net total, one figure per currency, never converted; when the bank
 * holds money and lends it too, what it holds and what is owed in small beside it. Its total is
 * hatched when every account of it is of restricted use. The accounts at no bank come last, under
 * "No bank" and a dashed tile. Its accessible name is the bank's name. On a phone, the count and
 * the two sides go: the name and the net total stay.
 *
 * Motion: fades and slides up on first paint (200 ms, staggered by `index`); once the grouping has
 * changed, it does not move (`GroupedAccounts` fades it in). Cut under reduced motion. The avatar
 * does not move.
 */
export function BankGroup({
  bank,
  count,
  totals,
  split,
  restricted = false,
  index = 0,
  children,
}: BankGroupProps) {
  const messages = useUiMessages().accounts;
  const locale = usePageLanguage();
  const entrance = useContext(EntranceContext);
  const title = bank === null ? messages.noBank : bank.name;

  return (
    <section
      aria-label={title}
      data-slot="bank-group"
      className={cn("flex flex-col", groupEntrance(entrance, index))}
    >
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2">
        <span className="flex min-w-0 items-center gap-2">
          {bank === null ? (
            <NoBankTile />
          ) : (
            <Avatar name={bank.name} src={bank.src} color={bank.color} size="md" />
          )}
          <h3
            className={cn(
              "truncate text-sm font-semibold",
              bank === null && "text-muted-foreground",
            )}
          >
            {title}
          </h3>
          <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
            {messages.count(count)}
          </span>
        </span>
        <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {totals.map((total) =>
            restricted ? (
              <RestrictedAmount key={total.currency} value={total} size="sm" locale={locale} />
            ) : (
              <Amount key={total.currency} value={total} size="sm" locale={locale} roll={false} />
            ),
          )}
          {split === undefined ? null : (
            <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
              {messages.bankSplit(
                writtenAmounts(split.held, locale),
                writtenAmounts(split.owed, locale),
              )}
            </span>
          )}
        </span>
      </header>
      <InBankGroupContext value>
        <ul className="flex flex-col divide-y">{children}</ul>
      </InBankGroupContext>
    </section>
  );
}

/**
 * The choice of how the accounts are grouped, above the groups: "By use" or "By bank", a
 * `SegmentedChoice` (a radio group the arrow keys move through). The page keeps the choice.
 *
 * Motion: the colours change in 200 ms (`SegmentedChoice`); cut under reduced motion.
 */
export function AccountsGroupingChoice({
  value,
  onChange,
}: {
  value: AccountsGrouping;
  onChange: (grouping: AccountsGrouping) => void;
}) {
  const messages = useUiMessages().accounts;

  return (
    <SegmentedChoice
      label={messages.grouping}
      value={value}
      choices={[
        { value: "use", label: messages.byUse },
        { value: "bank", label: messages.byBank },
      ]}
      onChange={onChange}
    />
  );
}

export type GroupedAccountsProps = {
  /** The grouping chosen, the one shown. */
  grouping: AccountsGrouping;
  /** The `AccountGroup`s, by use. */
  byUse: ReactNode;
  /** The `BankGroup`s, by bank, "No bank" last. */
  byBank: ReactNode;
};

/**
 * The accounts' groups in the grouping chosen: `byUse`'s groups, or `byBank`'s; the page gives
 * both, so that the last ones can still fade out once the grouping changes. The totals and the
 * closed accounts stay outside it.
 *
 * Motion: when the grouping changes, the groups cross-fade in 150 ms (ease-out): the last ones fade
 * out where they stood, hidden from screen readers and inert, while the new ones fade in over
 * them, in the same place; no group nor row slides or rises, and the space they take follows the
 * new ones once the last have gone. On first paint the groups rise as usual (`AccountGroup`,
 * `BankGroup`). Drawn by CSS, so that the server's markup carries no `style` attribute. Cut under
 * reduced motion: the new grouping is there at once.
 */
export function GroupedAccounts({ grouping, byUse, byBank }: GroupedAccountsProps) {
  const [shown, setShown] = useState(grouping);
  const [leaving, setLeaving] = useState<AccountsGrouping | null>(null);
  const [changed, setChanged] = useState(false);

  // The grouping changed: the one shown until now leaves, fading out.
  if (grouping !== shown) {
    setShown(grouping);
    setLeaving(shown);
    setChanged(true);
  }

  const groupsOf = (which: AccountsGrouping) => (which === "use" ? byUse : byBank);

  return (
    <div data-slot="grouped-accounts" className="grid grid-cols-1">
      {leaving === null ? null : (
        <div
          key={leaving}
          data-grouping={leaving}
          aria-hidden="true"
          inert
          className="col-start-1 row-start-1 flex min-w-0 flex-col gap-6 animate-out fade-out fill-mode-forwards duration-150 ease-out"
          onAnimationEnd={(event) => {
            // Its own fade, not a row's inside it.
            if (event.target === event.currentTarget) {
              setLeaving(null);
            }
          }}
        >
          <EntranceContext value="still">{groupsOf(leaving)}</EntranceContext>
        </div>
      )}
      <div
        key={grouping}
        data-grouping={grouping}
        className={cn(
          "col-start-1 row-start-1 flex min-w-0 flex-col gap-6",
          leaving !== null && "animate-in fade-in duration-150 ease-out",
        )}
      >
        <EntranceContext value={changed ? "still" : "rise"}>{groupsOf(grouping)}</EntranceContext>
      </div>
    </div>
  );
}

export type AccountsOverviewTotal = {
  id: AccountGroupId;
  /** Already translated ("Available", "Savings and investments", "Restricted use", "Loans"). */
  label: string;
  /** One amount per currency held in the group, never converted; a loan's total is negative. */
  amounts: ReadonlyArray<Money>;
};

export type AccountsTotalsProps = {
  totals: ReadonlyArray<AccountsOverviewTotal>;
  /**
   * What the totals leave out, already worded, one sentence each (#491: an investment account
   * whose value is unknown, counted at its cash alone); small and muted under the tiles. `id` is
   * the account's: two may read the same.
   */
  notes?: ReadonlyArray<{ readonly id: string; readonly text: string }>;
};

/**
 * The four totals at the top of the accounts page: available, savings and investments, restricted
 * use (hatched) and loans, each as one figure per currency; under them, what they leave out.
 *
 * Motion: each total fades and slides up on first paint (200 ms, staggered). Cut under reduced
 * motion. The notes do not move.
 */
export function AccountsTotals({ totals, notes = [] }: AccountsTotalsProps) {
  const locale = usePageLanguage();

  return (
    <div data-slot="accounts-totals" className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-3">
        {totals.map((total, index) => (
          <div
            key={total.id}
            className={cn(
              "flex flex-col gap-1 rounded-lg border p-3 animate-in fade-in slide-in-from-bottom-1 fill-mode-both duration-200",
              staggerDelay(index),
            )}
          >
            <span className="text-xs text-muted-foreground">{total.label}</span>
            <span className="flex flex-wrap items-baseline gap-2">
              {total.amounts.map((amount) =>
                total.id === "restricted" ? (
                  <RestrictedAmount
                    key={amount.currency}
                    value={amount}
                    size="lg"
                    locale={locale}
                  />
                ) : (
                  <Amount
                    key={amount.currency}
                    value={amount}
                    whole
                    size="lg"
                    locale={locale}
                    roll={false}
                  />
                ),
              )}
            </span>
          </div>
        ))}
      </div>
      {notes.map((note) => (
        <p key={note.id} className="text-xs text-muted-foreground">
          {note.text}
        </p>
      ))}
    </div>
  );
}

/**
 * The closed accounts, apart from the rest and collapsed by default (a native disclosure: no
 * script needed to open it).
 */
export function ClosedAccounts({ count, children }: { count: number; children: ReactNode }) {
  const messages = useUiMessages();

  return (
    <details data-slot="closed-accounts" className="group rounded-lg border">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 px-3 text-sm text-muted-foreground marker:hidden">
        <span className="flex transition-transform duration-150 ease-out group-open:rotate-180">
          <Icon name="expand" size="sm" />
        </span>
        {messages.accounts.closed(count)}
      </summary>
      <ul className="flex flex-col divide-y border-t px-3">{children}</ul>
    </details>
  );
}

/**
 * The accounts overview on its way: the totals' place and `groups` groups of `rows` rows each, at
 * the same heights as the loaded page.
 */
export function AccountsOverviewSkeleton({
  groups = 4,
  rows = 3,
}: {
  groups?: number;
  rows?: number;
}) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex w-40 flex-col gap-2 rounded-lg border p-3">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-24" />
            </div>
          ))}
        </div>
        {Array.from({ length: groups }, (_, group) => (
          <div key={group} className="flex flex-col gap-2">
            <div className="flex h-10 items-center justify-between border-b">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-20" />
            </div>
            <div className="flex flex-col divide-y">
              {Array.from({ length: rows }, (_, row) => (
                <div key={row} className="flex h-14 items-center gap-3">
                  <Skeleton className="h-4 flex-1" />
                  <Skeleton className="hidden h-4 w-32 sm:block" />
                  <Skeleton className="hidden h-4 w-16 md:block" />
                  <Skeleton className="hidden h-4 w-32 md:block" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
