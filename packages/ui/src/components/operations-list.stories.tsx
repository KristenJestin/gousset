import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { ReactNode } from "react";

import { InFrench } from "../stories/in-french";
import { FilterLinks } from "../lib/filter-links";
import type { RenderFilterLink } from "../lib/filter-links";
import { MADE_UP_LOGO, MERCHANTS, madeUpOperations } from "../stories/made-up";
import { AppShell, NavLink, Page, TabLink } from "./app-shell";
import { Button } from "./button";
import { FilterAnchor } from "./filter-link";
import { OperationsList, OperationsListSkeleton } from "./operations-list";
import type { OperationRow } from "./operations-list";

const ROWS: ReadonlyArray<OperationRow> = madeUpOperations(60);

const TEN_THOUSAND: ReadonlyArray<OperationRow> = madeUpOperations(10_000);

const PAGE = 50;

/** The block the page gives the list: a height of its own, so that the list scrolls in itself. */
function Frame({ children }: { children: ReactNode }) {
  return <div className="h-96 overflow-hidden rounded-lg border bg-card">{children}</div>;
}

/** A list whose rows open, as the page keeps the open line. */
function Opening({ rows, total }: { rows: ReadonlyArray<OperationRow>; total?: number }) {
  const [openId, setOpenId] = useState<string | undefined>(undefined);

  return (
    <Frame>
      <OperationsList
        rows={rows}
        total={total ?? rows.length}
        openId={openId}
        onOpen={(id) => setOpenId(id === openId ? undefined : id)}
        label="Operations"
        locale="en"
      />
    </Frame>
  );
}

/** Only the lines to review, or all of them: the rows that stay slide, the others fade. */
function Filtering() {
  const [toReview, setToReview] = useState(false);
  const rows = toReview ? ROWS.filter((row) => row.toReview === true) : ROWS;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button variant="secondary" size="sm" onClick={() => setToReview(!toReview)}>
          {toReview ? "Show every line" : "Only lines to review"}
        </Button>
      </div>
      <Frame>
        <OperationsList
          rows={rows}
          total={rows.length}
          onOpen={() => undefined}
          label="Operations"
        />
      </Frame>
    </div>
  );
}

/** Pages of 50 lines, the next one asked for near the end and loaded after a short wait. */
function Paging() {
  const [loaded, setLoaded] = useState(PAGE);
  const [loading, setLoading] = useState(false);

  return (
    <Frame>
      <OperationsList
        rows={TEN_THOUSAND.slice(0, loaded)}
        total={TEN_THOUSAND.length}
        loadingMore={loading}
        onEnd={() => {
          setLoading(true);
          setTimeout(() => {
            setLoaded((count) => count + PAGE);
            setLoading(false);
          }, 600);
        }}
        onOpen={() => undefined}
        label="Operations"
      />
    </Frame>
  );
}

/** The first page of another search, as long as the last one's. */
const SEARCHED_AGAIN: ReadonlyArray<OperationRow> = TEN_THOUSAND.slice(0, PAGE).map((row) => ({
  ...row,
  id: `again-${row.id}`,
}));

/**
 * A new search whose first page is as long as the last one's: scrolled to its end, it asks for its
 * own next page, as the last one did. The pages never come; the asks are counted.
 */
function NewSearch() {
  const [again, setAgain] = useState(false);
  const [asked, setAsked] = useState(0);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Button variant="secondary" size="sm" onClick={() => setAgain(!again)}>
          Search again
        </Button>
        <output>Next page asked {asked} times</output>
      </div>
      <Frame>
        <OperationsList
          rows={again ? SEARCHED_AGAIN : TEN_THOUSAND.slice(0, PAGE)}
          total={TEN_THOUSAND.length}
          onEnd={() => setAsked((count) => count + 1)}
          onOpen={() => undefined}
          label="Operations"
        />
      </Frame>
    </div>
  );
}

