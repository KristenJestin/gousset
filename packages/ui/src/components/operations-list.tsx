import { createVirtualizer } from "@ui-sdk/core";
import type { VirtualItem } from "@ui-sdk/core";
import { AnimatePresence, domMax, LazyMotion, m, useIsPresent } from "motion/react";
import type { Variants } from "motion/react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import { useHydrated } from "../hooks/use-hydrated";
import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { monthHandover, monthStartedBy } from "../lib/month-handover";
import type { MonthHandover } from "../lib/month-handover";
import { transition } from "../lib/motion";
import { asksNextPage, rowsMark } from "../lib/next-page";
import { paletteText } from "../lib/palette";
import type { PaletteColor } from "../lib/palette";
import { cn } from "../lib/utils";
import { Amount, AmountSkeleton } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Chip } from "./chip";
import { EmptyState } from "./empty-state";
import { FilterLink } from "./filter-link";
import { Icon } from "./icon";
import { InvestmentMark } from "./investment-mark";
import type { CategoryIconName, IconName } from "./icons";
import { Loader } from "./loader";
import { MonthSeparator } from "./month-separator";
import { PlannedMark } from "./planned-mark";
import type { PlannedMarkProps } from "./planned-mark";
import { Skeleton, SkeletonFrame } from "./skeleton";
import { SubjectChips } from "./subject-chips";
import type { SubjectChipView } from "./subject-chips";

export type OperationRow = {
  id: string;
  /** Already worded ("Oct 21", or "Oct 21, 2024" in another year than the current one). */
  day: string;
  /**
   * Its month, already worded ("March", or "December 2025" in another year than the current one,
   * #456): a `MonthSeparator` says it over the first row of each. Left out, no separator.
   */
  month?: string;
  /**
   * What the row reads by: the merchant's name when the line has one (#413), else the statement
   * line's label, as imported.
   */
  label: string;
  /**
   * The bank's label, as imported, under `label`, smaller and muted, when `label` is the
   * merchant's name; left out, `label` is the bank's own.
   */
  bankLabel?: string;
  /**
   * The merchant's id when the label is its name (#415): the name links to the lines that paid it,
   * when the page gives links (`FilterLinks`). A line that names no merchant (a bank's) has none.
   */
  merchantId?: string;
  /** The account's name, already worded. */
  account: string;
  /** The account's id: its name links to that account's lines (#415). */
  accountId?: string;
  amount: Money;
  /** Held for review: a "To review" chip beside the label. */
  toReview?: boolean;
  /**
   * A meal card's top-up on the bank card (#417): the purchase it paid the rest of, already worded
   * ("Rest of Riverside Market, May 6"), in the muted colour beside the label.
   */
  restOf?: string;
  /** Its category's name, already worded ("Food › Groceries"); shown with `withCategory`. */
  category?: string;
  /** Its category's id: its name links to the lines of that category, its children's too (#415). */
  categoryId?: string;
  /** What its expense is for (#37), by name; shown with `withSubjects`. */
  subjects?: ReadonlyArray<SubjectChipView>;
  /** Who it paid (#204), by logo or initials before its label; shown with `withAvatars`. */
  avatar?: AvatarFace;
  /** Its category's icon (none: `other`'s), shown before its name in its colour (#205). */
  categoryIcon?: CategoryIconName | null;
  /** The colour its category is shown in; none: the muted text's. */
  categoryColor?: PaletteColor | null;
  /**
   * Maybe a refund (#208), no income until the user answers: a "Maybe a refund" chip beside the
   * label, and no category, which would read as an income of it.
   */
  maybeRefund?: boolean;
  /**
   * A change in value (#411): a noted balance's movement on an investment account or a loan,
   * neither income nor expense. A "Change in value" chip beside the label, no category, and its
   * amount in the muted colour, with its sign, as money neither in nor out.
   */
  valueChange?: boolean;
  /**
   * Among the lines to review, a maybe refund listed for its group (#207): how many other lines
   * coming back are proposed with it as refunds of one purchase, said in place of the category.
   */
  refundsWith?: number;
  /** The planned payment's occurrence it paid (#454): a `PlannedMark` among its marks. */
  planned?: PlannedMarkProps;
  /**
   * A trade's cash line (#455: a purchase, a sale, a dividend, a fee), which `label` words
   * ("Purchase · 20 units") and `avatar` shows the broker of: its `security`'s name under it, and
   * an `InvestmentMark` in place of its category.
   */
  trade?: { security?: string };
  /**
   * A deposit's or a withdrawal's cash line (#482), which `label` words ("Deposit") and `avatar`
   * shows the broker of: `transfer` under it says the other account ("from Everyday account") or
   * that none is paired yet. Once `paired`, "Transfer" stands in place of its category.
   *
   * A paired transfer's side on any other account (#557) has it too, with its own label: only
   * `transfer` ("to Stock savings plan") and `paired` are given.
   */
  cashMove?: { transfer: string; paired: boolean };
  /**
   * The user's own words on the line (#457), muted under its name (and under the bank's label), on
   * one line, cut. A row that already has a second line grows by one.
   */
  note?: string;
  /**
   * The purchase paid in instalments it pays one of (#576), already worded ("Instalment 2 of 3 ·
   * NordTech"): first in the row's second line, before the bank's label, which gives way.
   */
  purchase?: string;
};

