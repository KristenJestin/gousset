import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useHydrated } from "../hooks/use-hydrated";
import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import { DetailCameWithPage, DetailClosing, DetailSheetClose } from "../lib/detail-closing";
import { FilterLinks } from "../lib/filter-links";
import type { Money } from "../lib/money";
import { Amount, AmountSkeleton } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { FilterLink } from "./filter-link";
import { Sheet, SheetBody, SheetFrame, SheetHeader } from "./sheet";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** The import a line came from, already worded. */
export type LineImport = {
  /** The statement's file name: "statement-2026-10.csv". */
  fileName: string;
  /** "24 Oct. 2026". */
  importedOn: string;
  /** The statement's period: "1–31 Oct. 2026". */
  period: string;
};

export type LineDetailProps = {
  /**
   * The line's name, the sheet's title: its merchant's when it has one (#413), else its label.
   */
  label: string;
  /**
   * The bank's label, under the title, smaller, when the title is the merchant's name: what the
   * bank wrote. It then takes the place of the raw label's row lower down; left out, the title is
   * the label itself.
   */
  bankLabel?: string;
  amount: Money;
  /** The account's name, already worded. */
  account: string;
  /** The account's id: its name links to that account's lines (#415). */
  accountId?: string;
  /** Already worded ("21 October 2026"), as every date below. */
  bookedOn: string;
  valueOn?: string;
  /**
   * The bank's raw label, as imported, shown in a fixed-width font; empty for a line the app made
   * (a balance's movement), which has none: the row is left out.
   */
  rawLabel: string;
  memo?: string;
  counterparty?: string;
  /** The amount in its own currency, when the line was in another one than the account's. */
  originalAmount?: Money;
  /** When the money expires (a meal card's credit). */
  expiresOn?: string;
  /** A line held for review: the line it looks like, worded ("21 Oct., CB GREENMARKET, €52.00"). */
  looksLike?: string;
  /** The import it came from; left out, the line was entered by hand, unless `origin` says. */
  importedFrom?: LineImport;
  /**
   * Where a line no import read comes from, already worded ("Made from a noted balance"); left
   * out, "Entered by hand".
   */
  origin?: string;
  /**
   * In review mode (#35), what Gousset proposes for the line (`ReviewProposal`), at the very top;
   * the focus goes to it rather than to the sheet when the line opens.
   */
  review?: ReactNode;
  /**
   * A change in value (#411): a noted balance's movement on an investment account or a loan. A
   * line says it is neither income nor expense, in the place of a category, and its amount takes
   * the muted colour with its sign, as money neither in nor out.
   */
  valueChange?: boolean;
  /**
   * A trade's cash line (#455: a purchase, a sale, a dividend, a fee), which `label` words
   * ("Purchase · 20 units"). Its `security`'s name is under the title; in the place of a category,
   * "Investment" says it counts in no month's figure, with the page's link to the `position`; its
   * `broker`, by logo or initials, has a row of its own.
   */
  trade?: {
    readonly security?: string;
    readonly broker?: AvatarFace;
    readonly position: ReactNode;
  };
  /**
   * A deposit's or a withdrawal's cash line (#482), which `label` words ("Deposit"): `transfer`
   * under the title says the other account or that none is paired yet, and its `broker` has a row
   * of its own. It keeps its category and its transfer's block, as any line does.
   */
  cashMove?: { readonly transfer: string; readonly broker?: AvatarFace };
  /** Its category, to see and change: a `CategoryPicker`; left out for a line with none. */
  category?: ReactNode;
  /**
   * The category the picker shows, by id and its name as the list reads it ("Food › Groceries"):
   * a link under the picker lists that category's lines, its children's too (#415).
   */
  categoryFilter?: { readonly id: string; readonly name: string };
  /** Who the line paid (`LineMerchant`), under its category; left out for a line with none. */
  merchant?: ReactNode;
  /**
   * The bank a line that names no one went to (#418: an instalment, a fee, interest), by logo or
   * initials before its name, in a "Bank" row where a merchant's would be. It is no merchant.
   */
  bank?: AvatarFace;
  /**
   * A meal card's top-up on the bank card (#417): the purchase it paid the rest of, already worded
   * ("Rest of Riverside Market, May 6"), under who it paid; left out for every other line.
   */
  restOf?: string;
  /**
   * What its expense is for (`LineSubjects`, #37), under who it paid; left out for a line that is
   * no expense of its own (an income, a transfer, a held or split line).
   */
  subjects?: ReactNode;
  /** The user's own words on the line (`LineNote`, #457), under what it is for. */
  note?: ReactNode;
  /**
   * The planned payment's occurrence the line paid (`LinePlanned`, #282), under what it is for;
   * left out for a line that paid none.
   */
  planned?: ReactNode;
  /**
   * The purchase paid in instalments the line pays one of (`LinePurchase`, #576), under its note,
   * which is the purchase's; left out for every other line.
   */
  purchase?: ReactNode;
  /** The line's transfer or its candidates (`LineTransfer`), after its account and days. */
  transfer?: ReactNode;
  /**
   * The line's expense (`LineExpense`): the expense of several lines it is part of, its split, the
   * refunds proposed, and the actions to link or split it; after its transfer.
   */
  expense?: ReactNode;
  /** Its receipts (`LineReceipts`, #217), after its expense. */
  receipts?: ReactNode;
  onClose: () => void;
  /** The page's language (`<html lang>`) unless given. */
  locale?: string;
};

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium break-words text-foreground">{children}</dd>
    </div>
  );
}