/**
 * Every statement line, newest first (screen 2, block 2): its day, its raw label with a "To
 * review" chip on a held line, its category with `withCategory` (from a laptop's width), its
 * subjects' chips with `withSubjects` (wider still, two and "+N", #37), its account (from a
 * tablet's width) and its amount, in tabular
 * figures. A row opens the line, by press, Enter or Space. Virtualised with ui-sdk: only the rows
 * in view are in the page, 48 px each (80 px for one that starts a month), in a scroller of its own
 * that fills the block the page gives it; `onEnd` asks for the next page and `loadingMore` says it
 * is coming.
 *
 * Months and years (#456, #288): a `MonthSeparator` over the first row of each month says which,
 * with its year in another than the current one, where a day carries its year too, in a 96 px day
 * column. Reviewed, a row that opened a month whose next row is of that month too folds under its
 * separator, which stays still and passes to the next row: a month is never said twice, no row
 * covers another. Every other reviewed row folds whole.
 *
 * The server writes the first rows in the flow, without any `style` attribute (the Content
 * Security Policy forbids them); once hydrated, the virtualiser places them where they stood.
 *
 * Loading: `OperationsListSkeleton`, its column titles and rows at the same heights.
 *
 * Motion: when the rows change, the rows that stay slide to their new place, new ones fade in and
 * gone ones fade out (200 ms, ease-out); scrolling moves nothing but the scroll. A subject's chip
 * that comes to a row fades in, one that goes fades out (150 ms). Opening a line, its `LineDetail`
 * grows out of the row (`operationLayoutId`). Cut under reduced motion. A row's chips ("To review",
 * "Maybe a refund") have no motion of their own: they come and go with the row, and an answered
 * line's chip goes at once when the list is read again.
 *
 * On a phone (#474) a chip is its icon, so that the name is still read, and the amount takes its
 * own width only.
 *
 * Don't: give it every line at once from the server (page it with `onEnd`), set its height on the
 * list itself (its parent's), or animate the rows a scroll brings.
 */
const meta = {
  title: "Operations/OperationsList",
  component: OperationsList,
  args: { rows: ROWS, total: ROWS.length, onOpen: () => undefined, label: "Operations" },
  render: (args) => (
    <Frame>
      <OperationsList {...args} />
    </Frame>
  ),
} satisfies Meta<typeof OperationsList>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Sixty lines; a row opens on press and is marked while open. */
export const Default: Story = { render: () => <Opening rows={ROWS} /> };

/** Ten thousand generated lines: a few dozen rows in the page at any time. */
export const TenThousandRows: Story = { render: () => <Opening rows={TEN_THOUSAND} /> };

/** Each line's category, in a column of its own from a laptop's width. */
export const WithCategory: Story = {
  args: {
    withCategory: true,
    rows: ROWS.map((row, index) => ({
      ...row,
      category: ["Groceries › Supermarket", "Housing › Rent", "Other"][index % 3],
    })),
  },
};

/**
 * A category too long for its column (192 px on a list of 1,024 px) stays on one line, cut at its
 * start, "…ing out › Takeaway", its end whole; a short one ("Groceries") shows whole (#558). The
 * whole name is its `title`. No motion: the cut is static.
 */
export const LongCategory: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <div className="w-5xl">
      <Frame>
        <OperationsList
          rows={ROWS.slice(0, 3).map((row, index) => ({
            ...row,
            category: ["Eating out › Takeaway", "Groceries", "Subscriptions › Phone and internet"][
              index
            ],
          }))}
          total={3}
          onOpen={() => undefined}
          label="Operations"
          withCategory
        />
      </Frame>
    </div>
  ),
};

/** What each line's expense is for (#37): two chips at most, "+N" for the others; most have none. */
const SUBJECTS = [
  [{ id: "van", name: "Van" }],
  [],
  [
    { id: "van", name: "Van" },
    { id: "alps", name: "Alps 2026" },
  ],
  [],
  [
    { id: "house", name: "House" },
    { id: "shed", name: "Garden shed" },
    { id: "van", name: "Van" },
  ],
];

/** The subjects, in a column of their own beside the category, from a wide list. */
export const WithSubjects: Story = {
  args: {
    withCategory: true,
    withSubjects: true,
    rows: ROWS.map((row, index) => ({
      ...row,
      category: ["Groceries › Supermarket", "Housing › Rent", "Other"][index % 3],
      subjects: SUBJECTS[index % SUBJECTS.length],
    })),
  },
};

/** What a page gives: a link to the same list with the filter added; here, dead ones. */
const renderFilter: RenderFilterLink = (_target, children, title) => (
  <FilterAnchor href="#lines" title={title}>
    {children}
  </FilterAnchor>
);