export type OperationsListProps = {
  /** The lines loaded so far, newest first, as the page orders them. */
  rows: ReadonlyArray<OperationRow>;
  /** How many lines match in all, loaded or not: each row's `aria-setsize`. */
  total: number;
  /** Runs once the rows shown come near the last loaded one: load the next page. */
  onEnd?: () => void;
  /** While the next page loads: a line under the rows says so. */
  loadingMore?: boolean;
  /** The line whose detail is open: its row is marked, kept rendered and scrolled into view. */
  openId?: string;
  onOpen: (id: string) => void;
  /** What the list is, for screen readers ("Operations"). */
  label: string;
  /** The page's words when nothing matches; a general sentence otherwise. */
  emptyText?: string;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
  /** A "Category" column, on a wide screen, with each row's `category`. */
  withCategory?: boolean;
  /** A "Subjects" column (#37), on a wider screen still, with each row's `subjects` as chips. */
  withSubjects?: boolean;
  /**
   * Each row's `avatar` (24 px) before its label; a row with none keeps the room empty, so that the
   * labels line up.
   */
  withAvatars?: boolean;
  /**
   * The line that leaves the rows because it was just reviewed (#35): as it goes, it folds away
   * (its height to 0) rather than fade. Give it before, or with, the rows without it.
   */
  foldingId?: string;
};

/** Every row's height, in pixels: `h-12`. The virtualiser places rows by it. */
const ROW_HEIGHT = 48;

/** The height a `MonthSeparator` adds over the first row of a month, in pixels: `h-8`. */
const MONTH_HEIGHT = 32;

/** The height a note adds to a row whose second line is taken already, in pixels. */
const NOTE_HEIGHT = 16;

/**
 * Whether the row's note takes a third line: its name's second one holds the bank's label, a
 * trade's security, a deposit's transfer or a group's mention already.
 */
const hasThirdLine = (row: OperationRow | undefined) =>
  row?.note !== undefined &&
  (row.bankLabel !== undefined ||
    row.purchase !== undefined ||
    row.trade !== undefined ||
    row.cashMove !== undefined ||
    (row.maybeRefund === true && (row.refundsWith ?? 0) > 0));

/** A row's height as `estimate` counts it: 48 px, 32 more for a month, 16 more for a third line. */
const heightOf = (month: boolean, tall: boolean) =>
  month ? (tall ? "h-24" : "h-20") : tall ? "h-16" : "h-12";

/** How many subject chips a row draws before "+N": its column is 160 px wide. */
const ROW_SUBJECTS = 2;

/**
 * How many rows the server writes, in the flow, before the list takes over in the browser: enough
 * for a tall screen (24 × 48 px), few enough that the first paint stays light.
 */
const FIRST_PAINT_ROWS = 24;

/**
 * How a row leaves: with a change of the rows or not, the row reviewed, which folds, and the one
 * that folds down to its month's separator only, which the next row takes over (`monthHandover`).
 */
type Leaving = { fading: boolean; foldingId: string | undefined; holdingId: string | undefined };

/**
 * What the rows on their way out are told of a handover, by context: a row leaving keeps the props
 * it had.
 */
const Handing = createContext<
  | {
      /** The row that holds the month's separator as its line folds. */
      holdingId: string;
      /** The row reviewed last, whose fold ends the handover. */
      lastId: string | undefined;
      done: boolean;
      end: () => void;
    }
  | undefined
>(undefined);

// A row that comes with a change of the rows fades in, one that goes fades out; a row that enters
// or leaves the window by scrolling comes and goes at once (`custom` says which). The row just
// reviewed folds away: its height to 0, in 200 ms, ease-out; when the next row takes its month's
// separator over, its height to the separator's only, which stays. Each row's own, to know it is
// that one.
const rowMotion = (id: string) =>
  ({
    hidden: { opacity: 0 },
    shown: { opacity: 1 },
    gone: ({ fading, foldingId, holdingId }: Leaving) =>
      holdingId === id
        ? { height: MONTH_HEIGHT, opacity: 1, transition: transition.base }
        : foldingId === id
          ? { height: 0, opacity: 0, transition: transition.base }
          : fading
            ? { opacity: 0 }
            : { opacity: 0, transition: { duration: 0 } },
  }) satisfies Variants;

type Followed = Pick<OperationsListProps, "rows" | "total" | "openId" | "onEnd">;

/**
 * The virtualiser and what it reads when it runs, outside React's render: the latest rows, the
 * open line and the focused one. Made once per list; `follow` gives it each render's props.
 */