function DetailGroup({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col gap-2 border-t pt-4">{children}</dl>;
}

/** Who a line went through, by logo or initials and name: its bank, a trade's broker. */
function NamedRow({ slot, label, face }: { slot: string; label: string; face: AvatarFace }) {
  return (
    <dl data-slot={slot} className="flex items-center justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2">
        <Avatar name={face.name} src={face.src} color={face.color} size="sm" />
        <span className="font-medium break-words text-foreground">{face.name}</span>
      </dd>
    </dl>
  );
}

/** The bank's words: its raw label, memo and counterparty; nothing for a line the app made. */
function BankWords({
  rawLabel,
  memo,
  counterparty,
}: Pick<LineDetailProps, "rawLabel" | "memo" | "counterparty">) {
  const words = useUiMessages().operations;

  if (rawLabel === "" && memo === undefined && counterparty === undefined) {
    return null;
  }

  return (
    <DetailGroup>
      {rawLabel === "" ? null : (
        <div className="flex flex-col gap-1 text-sm">
          <dt className="text-muted-foreground">{words.rawLabel}</dt>
          <dd className="font-mono text-xs break-all text-foreground">{rawLabel}</dd>
        </div>
      )}
      {memo === undefined ? null : <DetailRow label={words.memo}>{memo}</DetailRow>}
      {counterparty === undefined ? null : (
        <DetailRow label={words.counterparty}>{counterparty}</DetailRow>
      )}
    </DetailGroup>
  );
}

/**
 * One line's detail (docs/wireframes, screen 2, block 3): its title (its merchant's name when it has
 * one, with the bank's label under it, smaller: `bankLabel`, #413) and amount, its account, the
 * day it was booked and its value date, the bank's raw label (fixed-width) with its memo and
 * counterparty, the original amount when it was in another currency, its expiry, "To review:
 * looks like …" on a held line, its transfer (`transfer`, a `LineTransfer`), its expense
 * (`expense`, a `LineExpense`), its receipts (`receipts`, a `LineReceipts`), and the import it came from, "Entered by hand" or where the app
 * made it from (`origin`); first, its category, through the control the page gives (`category`),
 * who it paid (`merchant`, a `LineMerchant`), the purchase a meal card's top-up paid the rest of
 * (`restOf`, #417), still with the line, the bank a line that names no one went to (`bank`, #418: its
 * logo or initials and its name, no merchant), its subjects (`subjects`) and the user's note
 * (`note`, a `LineNote`, #457). Every text comes worded from the page. The close
 * button or Escape closes it; the focus goes into it when it opens. A trade's cash line (`trade`,
 * #455) says "Investment" in the place of a category, links to its position and names its broker.
 * A deposit's or a withdrawal's (`cashMove`, #482) says its transfer under the title and names its
 * broker.
 * On every screen (#182) it is the shared modal side `Sheet` over the list (from the right edge
 * from Tailwind's `md` on, from the bottom on a phone), its label and amount at its top:
 * `OperationsLayout`'s own, kept open from one line to the next (it draws that sheet's head and
 * body, and the focus goes back to the sheet), or one of its own elsewhere.
 *
 * The names it shows are links to the lines that share them, where the page gives links
 * (`FilterLinks`, #415): its account, its category (under the picker), who it paid and its subjects.
 *
 * Motion: the sheet slides in from its edge in 300 ms and back out in 200 ms. A detail that came
 * with the page (a line opened from the address) shows at once. The links have none of their own.
 * Cut under reduced motion.
 */
export function LineDetail({
  label,
  bankLabel,
  amount,
  account,
  accountId,
  bookedOn,
  valueOn,
  rawLabel,
  memo,
  counterparty,
  originalAmount,
  expiresOn,
  looksLike,
  importedFrom,
  origin,
  review,
  valueChange = false,
  trade,
  cashMove,
  category,
  categoryFilter,
  merchant,
  bank,
  restOf,
  subjects,
  note,
  planned,
  purchase,
  transfer,
  expense,
  receipts,
  onClose,
  locale,
}: LineDetailProps) {
  const words = useUiMessages().operations;
  const pageLocale = usePageLanguage();
  const writtenIn = locale ?? pageLocale;
  const proposal = useRef<HTMLDivElement>(null);
  const closing = use(DetailClosing);
  const cameWithPage = use(DetailCameWithPage);
  // Opened by the user once the page runs: it moves. Drawn by the server: it stays still.
  const hydrated = useHydrated();
  const [moves] = useState(hydrated);
  // In the layout's sheet, which stays open from one line to the next: what closing it does.
  const sheetClose = use(DetailSheetClose);
  const body = useRef<HTMLDivElement>(null);
  // Links to the lines of what the line shows, when the page gives them (#415).
  const linked = use(FilterLinks) !== undefined;

  // Before the sheet can be closed: closing it closes this line.
  useLayoutEffect(() => {
    sheetClose?.({ onClose });
  }, [sheetClose, onClose]);

  // The focus goes into the sheet when the user opens a line, so that Escape and Tab start there
  // (the last line's content may have held it); in review mode, onto the proposal, so that the
  // next line's is read and acted on at once. Never from a dialog opened over it meanwhile (#164:
  // the list of shortcuts asked for as the next line opens).
  useEffect(() => {
    const target = proposal.current ?? dialogOf(body.current);

    if (moves && target !== null && target !== undefined && !dialogAbove(target)) {
      target.focus();
    }
  }, [moves]);

  const content = (
    <>
      {review === undefined ? null : (
        <div
          ref={proposal}
          tabIndex={-1}
          // Where its sheet starts when it opens on this line.
          data-autofocus=""
          data-slot="line-review"
          className="rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {review}
        </div>
      )}
      {valueChange ? (
        <div
          data-slot="line-value-change"
          className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2 text-sm"
        >
          <span className="font-medium text-foreground">{words.valueChange}</span>
          <span className="text-muted-foreground">{words.valueChangeDescription}</span>
        </div>
      ) : null}
      {trade === undefined ? null : (
        <>
          <div
            data-slot="line-trade"
            className="flex flex-col items-start gap-1 rounded-md bg-muted px-3 py-2 text-sm"
          >
            <span className="font-medium text-foreground">{words.investment}</span>
            <span className="text-muted-foreground">{words.investmentDescription}</span>
            {trade.position}
          </div>
          {trade.broker === undefined ? null : (
            <NamedRow slot="line-broker" label={words.broker} face={trade.broker} />
          )}
        </>
      )}
      {cashMove?.broker === undefined ? null : (
        <NamedRow slot="line-broker" label={words.broker} face={cashMove.broker} />
      )}
      {category === undefined ? null : (
        <div data-slot="line-category" className="flex flex-col gap-1">
          {category}
          {categoryFilter === undefined || !linked ? null : (
            <p className="text-xs text-muted-foreground">
              <FilterLink
                target={{ kind: "category", id: categoryFilter.id, name: categoryFilter.name }}
              >
                {words.linesOfCategory(categoryFilter.name)}
              </FilterLink>
            </p>
          )}
        </div>
      )}
      {merchant}
      {bank === undefined ? null : <NamedRow slot="line-bank" label={words.bank} face={bank} />}
      {restOf === undefined ? null : (
        <p data-slot="line-rest-of" className="text-sm text-muted-foreground">
          {restOf}
        </p>
      )}
      {subjects}
      {note}
      {purchase}
      {planned}
      {looksLike === undefined ? null : (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-foreground">
          {words.looksLike(looksLike)}
        </p>
      )}
      <DetailGroup>
        <DetailRow label={words.account}>
          {accountId === undefined ? (
            account
          ) : (
            <FilterLink target={{ kind: "account", id: accountId, name: account }}>
              {account}
            </FilterLink>
          )}
        </DetailRow>
        <DetailRow label={words.bookedOn}>{bookedOn}</DetailRow>
        {valueOn === undefined ? null : <DetailRow label={words.valueOn}>{valueOn}</DetailRow>}
        {originalAmount === undefined ? null : (
          <DetailRow label={words.originalAmount}>
            <Amount value={originalAmount} size="sm" roll={false} locale={writtenIn} />
          </DetailRow>
        )}
        {expiresOn === undefined ? null : (
          <DetailRow label={words.expiresOn}>{expiresOn}</DetailRow>
        )}
      </DetailGroup>
      {transfer}
      {expense}
      {receipts}
      <BankWords
        // Under the title already, when the title is the merchant's name.
        rawLabel={bankLabel === undefined ? rawLabel : ""}
        memo={memo}
        counterparty={counterparty}
      />
      <DetailGroup>
        {importedFrom === undefined ? (
          <DetailRow label={words.source}>{origin ?? words.enteredByHand}</DetailRow>
        ) : (
          <>
            <DetailRow label={words.importedFrom}>{importedFrom.fileName}</DetailRow>
            <DetailRow label={words.importedOn}>{importedFrom.importedOn}</DetailRow>
            <DetailRow label={words.period}>{importedFrom.period}</DetailRow>
          </>
        )}
      </DetailGroup>
    </>
  );

  const shown = (
    <div ref={body} data-slot="line-detail" className="flex flex-col gap-4">
      {content}
    </div>
  );

  const amountShown = (
    <Amount
      value={amount}
      size="lg"
      roll={false}
      locale={writtenIn}
      sign={valueChange ? "always" : "auto"}
      tone={valueChange ? "value" : "neutral"}
    />
  );

  const underTitle =
    bankLabel !== undefined ? (
      <span data-slot="line-bank-label" className="font-mono text-xs break-all">
        {bankLabel}
      </span>
    ) : trade?.security !== undefined ? (
      <span data-slot="line-security" className="break-words">
        {trade.security}
      </span>
    ) : cashMove === undefined ? null : (
      <span data-slot="line-cash-transfer" className="break-words">
        {cashMove.transfer}
      </span>
    );

  const described =
    underTitle === null ? (
      amountShown
    ) : (
      <span className="flex flex-col gap-1">
        {underTitle}
        {amountShown}
      </span>
    );

  if (sheetClose !== undefined) {
    // The layout's sheet holds it: its head and body are this line's, on the server too.
    return (
      <>
        <SheetHeader title={label} description={described} />
        <SheetBody>{shown}</SheetBody>
      </>
    );
  }

  // A sheet of its own over the page, which leaves before it is taken away.
  return (
    <Sheet
      open={!closing}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      title={label}
      description={described}
      // Opened from the address: there at once, never sliding in on its own.
      appear={moves && !cameWithPage}
    >
      {shown}
    </Sheet>
  );
}

/** Whether a dialog is open over the page that does not hold `own`: one over the detail. */
function dialogAbove(own: Element) {
  return [
    ...document.querySelectorAll('[role="dialog"][data-open], [role="alertdialog"][data-open]'),
  ].some((dialog) => !dialog.contains(own));
}

/** The dialog an element sits in: a sheet's, to give it the focus. */
function dialogOf(element: HTMLElement | null) {
  return element?.closest<HTMLElement>('[role="dialog"]');
}

function RowSkeleton() {
  return (
    <div className="flex h-5 items-center justify-between gap-4">
      <Skeleton className="h-3.5 w-20" />
      <Skeleton className="h-3.5 w-28" />
    </div>
  );
}

/**
 * `LineDetail` on its way, in its sheet: its title and amount in the sheet's head, and three groups
 * of rows, at the same heights. In `OperationsLayout`'s sheet, or in one of its own elsewhere.
 * `onClose`: what the close button, Escape or a press on the backdrop does, as `LineDetail`'s.
 */
export function LineDetailSkeleton({ onClose }: { onClose: () => void }) {
  const sheetClose = use(DetailSheetClose);
  const inLayout = sheetClose !== undefined;

  // Before the sheet can be closed: closing it closes the line on its way.
  useLayoutEffect(() => {
    sheetClose?.({ onClose });
  }, [sheetClose, onClose]);

  const drawn = (
    <>
      <SheetHeader
        title=""
        description={
          <span className="flex flex-col gap-1">
            <span className="flex h-6 items-center">
              <Skeleton className="h-4 w-40" />
            </span>
            <AmountSkeleton size="lg" />
          </span>
        }
      />
      <SheetBody>
        <SkeletonFrame>
          <div className="flex flex-col gap-4">
            {[3, 2, 3].map((rows, group) => (
              <div key={group} className="flex flex-col gap-2 border-t pt-4">
                {Array.from({ length: rows }, (_, row) => (
                  <RowSkeleton key={row} />
                ))}
              </div>
            ))}
          </div>
        </SkeletonFrame>
      </SheetBody>
    </>
  );

  return inLayout ? (
    drawn
  ) : (
    <SheetFrame
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      {drawn}
    </SheetFrame>
  );
}