/** The longest category names of the default set, in each language (#494). */
const LONG_CATEGORIES = {
  en: [
    "Groceries › Supermarket",
    "Eating out › Restaurants",
    "Transport › Public transport",
    "Subscriptions › Phone and internet",
  ],
  fr: [
    "Courses › Supermarché",
    "Sorties au restaurant › Restaurants",
    "Transports › Transports en commun",
    "Abonnements › Téléphone et internet",
  ],
};

/** The list on its screen, in the app's frame: a window here is as wide as the app's (#494). */
function Screen({ title, categories }: { title: string; categories: ReadonlyArray<string> }) {
  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={<NavLink icon="operations" label={title} href="#operations" />}
      footer={null}
      tabBar={<TabLink icon="operations" label={title} href="#operations" />}
    >
      <Page title={title}>
        <FilterLinks value={renderFilter}>
          <Frame>
            <OperationsList
              rows={ROWS.slice(0, 7).map((row, index) => ({
                ...row,
                categoryId: `category-${index % categories.length}`,
                category: categories[index % categories.length],
                subjects: SUBJECTS[index % SUBJECTS.length],
              }))}
              total={7}
              onOpen={() => undefined}
              label="Operations"
              withAvatars
              withCategory
              withSubjects
            />
          </Frame>
        </FilterLinks>
      </Page>
    </AppShell>
  );
}

/** On the screen (#494): a long category wraps onto a second line, never cut. */
export const OnTheScreen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <Screen title="Operations" categories={LONG_CATEGORIES.en} />,
};

export const OnTheScreenFrench: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <InFrench>
      <Screen title="Opérations" categories={LONG_CATEGORIES.fr} />
    </InFrench>
  ),
};

/**
 * Who each line paid (#204), before its label: a logo, or initials on a colour; a line with no
 * merchant keeps the room empty, so that the labels line up.
 */
export const WithAvatars: Story = {
  args: {
    withAvatars: true,
    withCategory: true,
    rows: ROWS.map((row, index) => {
      const merchant = MERCHANTS[index % (MERCHANTS.length + 1)];

      return {
        ...row,
        category: ["Groceries › Supermarket", "Housing › Rent", "Other"][index % 3],
        avatar:
          merchant === undefined
            ? undefined
            : {
                name: merchant.name,
                src: merchant.id === "greenmarket" ? MADE_UP_LOGO : undefined,
              },
      };
    }),
  },
};