function rowWindow(first: Followed) {
  let props = first;
  let focusedId: string | null = null;
  // The rows the list last asked the next page for (`rowsMark`).
  let askedFor: string | null = null;
  const none: Array<VirtualItem> = [];

  const indexOf = (id: string | null | undefined) =>
    id === null || id === undefined ? -1 : props.rows.findIndex((row) => row.id === id);

  // The open line and the focused one stay in the page wherever the list is scrolled: the detail
  // gives the focus back to its row, and the focus never falls to the page.
  const kept = () => [indexOf(props.openId), indexOf(focusedId)].filter((index) => index >= 0);

  // Not the virtualiser's `onEnd`, which asks once per row count for good: the list's rows are
  // replaced, not only lengthened, and a new search with as many rows must ask again
  // (`asksNextPage`). The list stays mounted across searches so that its rows slide.
  // A row that starts a month is taller by its separator, one with a third line by its note; its
  // key says so, so that a row that gains or loses either (another page, another search, a note
  // written) is sized again.
  const virtual = createVirtualizer({
    count: () => props.rows.length,
    estimate: (index) =>
      ROW_HEIGHT +
      (monthStartedBy(props.rows, index) === undefined ? 0 : MONTH_HEIGHT) +
      (hasThirdLine(props.rows[index]) ? NOTE_HEIGHT : 0),
    key: (index) => {
      const row = props.rows[index];
      const id = row?.id ?? String(index);
      const month = monthStartedBy(props.rows, index) === undefined ? "" : ":month";

      return `${id}${month}${hasThirdLine(row) ? ":note" : ""}`;
    },
    keep: kept,
  });

  const askIfNearEnd = () => {
    const keep = new Set(kept());
    const lastShown = virtual.items().findLast((item) => !keep.has(item.index))?.index ?? -1;
    const mark = rowsMark(props.rows, props.total);

    if (asksNextPage(lastShown, props.rows.length, mark, askedFor)) {
      askedFor = mark;
      // Out of the virtualiser's update and React's commit, as the virtualiser's own does.
      queueMicrotask(() => props.onEnd?.());
    }
  };

  virtual.subscribe(askIfNearEnd);

  return {
    virtual,
    subscribe: (listener: () => void) => virtual.subscribe(listener),
    items: () => virtual.items(),
    /** On the server and while hydrating: the list is drawn in the flow, not by the window. */
    none: () => none,
    connect: (scroller: HTMLElement) => {
      const disconnect = virtual.connect(scroller);

      askIfNearEnd();

      return disconnect;
    },
    follow: (next: Followed) => {
      props = next;
      virtual.refresh();
      askIfNearEnd();
    },
    focus: (id: string | null) => {
      focusedId = id;
    },
  };
}

const COLUMN = {
  // Wide enough for a day of another year, "Sep 30, 2024" or "30 sept. 2024" (#288).
  day: "w-24 shrink-0",
  line: "flex min-w-0 flex-1 items-center gap-2",
  // Shown while the list has room for them: a narrow list (a phone, a small window) gives them up,
  // the subjects first, then the category, never the amounts.
  account: "hidden w-40 shrink-0 truncate @xl:block",
  // Wider on a wide list; a name too long for it stays on one line, cut at its start (#558).
  category: "hidden w-40 shrink-0 @3xl:flex @5xl:w-48",
  subjects: "hidden w-40 shrink-0 @4xl:flex",
  // A narrow list gives the amount its own width only, the rest to the name (#474).
  amount: "flex shrink-0 justify-end @xl:w-28",
};