/** The same, on a phone: the label gives way, never the avatar nor the amount. */
export const WithAvatarsOnPhone: Story = {
  ...WithAvatars,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * A line with a merchant reads by its name, the bank's label under it, smaller and muted (#413); a
 * line with none (a transfer, a fee) reads by its label alone. The label gives way on a narrow
 * row, never the badge nor the amount; the rows keep their 48 px.
 */
export const WithMerchants: Story = {
  args: {
    withAvatars: true,
    withCategory: true,
    rows: [
      {
        id: "bakery",
        day: "Nov 23",
        label: "Riverside Bakery",
        bankLabel: "SARL ABC BOULANGE",
        account: "Current account",
        amount: { minor: -460, currency: "EUR" },
        category: "Groceries › Bakery",
        avatar: { name: "Riverside Bakery" },
      },
      {
        id: "market",
        day: "Nov 22",
        label: "Greenmarket",
        bankLabel: "CB GREENMARKET 2110 RIVERTON 21/11 CARTE 4971",
        account: "Current account",
        amount: { minor: -5200, currency: "EUR" },
        category: "Groceries › Supermarket",
        toReview: true,
        avatar: { name: "Greenmarket", src: MADE_UP_LOGO },
      },
      {
        id: "savings",
        day: "Nov 20",
        label: "MONTHLY SAVINGS TO LIVRET A",
        account: "Current account",
        amount: { minor: -20_000, currency: "EUR" },
        category: "Other",
      },
      {
        id: "refund",
        day: "Nov 19",
        label: "Pixelplay",
        bankLabel: "CARD PIXELPLAY STORE",
        account: "Current account",
        amount: { minor: 3000, currency: "EUR" },
        maybeRefund: true,
        refundsWith: 1,
        avatar: { name: "Pixelplay" },
      },
    ],
    total: 4,
  },
};

/**
 * The same on a phone: a badge is its icon ("To review", "Maybe a refund", #474), so that the name
 * is still read; its words stay for screen readers.
 */
export const WithMerchantsOnPhone: Story = {
  ...WithMerchants,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * What a line shows can be clicked (#415): its merchant's name, its category, its account and its
 * subjects are links to the lines that share it, where the page gives links. A bank's name (a
 * line that names no merchant) is plain text. A press on a link never opens the line; a press on
 * the rest of the row does. No motion of its own: the underline comes at once.
 */
export const WithFilterLinks: Story = {
  args: {
    withAvatars: true,
    withCategory: true,
    withSubjects: true,
    rows: [
      {
        id: "bakery",
        day: "Nov 23",
        label: "Riverside Bakery",
        merchantId: "riverside-bakery",
        bankLabel: "SARL ABC BOULANGE",
        account: "Current account",
        accountId: "current",
        amount: { minor: -460, currency: "EUR" },
        category: "Groceries › Bakery",
        categoryId: "bakery",
        subjects: [{ id: "van", name: "Van" }],
        avatar: { name: "Riverside Bakery" },
      },
      {
        id: "market",
        day: "Nov 22",
        label: "Greenmarket",
        merchantId: "greenmarket",
        bankLabel: "CB GREENMARKET 2110 RIVERTON 21/11 CARTE 4971",
        account: "Current account",
        accountId: "current",
        amount: { minor: -5200, currency: "EUR" },
        category: "Groceries › Supermarket",
        categoryId: "supermarket",
        avatar: { name: "Greenmarket", src: MADE_UP_LOGO },
      },
      {
        id: "fee",
        day: "Nov 20",
        label: "Northbank",
        bankLabel: "FRAIS TENUE DE COMPTE",
        account: "Current account",
        accountId: "current",
        amount: { minor: -200, currency: "EUR" },
        avatar: { name: "Northbank" },
      },
    ],
    total: 3,
  },
  decorators: [
    (Story) => (
      <FilterLinks value={renderFilter}>
        <Story />
      </FilterLinks>
    ),
  ],
};

/** The same on a phone: the merchant's name is the only link a row keeps. */
export const WithFilterLinksOnPhone: Story = {
  ...WithFilterLinks,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * A line that names no one (#418: a bank fee, interest, a loan's instalment) reads by its bank, its
 * logo or initials before the name, the bank's label under it; an instalment says its loan. No
 * motion of its own: the avatar and the name come and go with their row.
 */
export const BankLines: Story = {
  args: {
    withAvatars: true,
    withCategory: true,
    rows: [
      {
        id: "instalment",
        day: "Apr 10",
        label: "Instalment of Mortgage",
        bankLabel: "ECH PRET 0001234567801",
        account: "Current account",
        amount: { minor: -61_240, currency: "EUR" },
        category: "Housing › Loan",
        avatar: { name: "Northbank", src: MADE_UP_LOGO },
      },
      {
        id: "fee",
        day: "Apr 3",
        label: "Northbank",
        bankLabel: "F COTISATION CARTE",
        account: "Current account",
        amount: { minor: -250, currency: "EUR" },
        category: "Other",
        avatar: { name: "Northbank", src: MADE_UP_LOGO },
      },
      {
        id: "interest",
        day: "Apr 1",
        label: "Eastbank",
        bankLabel: "INTERETS",
        account: "Savings",
        amount: { minor: 1240, currency: "EUR" },
        category: "Other",
        avatar: { name: "Eastbank" },
      },
    ],
    total: 3,
  },
};

/** The same on a phone: the bank's label is cut before the name; the avatar and amount stay. */
export const BankLinesOnPhone: Story = {
  ...BankLines,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Rows with their category, and a purchase's refund that may be one (#208). */
const MAYBE_REFUND_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-refund",
    day: "Oct 4",
    label: "CARD PIXELPLAY STORE",
    account: "Current account",
    amount: { minor: 3000, currency: "EUR" },
    category: "Other",
    maybeRefund: true,
  },
  {
    id: "line-purchase",
    day: "Oct 3",
    label: "CARD PIXELPLAY STORE",
    account: "Current account",
    amount: { minor: -9000, currency: "EUR" },
    category: "Leisure › Games",
  },
  ...ROWS.slice(0, 6).map((row) => ({ ...row, category: "Groceries › Supermarket" })),
];

/**
 * Maybe a refund (#208): a line coming back that may cancel a purchase, not answered yet. It is no
 * income: a "Maybe a refund" chip beside its label, and no category, which would read as one.
 */
export const MaybeRefund: Story = {
  args: { withCategory: true, rows: MAYBE_REFUND_ROWS, total: MAYBE_REFUND_ROWS.length },
};

export const MaybeRefundFrench: Story = {
  args: MaybeRefund.args,
  render: (args) => (
    <InFrench>
      <Frame>
        <OperationsList {...args} />
      </Frame>
    </InFrench>
  ),
};

/** The lines to review, two refunds of one purchase listed once (#207). */
const REFUNDS_TOGETHER_ROWS = MAYBE_REFUND_ROWS.map((row) => ({
  ...row,
  toReview: true,
  refundsWith: row.maybeRefund === true ? 1 : undefined,
}));

/**
 * Refunds of one purchase proposed together (#207), among the lines to review: the row listed for
 * them says the other goes with it, in place of the category, since accepting it links both.
 */
export const RefundsTogether: Story = {
  args: { withCategory: true, rows: REFUNDS_TOGETHER_ROWS, total: REFUNDS_TOGETHER_ROWS.length },
};

/** The same on a phone, with no category column: the mention goes under the label. */
export const RefundsTogetherPhone: Story = {
  ...RefundsTogether,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A meal card's purchase, and the rest its issuer charged to the bank card two days later. */
const TOP_UP_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-rest",
    day: "May 8",
    label: "CARTE 07/05 MEALPASS PARIS",
    account: "Current account",
    amount: { minor: -3830, currency: "EUR" },
    category: "Groceries › Supermarket",
    restOf: "Rest of Riverside Market, May 6",
  },
  {
    id: "line-purchase",
    day: "May 6",
    label: "RIVERSIDE MARKET",
    account: "Meal card",
    amount: { minor: -1900, currency: "EUR" },
    category: "Groceries › Supermarket",
  },
  ...ROWS.slice(0, 6).map((row) => ({ ...row, category: "Groceries › Supermarket" })),
];

/**
 * A meal card's top-up on the bank card (#417): beside the bank's label, which names the issuer,
 * the purchase it paid the rest of, in the muted colour.
 */
export const TopUpRest: Story = {
  args: { withCategory: true, rows: TOP_UP_ROWS, total: TOP_UP_ROWS.length },
};

/** The same on a phone: the label and the purchase give way alike, truncated. */
export const TopUpRestPhone: Story = {
  ...TopUpRest,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const PLANNED_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-salary",
    day: "Mar 31",
    label: "VIR EXAMPLE CORP",
    account: "Current account",
    amount: { minor: 220_340, currency: "EUR" },
    category: "Salary › Pay",
    planned: {
      payment: "Salary - Example Corp",
      day: "Mar 31",
      change: { gap: "+€53.40", expected: "€2,150.00" },
    },
  },
  {
    id: "line-greenmarket",
    day: "Mar 2",
    label: "CB GREENMARKET",
    account: "Current account",
    amount: { minor: -4210, currency: "EUR" },
    category: "Groceries",
  },
  {
    id: "line-mobileco",
    day: "Mar 1",
    label: "Mobileco",
    bankLabel: "PRLV MOBILECO",
    account: "Current account",
    amount: { minor: -999, currency: "EUR" },
    category: "Subscriptions › Phone",
    toReview: true,
    planned: { payment: "Phone - Mobileco", day: "Mar 1" },
  },
];

/**
 * Lines that paid a planned payment's occurrence (#454): a mark after the name and its chips, the
 * row as tall as any other; the line expected by no one carries none.
 */
export const WithPlannedMarks: Story = {
  args: { withCategory: true, rows: PLANNED_ROWS, total: PLANNED_ROWS.length },
};

/** The same on a phone: the badge is its icon, the name gives way, never the mark (#474). */
export const WithPlannedMarksOnPhone: Story = {
  ...WithPlannedMarks,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const NOTE_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-refund",
    day: "Jun 20",
    month: "June",
    label: "VIR WORKSCOUNCIL",
    account: "Current account",
    amount: { minor: 2998, currency: "EUR" },
    note: "refund of Skyforge + Tide Runner, invoice 2026-118, sent with both receipts",
  },
  {
    id: "line-games",
    day: "Jun 12",
    month: "June",
    label: "Steamshop",
    bankLabel: "CARTE 11/06 STEAMSHOP",
    account: "Current account",
    amount: { minor: -2998, currency: "EUR" },
    category: "Leisure › Games",
    note: "Skyforge + Tide Runner",
  },
  {
    id: "line-plain",
    day: "Jun 10",
    month: "June",
    label: "Greenmarket",
    bankLabel: "CB GREENMARKET 09/06",
    account: "Current account",
    amount: { minor: -4210, currency: "EUR" },
    category: "Groceries",
  },
];

/**
 * Lines with the user's note (#457): under the name when it is the bank's label, under the bank's
 * label when the name is the merchant's, which makes that row one line taller; a long note is cut.
 */
export const WithNotes: Story = {
  args: { withCategory: true, rows: NOTE_ROWS, total: NOTE_ROWS.length },
};

/** The same on a phone. */
export const WithNotesOnPhone: Story = {
  ...WithNotes,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** #576's invented monitor, bought from NordTech in instalments of 41.30, its count unknown. */
const PURCHASE_ROWS: ReadonlyArray<OperationRow> = ["May", "Apr", "Mar"].map((month, index) => ({
  id: `line-nordtech-${month}`,
  day: `${month} 15`,
  month: { May: "May", Apr: "April", Mar: "March" }[month] ?? month,
  label: "NordTech",
  bankLabel: `CARTE 14/0${5 - index} NORDTECH.COM`,
  account: "Current account",
  amount: { minor: -4130, currency: "EUR" },
  category: "Leisure",
  purchase: `Instalment ${3 - index} · NordTech`,
  note: "27-inch monitor",
}));

/**
 * The lines of a purchase paid in instalments (#576): each says which instalment it pays, before
 * the bank's label, and shows the purchase's note.
 */
export const WithPurchase: Story = {
  args: { withCategory: true, rows: PURCHASE_ROWS, total: PURCHASE_ROWS.length },
};

/** The same on a phone. */
export const WithPurchaseOnPhone: Story = {
  ...WithPurchase,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

const FUND = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";
const NORTHBROKER = { name: "Northbroker" };

const TRADE_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-custody",
    day: "Mar 31",
    label: "Fee",
    account: "PEA",
    amount: { minor: -200, currency: "EUR" },
    avatar: NORTHBROKER,
    trade: {},
  },
  {
    id: "line-dividend",
    day: "Mar 27",
    label: "Dividend",
    account: "PEA",
    amount: { minor: 840, currency: "EUR" },
    avatar: NORTHBROKER,
    trade: { security: FUND },
  },
  {
    id: "line-sale",
    day: "Mar 20",
    label: "Sale · 5 units",
    account: "PEA",
    amount: { minor: 3200, currency: "EUR" },
    avatar: NORTHBROKER,
    trade: { security: FUND },
  },
  {
    id: "line-purchase",
    day: "Mar 12",
    label: "Purchase · 20 units",
    account: "PEA",
    amount: { minor: -12_200, currency: "EUR" },
    avatar: NORTHBROKER,
    trade: { security: FUND },
  },
  {
    id: "line-deposit",
    day: "Mar 2",
    label: "VERSEMENT",
    account: "PEA",
    amount: { minor: 50_000, currency: "EUR" },
    category: "Other",
  },
];