/**
 * The operations (docs/wireframes, screen 2, block 2): every statement line, newest first, one row
 * each: its day, its name (its merchant's when it has one, with the bank's label under it, smaller
 * and muted, #413: no motion of its own, it comes and goes with its row; else its raw label, with a "To review" chip on a held line, a "Maybe a refund" one on a
 * line that may be a refund, whose category it leaves out, a "Change in value" one on a noted
 * balance's movement of an investment account or a loan, which has no category), its category
 * (`withCategory`), its account and its amount, coloured by its direction: money in in `--amount-in` with a plus, money out in the text's
 * colour with a minus. A row opens the line (`onOpen`), by press or keyboard. Virtualised with ui-sdk's
 * `createVirtualizer`: only the rows in view (and a few around) are in the page, each 48 px (80 px
 * for one that starts a month; 16 px more for one with a third line, its note's), in a
 * scroller of its own that fills its parent's height; `onEnd` asks for the next page.
 *
 * Server rendering: the first paint carries its data, and the Content Security Policy forbids
 * `style` attributes in the server's markup. So the server (and the hydration) writes the first
 * rows in the flow, with no position of their own; once hydrated, the same rows are placed by the
 * virtualiser, their `top` set from script (which the policy allows), where they already stood.
 *
 * Motion: when the rows change (a new search, a filter), the rows that stay slide to their new
 * place (a layout move, by transform), new ones fade in and gone ones fade out, in 200 ms
 * (ease-out). Rows that enter or leave the view by scrolling neither fade nor slide. The line just
 * reviewed (`foldingId`) folds away instead: its height to 0 in 200 ms, ease-out, as the rows
 * under it slide up. Cut under reduced motion. When nothing matches, the rows that were there fade
 * out over the empty state. A row's chips have no motion of their own: they come and go with it.
 * A line answered (#208) loses its "Maybe a refund" chip at once, when the list is read again.
 *
 * With `withAvatars`, who each line paid shows before its label: its logo or initials, 24 px, hidden
 * from screen readers (the label names it); it does not move but with its row.
 *
 * The account column shows while the list is at least 576 px wide, the category column while it
 * is at least 768 px wide, the subjects' (`withSubjects`, #37) while it is at least 896 px wide
 * (container queries): a narrower list gives them up, never the amounts. A row's subjects are
 * chips, two at most and "+N" for the others. An open line's detail is a sheet over the list
 * (#182), which keeps its width. A category's name stays on one line (#558, which reverses #494
 * here): its column is 192 px on a list of 1,024 px or more, 160 px under it, and a longer name is
 * cut at its start, "…ing out › Takeaway", so that its end, the child category, stays whole; the
 * whole name is its `title`, and every row keeps its height. No motion: the cut is static.
 *
 * Months and years (#456, #288): a `MonthSeparator` over the first row of each month says which
 * (that row 80 px tall): drawn by the server, never focused, out of the rows' count
 * (`aria-setsize`), and with no motion of its own: it comes and goes with its row. When the row
 * reviewed opened a month and the next row is of that month too, the separator stays still: only
 * the reviewed line folds under it (and fades), as the next line slides up into its place, in the
 * fold's 200 ms (ease-out), cut under reduced motion; the next row then has the separator, nothing
 * moving. A month is never said twice and no row covers another. A line of another year than the
 * current one says its year in its day too ("Jan 23, 2024"), the day column 96 px wide to hold it.
 *
 * A line that paid a planned payment's occurrence (#454) carries a `PlannedMark` after its name and
 * chips, which keeps the row's height: focusable, a press on it opens the line as the rest of the
 * row does. No motion: the mark is static and comes and goes with its row.
 *
 * A trade's cash line (#455) names its security under its name and says "Investment" in place of a
 * category (`InvestmentMark`), under the name too while the list is too narrow for that column,
 * first on that line so that it starts where the name does. No
 * motion: both are static and come and go with their row.
 *
 * A deposit's or a withdrawal's cash line (#482) says under its name the other account of its
 * transfer, or that none is paired yet; paired, "Transfer" stands in the category's column, muted,
 * with the transfer icon, and no filter. A paired transfer's side on any other account (#557) reads
 * the same. No motion: all of it is static and comes and goes with its row.
 *
 * The user's note on a line (#457) is muted under its name, on one line, cut, in their words. A
 * row that already says a second line (the bank's label) grows to 64 px to hold it. No motion of
 * its own: it comes and goes with its row.
 *
 * On a narrow row (#474) the badge yields first: while the line's column is under 256 px, "To
 * review", "Maybe a refund" and "Change in value" are their icon alone, their words kept for screen
 * readers, and the name keeps 48 px at least before its ellipsis; a list under 576 px gives the
 * amounts their own width only, and the name the rest. No motion: all of it is static.
 *
 * A change in value (#411) has no motion of its own: its chip comes and goes with its row, and its
 * amount, in the muted colour, is no income's green nor an expense's text.
 *
 * A meal card's top-up on the bank card (#417) says, beside its label, in the muted colour, the
 * purchase it paid the rest of ("Rest of Riverside Market, May 6"): no motion of its own, it comes
 * and goes with its row; on a narrow row the label and it give way alike, truncated.
 *
 * Filters (#415): a row's merchant (its name, when it has one), category, account and subjects are
 * links, when the page gives them (`FilterLinks`), each to the operations with that filter added to
 * those set. The row is the list item's own box, which a press anywhere on it opens; its button is
 * the day, named by every cell of the row, and the focus ring is drawn around the whole row. A link
 * is never inside the button, and a press on one never opens the line. They have no motion of
 * their own: the underline comes at once; the rows move as they do for any filter.
 *
 * Motion of the subjects: a chip that comes to a row fades in, one that goes fades out, in 150 ms
 * (ease-out), as `SubjectChips` does; cut under reduced motion.
 */