/**
 * A purchase's, a sale's, a dividend's and a fee's cash lines (#455): each reads as the trade, the
 * security's name beneath, the broker's avatar before it, and "Investment" in place of a category;
 * the last row, no operation's cash, is an ordinary line.
 */
export const WithTrades: Story = {
  args: { withAvatars: true, withCategory: true, rows: TRADE_ROWS, total: TRADE_ROWS.length },
};

/** The same on a phone, where "Investment" goes under the name, before the security's (#474). */
export const WithTradesOnPhone: Story = {
  ...WithTrades,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A PEA's deposit paired with its transfer, and a withdrawal paired with none. */
const CASH_MOVE_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-withdrawal",
    day: "Mar 9",
    label: "Withdrawal",
    account: "PEA",
    amount: { minor: -5000, currency: "EUR" },
    avatar: NORTHBROKER,
    category: "Other",
    cashMove: { transfer: "No transfer paired yet", paired: false },
  },
  {
    id: "line-paired-deposit",
    day: "Mar 2",
    label: "Deposit",
    account: "PEA",
    amount: { minor: 30_000, currency: "EUR" },
    avatar: NORTHBROKER,
    cashMove: { transfer: "from Everyday account", paired: true },
  },
  {
    id: "line-transfer-out",
    day: "Mar 2",
    label: "VIR S/ PEA 0000000000",
    account: "Everyday account",
    amount: { minor: -30_000, currency: "EUR" },
    // The current account's side of that deposit's transfer (#557).
    cashMove: { transfer: "to PEA", paired: true },
  },
];