export function OperationsList({
  rows,
  total,
  onEnd,
  loadingMore,
  openId,
  onOpen,
  label,
  emptyText,
  locale,
  withCategory = false,
  withSubjects = false,
  withAvatars = false,
  foldingId,
}: OperationsListProps) {
  const messages = useUiMessages().operations;
  const pageLocale = usePageLanguage();
  const writtenIn = locale ?? pageLocale;
  const hydrated = useHydrated();
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLUListElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const lastOpen = useRef<string | undefined>(undefined);
  const [shown] = useState(() => rowWindow({ rows, total, openId, onEnd }));
  const virtual = shown.virtual;
  const items = useSyncExternalStore(shown.subscribe, shown.items, shown.none);

  // The rows before the last change, until the list is scrolled: a row missing from them fades in
  // when it mounts. A row mounted by scrolling never does. And the month's separator that change
  // passes from a row to the next.
  const [change, setChange] = useState<{
    rows: ReadonlyArray<OperationRow>;
    before: ReadonlySet<string> | null;
    handover: MonthHandover | undefined;
  }>({ rows, before: null, handover: undefined });

  if (change.rows !== rows) {
    setChange({
      rows,
      before: new Set(change.rows.map((row) => row.id)),
      // `items` are still those of the rows before: the virtualiser follows after the commit.
      handover: monthHandover(
        change.handover,
        change.rows,
        rows,
        foldingId,
        items.some((item) => change.rows[item.index]?.id === foldingId),
      ),
    });
  }

  // The line folded: the row that takes its month's separator over now draws it.
  const endHandover = () =>
    setChange((current) =>
      current.handover?.done === false
        ? { ...current, handover: { ...current.handover, done: true } }
        : current,
    );

  const fading = change.before !== null;
  const { handover } = change;
  const leaving: Leaving = { fading, foldingId, holdingId: handover?.from };

  useLayoutEffect(() => {
    shown.follow({ rows, total, openId, onEnd });

    if (box.current !== null) {
      box.current.style.height = `${virtual.size()}px`;
    }
  });

  useLayoutEffect(() => {
    if (!hydrated || scroller.current === null) {
      return;
    }

    return shown.connect(scroller.current);
  }, [hydrated, shown]);

  // Opening a line brings its row into view (once: a page loaded later leaves the scroll alone);
  // closing gives the focus back to it.
  useEffect(() => {
    if (openId !== undefined && openId !== lastOpen.current) {
      virtual.scrollToIndex(rows.findIndex((row) => row.id === openId));
    } else if (openId === undefined && lastOpen.current !== undefined) {
      buttons.current.get(lastOpen.current)?.focus();
    }

    lastOpen.current = openId;
  }, [openId, rows, virtual]);

  const rowButton = (row: OperationRow) => (
    <RowButton
      row={row}
      open={row.id === openId}
      withCategory={withCategory}
      withSubjects={withSubjects}
      withAvatars={withAvatars}
      locale={writtenIn}
      onOpen={onOpen}
      onFocusChange={(focused) => shown.focus(focused ? row.id : null)}
      register={(button) => {
        if (button === null) {
          buttons.current.delete(row.id);
        } else {
          buttons.current.set(row.id, button);
        }
      }}
    />
  );

  return (
    <LazyMotion features={domMax}>
      <div data-slot="operations-list" className="@container/list flex h-full min-h-0 flex-col">
        <ColumnTitles withCategory={withCategory} withSubjects={withSubjects} />
        <m.div
          ref={scroller}
          layoutScroll
          data-slot="operations-scroller"
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
          onScroll={() => {
            if (change.before !== null) {
              // From the current state: a handover may have ended since this render.
              setChange((current) => ({ ...current, before: null }));
            }
          }}
        >
          {/* One list and one `AnimatePresence` from the server's first paint on, so that a row that
              goes always fades out, even the last one. */}
          <ul ref={box} aria-label={label} className="relative">
            <Handing
              value={
                handover === undefined
                  ? undefined
                  : {
                      holdingId: handover.from,
                      lastId: foldingId,
                      done: handover.done,
                      end: endHandover,
                    }
              }
            >
              <AnimatePresence initial={false} custom={leaving}>
                {hydrated
                  ? items.map((item) => {
                      const row = rows[item.index];

                      return row === undefined ? null : (
                        <PlacedRow
                          key={row.id}
                          id={row.id}
                          month={monthStartedBy(rows, item.index)}
                          tall={hasThirdLine(row)}
                          takes={handover?.to === row.id ? handover : undefined}
                          start={item.start}
                          leaving={leaving}
                          fadesIn={change.before !== null && !change.before.has(row.id)}
                          total={total}
                          position={item.index + 1}
                        >
                          {rowButton(row)}
                        </PlacedRow>
                      );
                    })
                  : // The server's rows, in the flow, with no `style` attribute (see above).
                    rows.slice(0, FIRST_PAINT_ROWS).map((row, index) => (
                      <li
                        key={row.id}
                        aria-setsize={total}
                        aria-posinset={index + 1}
                        data-slot="operation-row"
                        className={cn(
                          "flex flex-col border-b bg-card",
                          heightOf(monthStartedBy(rows, index) !== undefined, hasThirdLine(row)),
                        )}
                      >
                        <RowMonth month={monthStartedBy(rows, index)} />
                        {rowButton(row)}
                      </li>
                    ))}
              </AnimatePresence>
            </Handing>
          </ul>
          {rows.length === 0 ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <EmptyState title={emptyText ?? messages.empty} />
            </div>
          ) : null}
          {loadingMore === true ? (
            <p
              role="status"
              className="flex h-12 items-center justify-center gap-2 text-sm text-muted-foreground"
            >
              <Loader size="md" />
              {messages.loadingMore}
            </p>
          ) : null}
        </m.div>
      </div>
    </LazyMotion>
  );
}

/**
 * A row of the hydrated list, placed at `start` from script, never by a `style` attribute (see
 * `OperationsList`). A layout effect rather than a ref callback: Motion calls an `m.li`'s ref once,
 * at mount, so a row that stays through a change of the rows would keep its old place. Set in the
 * commit, the new place is what Motion measures after it, against the one it read before: the row
 * slides from there (`layout="position"`, by transform).
 */
function PlacedRow({
  id,
  month,
  tall,
  takes,
  start,
  leaving,
  fadesIn,
  total,
  position,
  children,
}: {
  id: string;
  /** The month the row starts, drawn over it: the row is taller by its separator. */
  month: string | undefined;
  /** It has a third line, its note's: taller by it. */
  tall: boolean;
  /** The handover this row takes its month's separator from, if any. */
  takes: MonthHandover | undefined;
  start: number;
  /** How rows leave. */
  leaving: Leaving;
  /** Came with a change of the rows, not by scrolling. */
  fadesIn: boolean;
  total: number;
  position: number;
  children: ReactNode;
}) {
  const element = useRef<HTMLLIElement>(null);
  const present = useIsPresent();
  const handing = useContext(Handing);
  const holding = !present && handing?.holdingId === id;
  // Taking a separator over, while the line above folds under it: no separator of its own yet, and
  // placed under that one.
  const waits = takes?.done === false;
  const top = waits ? start + MONTH_HEIGHT : start;

  useLayoutEffect(() => {
    if (element.current !== null) {
      element.current.style.top = `${top}px`;
    }
  }, [top]);

  return (
    <m.li
      ref={element}
      layout="position"
      // A row that takes a separator over moves only when its line does, `MONTH_HEIGHT` under its
      // start: when the separator comes to it, the row grows upwards by it and nothing is to slide.
      layoutDependency={takes === undefined ? undefined : start + MONTH_HEIGHT}
      variants={rowMotion(id)}
      custom={leaving}
      initial={fadesIn ? "hidden" : false}
      animate="shown"
      exit="gone"
      transition={transition.base}
      // Not `AnimatePresence`'s `onExitComplete`, which may run a paint after the row is gone,
      // leaving a frame with no separator.
      onAnimationComplete={(played) => {
        if (played === "gone" && handing?.lastId === id) {
          handing.end();
        }
      }}
      aria-setsize={total}
      aria-posinset={position}
      data-slot="operation-row"
      // Hidden overflow: a row folding away takes its content with it.
      className={cn(
        "absolute inset-x-0 flex flex-col overflow-hidden border-b bg-card",
        heightOf(month !== undefined && !waits, tall),
      )}
    >
      {/* Leaving, its separator keeps its room but is no longer drawn: the next row, of the same
          month, has it now, and a month is never said twice. Unless it holds it for that row while
          its line folds. */}
      <RowMonth
        month={waits ? undefined : month}
        shown={present || (holding && handing?.done === false)}
      />
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col transition-opacity duration-200 ease-out",
          holding && "opacity-0",
        )}
      >
        {children}
      </div>
    </m.li>
  );
}

/**
 * The month a row starts, over it; nothing for a row of the month above. Not `shown` (its row
 * leaves), it keeps its room, undrawn.
 */
function RowMonth({ month, shown = true }: { month: string | undefined; shown?: boolean }) {
  return month === undefined ? null : (
    <div className={cn("flex shrink-0 flex-col", !shown && "invisible")}>
      <MonthSeparator month={month} inset />
    </div>
  );
}

/** The columns' names over the rows; the rows say their own text, so it is only drawn. */
function ColumnTitles({
  withCategory,
  withSubjects,
}: {
  withCategory: boolean;
  withSubjects: boolean;
}) {
  const columns = useUiMessages().operations.columns;

  return (
    <div
      aria-hidden="true"
      className="flex h-9 shrink-0 items-center gap-3 border-b px-3 text-xs font-medium text-muted-foreground"
    >
      <span className={COLUMN.day}>{columns.day}</span>
      <span className={COLUMN.line}>{columns.label}</span>
      {withCategory ? <span className={COLUMN.category}>{columns.category}</span> : null}
      {withSubjects ? <span className={COLUMN.subjects}>{columns.subjects}</span> : null}
      <span className={COLUMN.account}>{columns.account}</span>
      <span className={COLUMN.amount}>{columns.amount}</span>
    </div>
  );
}