/**
 * A deposit's and a withdrawal's cash lines (#482): each reads as the operation, the broker's
 * avatar before it, its transfer's other account or that none is paired yet beneath; the paired one
 * says "Transfer" in place of a category, with the transfer icon. The current account's side of the
 * deposit's transfer (#557) reads the same, with its own label.
 */
export const WithCashMoves: Story = {
  args: {
    withAvatars: true,
    withCategory: true,
    rows: CASH_MOVE_ROWS,
    total: CASH_MOVE_ROWS.length,
  },
};

/** The same on a phone, where the words under the name say the transfer. */
export const WithCashMovesOnPhone: Story = {
  ...WithCashMoves,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Rows with a noted balance's movement on an investment account, beside an income and a spend. */
const VALUE_CHANGE_ROWS: ReadonlyArray<OperationRow> = [
  {
    id: "line-value",
    day: "Oct 30",
    label: "Balance movement",
    account: "Index plan",
    amount: { minor: 4120, currency: "EUR" },
    valueChange: true,
  },
  {
    id: "line-income",
    day: "Oct 28",
    label: "TRANSFER SALARY OCTOBER",
    account: "Current account",
    amount: { minor: 245_000, currency: "EUR" },
    category: "Income › Salary",
  },
  {
    id: "line-spend",
    day: "Oct 27",
    label: "CARD GREENMARKET",
    account: "Current account",
    amount: { minor: -4200, currency: "EUR" },
    category: "Groceries › Supermarket",
  },
  {
    id: "line-loss",
    day: "Sep 30",
    label: "Balance movement",
    account: "Index plan",
    amount: { minor: -1850, currency: "EUR" },
    valueChange: true,
  },
];

/**
 * A change in value (#411): a noted balance's movement on an investment account or a loan. A
 * "Change in value" chip beside its label, no category, and its amount in the muted colour with
 * its sign, neither the income's green nor the expense's text.
 */
export const ChangeInValue: Story = {
  args: { withCategory: true, rows: VALUE_CHANGE_ROWS, total: VALUE_CHANGE_ROWS.length },
};

export const ChangeInValueFrench: Story = {
  args: ChangeInValue.args,
  render: (args) => (
    <InFrench>
      <Frame>
        <OperationsList {...args} />
      </Frame>
    </InFrench>
  ),
};

/** A savings account's long label, as a bank writes it. */
const MONTHLY_SAVINGS = "SEPA TRANSFER MONTHLY SAVINGS FROM RIVERSIDE BANK CURRENT ACCOUNT";

/** Lines of one year, newest first, seen in March 2026 (#456): a separator at each month. */
const OVER_SEVERAL_MONTHS: ReadonlyArray<OperationRow> = [
  { day: "Mar 2", month: "March", label: "CB CORNER BAKERY", minor: -640 },
  { day: "Feb 27", month: "February", label: "CB HARBOR GROCER", minor: -4320 },
  { day: "Feb 3", month: "February", label: "PRLV NIMBUS STREAMING", minor: -1899 },
  { day: "Jan 30", month: "January", label: MONTHLY_SAVINGS, minor: 5000 },
].map((row, index) => ({
  id: `months-${String(index)}`,
  day: row.day,
  month: row.month,
  label: row.label,
  account: "Daily spending",
  amount: { minor: row.minor, currency: "EUR" },
}));

export const OverSeveralMonths: Story = {
  args: { rows: OVER_SEVERAL_MONTHS, total: OVER_SEVERAL_MONTHS.length },
};

/**
 * An old savings account's lines, newest first, seen in November 2026 (#456, #288): a separator at
 * each month, with its year in another than the current one, as the days of those years have.
 */
const OVER_SEVERAL_YEARS: ReadonlyArray<OperationRow> = [
  { day: "Nov 8", month: "November", label: MONTHLY_SAVINGS, minor: 5000 },
  { day: "Jan 23", month: "January", label: "SAVINGS DEPOSIT WINTER", minor: 5000 },
  {
    day: "Dec 31, 2025",
    month: "December 2025",
    label: "SAVINGS INTEREST YEAR END",
    minor: 1234,
  },
  { day: "Dec 3, 2025", month: "December 2025", label: MONTHLY_SAVINGS, minor: 5000 },
  {
    day: "May 31, 2025",
    month: "May 2025",
    label: "WITHDRAWAL TO CURRENT ACCOUNT",
    minor: -20_000,
  },
  { day: "Jan 25, 2024", month: "January 2024", label: MONTHLY_SAVINGS, minor: 5000 },
  {
    day: "Jan 24, 2016",
    month: "January 2016",
    label: "SAVINGS BOOK OPENING DEPOSIT",
    minor: 15_000,
  },
].map((row, index) => ({
  id: `years-${String(index)}`,
  day: row.day,
  month: row.month,
  label: row.label,
  account: "Old savings book",
  amount: { minor: row.minor, currency: "EUR" },
}));

/** Lines over several years: each other year's months say it. */
export const OverSeveralYears: Story = {
  args: { rows: OVER_SEVERAL_YEARS, total: OVER_SEVERAL_YEARS.length },
};

/** The same on the narrowest phone: the day column keeps its 96 px, the label gives way. */
export const OverSeveralYearsOnPhone: Story = {
  ...OverSeveralYears,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** The first line of December 2025 in `OVER_SEVERAL_YEARS`, whose next line is of it too. */
const FIRST_OF_DECEMBER = "years-2";

/** The second line of December 2025, which opens no month. */
const SECOND_OF_DECEMBER = "years-3";

/** Reviewing over several months: the line accepted leaves, as the page does. */
function AcceptingOverMonths() {
  const [accepted, setAccepted] = useState<string>();
  const rows = OVER_SEVERAL_YEARS.filter((row) => row.id !== accepted);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-3">
        <Button variant="secondary" size="sm" onClick={() => setAccepted(FIRST_OF_DECEMBER)}>
          Accept the first line of December
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setAccepted(SECOND_OF_DECEMBER)}>
          Accept the second line of December
        </Button>
      </div>
      <Frame>
        <OperationsList
          rows={rows}
          total={rows.length}
          onOpen={() => undefined}
          label="Operations"
          foldingId={accepted}
        />
      </Frame>
    </div>
  );
}