function RowButton({
  row,
  open,
  withCategory,
  withSubjects,
  withAvatars,
  locale,
  onOpen,
  onFocusChange,
  register,
}: {
  row: OperationRow;
  open: boolean;
  withCategory: boolean;
  withSubjects: boolean;
  withAvatars: boolean;
  locale: string;
  onOpen: (id: string) => void;
  onFocusChange: (focused: boolean) => void;
  register: (button: HTMLButtonElement | null) => void;
}) {
  const messages = useUiMessages().operations;
  const named = useId();
  // A maybe refund listed once for its group (#207): said at every width.
  const refundsWith = row.maybeRefund === true ? messages.refundsWith(row.refundsWith ?? 0) : "";

  const merchantName = <span className="truncate">{row.label}</span>;

  const labelled = (
    <>
      {/* On a narrow line the badge yields before the name, which keeps a few characters (#474). */}
      <span data-slot="operation-name" className="flex min-w-12 @3xs/line:min-w-0">
        {row.merchantId === undefined ? (
          merchantName
        ) : (
          <FilterLink target={{ kind: "merchant", id: row.merchantId, name: row.label }}>
            {merchantName}
          </FilterLink>
        )}
      </span>
      {row.restOf === undefined ? null : (
        // Beside the name, which is the shop's: the purchase it ends. Both give way.
        <span data-slot="operation-rest-of" className="truncate text-muted-foreground">
          {row.restOf}
        </span>
      )}
      {row.toReview === true ? <RowBadge icon="toReview">{messages.toReview}</RowBadge> : null}
      {row.maybeRefund === true ? (
        <RowBadge slot="maybe-refund" icon="maybeRefund">
          {messages.maybeRefund}
        </RowBadge>
      ) : null}
      {row.valueChange === true ? (
        <RowBadge slot="value-change" icon="valueChange">
          {messages.valueChange}
        </RowBadge>
      ) : null}
      <RowMarks row={row} />
    </>
  );

  // Under the name, in the room of a row's second line, as the group's mention takes it.
  const under =
    row.bankLabel === undefined &&
    row.purchase === undefined &&
    row.trade === undefined &&
    row.cashMove === undefined &&
    refundsWith === "" ? null : (
      <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        {row.purchase === undefined ? null : (
          <span data-slot="operation-purchase" className="shrink-0">
            {row.purchase}
          </span>
        )}
        {/* First, so that it starts where the title does on every trade's row (#474). */}
        {row.trade === undefined ? null : (
          <span className={cn("flex shrink-0", withCategory ? "@3xl/list:hidden" : undefined)}>
            <InvestmentMark />
          </span>
        )}
        {row.bankLabel === undefined ? null : (
          <span data-slot="operation-bank-label" className="truncate font-mono">
            {row.bankLabel}
          </span>
        )}
        {row.trade?.security === undefined ? null : (
          <span data-slot="operation-security" className="truncate">
            {row.trade.security}
          </span>
        )}
        {row.cashMove === undefined ? null : (
          <span data-slot="operation-transfer" className="truncate">
            {row.cashMove.transfer}
          </span>
        )}
        {refundsWith === "" ? null : (
          <span
            data-slot="refunds-with"
            className={cn("truncate", withCategory ? "@3xl/list:hidden" : undefined)}
          >
            {refundsWith}
          </span>
        )}
      </span>
    );

  const categoryName = row.maybeRefund === true ? refundsWith : row.category;

  const categoryText = (
    <>
      {row.category === undefined || row.maybeRefund === true ? null : (
        <span
          data-slot="operation-category-icon"
          data-icon={row.categoryIcon ?? "other"}
          data-color={row.categoryColor ?? undefined}
          className={cn(
            "flex shrink-0",
            row.categoryColor === undefined || row.categoryColor === null
              ? undefined
              : paletteText[row.categoryColor],
          )}
        >
          <Icon name={row.categoryIcon ?? "other"} size="sm" />
        </span>
      )}
      {/* One line, cut at its start so that its end, the child category, stays whole (#558); the
          inner span keeps the text reading left to right. The whole name is its title. */}
      <span
        data-slot="operation-category-name"
        title={categoryName}
        className="min-w-0 truncate-start"
      >
        <span dir="ltr">{categoryName}</span>
      </span>
    </>
  );

  const cells = ["day", "line", "category", "subjects", "account", "amount"] as const;
  const cellId = (cell: (typeof cells)[number]) => `${named}-${cell}`;

  // The row is the list item's own box: a press anywhere on it opens the line, and the day's button
  // is its way in for the keyboard and for assistive technology, named by every cell. The links a
  // row holds (#415) are no descendants of a button: a link in a button is invalid markup, and a
  // browser parsing the server's page would pull it out. A press on one never opens the line.
  return (
    <div
      data-open={open ? "" : undefined}
      className={cn(
        "relative flex min-h-0 w-full flex-1 cursor-pointer items-center gap-3 px-3 text-left text-sm",
        "transition-colors duration-150 ease-out hover:bg-muted data-open:bg-muted",
        "has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring",
      )}
      onClick={() => onOpen(row.id)}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
    >
      <button
        ref={register}
        type="button"
        aria-current={open ? "true" : undefined}
        aria-labelledby={cells.map(cellId).join(" ")}
        className={cn(COLUMN.day, "cursor-pointer text-left outline-none")}
      >
        <span
          id={cellId("day")}
          data-slot="operation-day"
          className="block text-muted-foreground tabular-nums"
        >
          {row.day}
        </span>
      </button>
      <span id={cellId("line")} className={cn(COLUMN.line, "@container/line")}>
        {withAvatars ? (
          <span className="flex size-6 shrink-0" data-slot="operation-avatar">
            {row.avatar === undefined ? null : (
              <Avatar
                name={row.avatar.name}
                src={row.avatar.src}
                color={row.avatar.color}
                size="sm"
              />
            )}
          </span>
        ) : null}
        {under === null && row.note === undefined ? (
          labelled
        ) : (
          // The bank's label, the group's mention and the user's note take lines of their own under
          // the name and its chips, the column's whole width: the chips never give way.
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 items-center gap-2">{labelled}</span>
            {under}
            {row.note === undefined ? null : (
              <span data-slot="operation-note" className="truncate text-xs text-muted-foreground">
                {row.note}
              </span>
            )}
          </span>
        )}
      </span>
      {withCategory ? (
        <span
          id={cellId("category")}
          className={cn(COLUMN.category, "items-center gap-1.5 text-muted-foreground")}
        >
          {row.trade !== undefined ? (
            // No category of the user's, and no filter (#455).
            <InvestmentMark />
          ) : row.cashMove?.paired === true ? (
            // A transfer's side has no category of the user's (#482).
            <>
              <span data-slot="operation-transfer-icon" className="flex shrink-0">
                <Icon name="transfer" size="sm" />
              </span>
              <span data-slot="operation-transfer-mark" className="truncate">
                {messages.transfer}
              </span>
            </>
          ) : row.categoryId === undefined ||
            row.category === undefined ||
            row.maybeRefund === true ? (
            categoryText
          ) : (
            <FilterLink target={{ kind: "category", id: row.categoryId, name: row.category }}>
              <span className="flex min-w-0 items-center gap-1.5">{categoryText}</span>
            </FilterLink>
          )}
        </span>
      ) : null}
      {withSubjects ? (
        <span id={cellId("subjects")} className={COLUMN.subjects}>
          <SubjectChips subjects={row.subjects ?? []} limit={ROW_SUBJECTS} />
        </span>
      ) : null}
      <span id={cellId("account")} className={cn(COLUMN.account, "text-muted-foreground")}>
        {row.accountId === undefined ? (
          row.account
        ) : (
          <FilterLink target={{ kind: "account", id: row.accountId, name: row.account }}>
            {row.account}
          </FilterLink>
        )}
      </span>
      <span id={cellId("amount")} className={COLUMN.amount}>
        {/* Money in is green with its plus, money out keeps the text's colour with its minus: the
            sign is always written, so the direction reads without the colour. */}
        <Amount
          value={row.amount}
          size="sm"
          roll={false}
          locale={locale}
          sign={row.amount.minor > 0 || row.valueChange === true ? "always" : "auto"}
          tone={row.valueChange === true ? "value" : row.amount.minor > 0 ? "in" : "neutral"}
        />
      </span>
    </div>
  );
}

/**
 * A row's badge after its name: a chip of words, or, on a line narrower than 256 px (a phone's),
 * its icon alone, so that the name keeps its room (#474). The words stay in the page, once, for
 * screen readers. No motion: either is static.
 */
function RowBadge({ icon, slot, children }: { icon: IconName; slot?: string; children: string }) {
  return (
    <span data-slot={slot} className="flex shrink-0">
      <span
        data-slot="row-badge-icon"
        className="flex size-5 items-center justify-center rounded-full bg-muted text-foreground @3xs/line:hidden"
      >
        <Icon name={icon} size="sm" />
      </span>
      <span className="sr-only @3xs/line:not-sr-only @3xs/line:flex">
        <Chip>{children}</Chip>
      </span>
    </span>
  );
}

/**
 * A row's small marks, after its name and chips, in one place for whatever a line says by an icon:
 * the planned payment it paid (#454). They never give way, the name does; none, nothing is drawn.
 */
function RowMarks({ row }: { row: OperationRow }) {
  return row.planned === undefined ? null : (
    <span data-slot="operation-marks" className="flex shrink-0 items-center gap-1">
      <PlannedMark {...row.planned} />
    </span>
  );
}

/**
 * `OperationsList` on its way: its column titles and `rows` rows, at the same heights, the first
 * under the room of its month.
 */
export function OperationsListSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="@container flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex h-9 shrink-0 items-center gap-3 border-b px-3">
          <Skeleton className="h-3 w-10" />
        </div>
        <div className="flex h-8 shrink-0 items-center border-b px-3">
          <Skeleton className="h-3 w-16" />
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-12 shrink-0 items-center gap-3 border-b px-3">
            <span className={COLUMN.day}>
              <Skeleton className="h-3.5 w-12" />
            </span>
            <span className={COLUMN.line}>
              <Skeleton className="h-3.5 w-48 max-w-full" />
            </span>
            <span className={COLUMN.account}>
              <Skeleton className="h-3.5 w-24" />
            </span>
            <span className={COLUMN.amount}>
              <AmountSkeleton size="sm" />
            </span>
          </div>
        ))}
      </div>
    </SkeletonFrame>
  );
}