/**
 * Accepting the first line of a month when the next is of that month too (#456): the separator
 * stays still, the line folds under it and the next slides up into its place. The second line of a
 * month folds away, as any other.
 */
export const ReviewingOverMonths: Story = { render: () => <AcceptingOverMonths /> };

/** A line open: its row is marked and kept in the page wherever the list is scrolled. */
export const LineOpen: Story = { args: { openId: "line-3" } };

/** Toggling the lines to review: the rows that stay slide, the others fade out or in. */
export const ChangingRows: Story = { render: () => <Filtering /> };

/** The next page loads near the end, said by a line under the rows. */
export const LoadingMore: Story = { render: () => <Paging /> };

/** A new search as long as the last one asks for its next page too. */
export const SearchingAgain: Story = { render: () => <NewSearch /> };

/** The line under the rows while the next page loads. */
export const LoadingMoreLine: Story = {
  args: { rows: ROWS.slice(0, 6), total: 120, loadingMore: true },
};

export const Empty: Story = { args: { rows: [], total: 0 } };

export const EmptyWithText: Story = {
  args: { rows: [], total: 0, emptyText: "No line in October matches “bistro”." },
};

export const Loading: Story = {
  render: () => (
    <Frame>
      <OperationsListSkeleton rows={8} />
    </Frame>
  ),
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Frame>
        <OperationsList {...args} />
      </Frame>
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <Opening rows={ROWS} />,
};
