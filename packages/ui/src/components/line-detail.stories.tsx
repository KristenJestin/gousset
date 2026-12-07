import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { FilterLinks } from "../lib/filter-links";
import type { RenderFilterLink } from "../lib/filter-links";
import { MADE_UP_LOGO } from "../stories/made-up";
import { CategoryPicker } from "./category-picker";
import { FilterAnchor } from "./filter-link";
import { LineDetail, LineDetailSkeleton } from "./line-detail";
import { LineMerchant } from "./line-merchant";
import { LineTransfer } from "./line-transfer";
import { LineSubjects } from "./subject-chips";
import { TextLink } from "./text-link";

const eur = (minor: number) => ({ minor, currency: "EUR" });

/**
 * One line's detail (screen 2, block 3): its label and amount, its account, the day it was booked
 * and its value date, the bank's raw label (fixed-width) with its memo and counterparty, the
 * original amount of a line in another currency, its expiry, "To review: looks like …" on a held
 * line, and the import it came from, "Entered by hand" or where the app made it from (`origin`);
 * first, a counted line's category, through
 * the control the page gives (`category`, a `CategoryPicker`), and who it paid (`merchant`, a
 * `LineMerchant`), then what its expense is for (`subjects`, a `LineSubjects`, #37). Every value
 * comes worded from the page; the close button or Escape closes it.
 *
 * Loading: `LineDetailSkeleton`, its title, amount and rows at the same heights, in its sheet.
 *
 * On every screen it is the shared side `Sheet` over the page (#182): from the right edge from
 * Tailwind's `md` on, from the bottom on a phone. `OperationsLayout` holds it in its own sheet,
 * kept open from one line to the next.
 *
 * Motion: the sheet slides in from its edge in 300 ms and back out in 200 ms. A detail that came
 * with the page shows at once. Cut under reduced motion.
 *
 * Don't: open it as a column beside a list, or in a panel of the page's own; or edit the line's
 * own figures in it: the bank's are read only; only its category and merchant are chosen.
 */
const meta = {
  title: "Operations/LineDetail",
  component: LineDetail,
  args: {
    label: "CB GREENMARKET 2110 RIVERTON",
    amount: eur(-5200),
    account: "Current account",
    bookedOn: "21 October 2026",
    valueOn: "22 October 2026",
    rawLabel: "CB GREENMARKET 2110 RIVERTON CARTE 4971",
    memo: "Weekly shop",
    counterparty: "Greenmarket Riverton",
    importedFrom: {
      fileName: "current-account-2026-10.csv",
      importedOn: "24 October 2026",
      period: "1–23 October 2026",
    },
    onClose: () => undefined,
  },
} satisfies Meta<typeof LineDetail>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A line from an imported statement. */
export const Imported: Story = {};

/**
 * A line of a merchant (#413): the sheet is titled by its name, the bank's label under it, smaller
 * and muted, above the amount; the raw label's row is no longer below, the bank's memo and
 * counterparty still are.
 */
export const ReadByMerchantName: Story = {
  args: {
    label: "Riverside Bakery",
    bankLabel: "SARL ABC BOULANGE",
    amount: eur(-460),
    rawLabel: "SARL ABC BOULANGE",
    memo: undefined,
    counterparty: undefined,
    merchant: (
      <LineMerchant
        merchant="Riverside Bakery"
        intermediary={null}
        asks={false}
        merchants={["Riverside Bakery", "Greenmarket"]}
        onAssign={() => Promise.resolve(true)}
      />
    ),
  },
};

/** A counted line: its category first, chosen with a `CategoryPicker`. */
export const WithCategory: Story = {
  args: {
    category: (
      <CategoryPicker
        label="Category"
        placeholder="Search a category"
        size="sm"
        categories={[
          {
            id: "groceries",
            name: "Groceries",
            children: [{ id: "supermarket", name: "Supermarket" }],
          },
          { id: "other", name: "Other" },
        ]}
        value="supermarket"
        onValueChange={() => undefined}
      />
    ),
  },
};

const categories = [
  { id: "leisure", name: "Leisure", children: [{ id: "games", name: "Games" }] },
  { id: "other", name: "Other" },
];

/**
 * Paid through PayPal, its merchant not known yet: under its category, the merchant row asks who
 * was really paid (`LineMerchant`).
 */
export const WithMerchant: Story = {
  args: {
    label: "CB PAYPAL *PIXELPLAY 21/10",
    rawLabel: "CB PAYPAL *PIXELPLAY 21/10 CARTE 4971",
    amount: eur(-1499),
    memo: undefined,
    counterparty: undefined,
    category: (
      <CategoryPicker
        label="Category"
        placeholder="Search a category"
        size="sm"
        categories={categories}
        value="games"
        onValueChange={() => undefined}
      />
    ),
    merchant: (
      <LineMerchant
        merchant={null}
        intermediary="PayPal"
        asks
        merchants={["Greenmarket", "Pixelplay", "Streamly"]}
        onAssign={() => Promise.resolve(true)}
      />
    ),
  },
};

/** Its merchant assigned by hand: "Pixelplay, through PayPal", which can be changed. */
export const WithAssignedMerchant: Story = {
  args: {
    ...WithMerchant.args,
    merchant: (
      <LineMerchant
        merchant="Pixelplay"
        intermediary="PayPal"
        asks={false}
        merchants={["Greenmarket", "Pixelplay", "Streamly"]}
        onAssign={() => Promise.resolve(true)}
      />
    ),
  },
};

/**
 * A meal card's top-up on the bank card (#417): its label names the issuer, but who it paid is the
 * shop, and under it the purchase it paid the rest of.
 */
export const TopUpRest: Story = {
  args: {
    label: "CARTE 07/05 MEALPASS PARIS",
    rawLabel: "CARTE 07/05 MEALPASS PARIS",
    amount: eur(-3830),
    bookedOn: "8 May 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    merchant: (
      <LineMerchant
        merchant="Riverside Market"
        intermediary={null}
        asks={false}
        merchants={["Greenmarket", "Riverside Market"]}
        onAssign={() => Promise.resolve(true)}
      />
    ),
    restOf: "Rest of Riverside Market, May 6",
  },
};

/**
 * A line that names no one (#418): a loan's instalment reads "Instalment of Mortgage", the bank's
 * label under it, and a "Bank" row shows the loan's bank, its logo or initials: no merchant.
 */
export const BankLine: Story = {
  args: {
    label: "Instalment of Mortgage",
    bankLabel: "ECH PRET 0001234567801",
    rawLabel: "ECH PRET 0001234567801",
    amount: eur(-61_240),
    bookedOn: "10 April 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    bank: { name: "Northbank", src: MADE_UP_LOGO },
  },
};

/** The same, a bank with no logo: its initials on its colour. */
export const BankLineInitials: Story = {
  args: { ...BankLine.args, bank: { name: "Northbank", color: "teal" } },
};

/** An expense's subjects under its category: a chip each, each removable, and "+ Add" (#37). */
export const WithSubjects: Story = {
  args: {
    label: "CB FUELSTOP 1410 RIVERTON",
    rawLabel: "CB FUELSTOP 1410 RIVERTON CARTE 4971",
    amount: eur(-6200),
    memo: undefined,
    counterparty: undefined,
    category: (
      <CategoryPicker
        label="Category"
        placeholder="Search a category"
        size="sm"
        categories={[{ id: "transport", name: "Transport" }]}
        value="transport"
        onValueChange={() => undefined}
      />
    ),
    subjects: (
      <LineSubjects
        chosen={[
          { id: "van", name: "Van" },
          { id: "alps", name: "Alps 2026" },
        ]}
        choices={[
          { id: "house", name: "House" },
          { id: "shed", name: "House > Garden shed" },
          { id: "van", name: "Van" },
          { id: "alps", name: "Alps 2026" },
        ]}
        onAdd={() => undefined}
        onRemove={() => undefined}
      />
    ),
  },
};

/** What a page gives: a link to the same list with the filter added; here, dead ones. */
const renderFilter: RenderFilterLink = (_target, children, title) => (
  <FilterAnchor href="#lines" title={title}>
    {children}
  </FilterAnchor>
);

/**
 * What the line shows can be clicked (#415), where the page gives links: its merchant, its account,
 * its subjects and, under the category picker, "All lines of <category>", each a link to the lines
 * that share it. No motion of its own.
 */
export const WithFilterLinks: Story = {
  args: {
    label: "Riverside Bakery",
    bankLabel: "SARL ABC BOULANGE",
    rawLabel: "SARL ABC BOULANGE CARTE 4971",
    amount: eur(-460),
    memo: undefined,
    counterparty: undefined,
    accountId: "current",
    categoryFilter: { id: "bakery", name: "Groceries › Bakery" },
    category: (
      <CategoryPicker
        label="Category"
        placeholder="Search a category"
        size="sm"
        categories={[
          { id: "groceries", name: "Groceries", children: [{ id: "bakery", name: "Bakery" }] },
          { id: "other", name: "Other" },
        ]}
        value="bakery"
        onValueChange={() => undefined}
      />
    ),
    merchant: (
      <LineMerchant
        merchant="Riverside Bakery"
        merchantId="riverside-bakery"
        intermediary={null}
        asks={false}
        merchants={["Greenmarket", "Riverside Bakery"]}
        onAssign={() => Promise.resolve(true)}
      />
    ),
    subjects: (
      <LineSubjects
        chosen={[{ id: "van", name: "Van" }]}
        choices={[
          { id: "house", name: "House" },
          { id: "van", name: "Van" },
        ]}
        onAdd={() => undefined}
        onRemove={() => undefined}
      />
    ),
  },
  decorators: [
    (Story) => (
      <FilterLinks value={renderFilter}>
        <Story />
      </FilterLinks>
    ),
  ],
};

/** A line held for review: the line it looks like comes first. */
export const ToReview: Story = {
  args: { looksLike: "21 Oct., MEALCARD GREENMARKET RIVERTON, −€28.00" },
};

/** Paid in another currency: the amount as the account counts it, and the original one. */
export const OtherCurrency: Story = {
  args: {
    label: "CB HARBOUR BOOKS LONDON",
    rawLabel: "CB HARBOUR BOOKS LONDON GBP 18,40",
    amount: eur(-2134),
    originalAmount: { minor: -1840, currency: "GBP" },
    memo: undefined,
    counterparty: undefined,
  },
};

/** A meal card's credit, which expires. */
export const Expiring: Story = {
  args: {
    label: "MEALCARD CREDIT OCTOBER",
    rawLabel: "MEALCARD CREDIT OCTOBER",
    account: "MealCard",
    amount: eur(18_000),
    expiresOn: "31 December 2027",
    memo: undefined,
    counterparty: undefined,
  },
};

/** A side of a transfer: its other side, one click away (`LineTransfer`). */
export const Transfer: Story = {
  args: {
    label: "SEPA TRF TO LIVRET A",
    rawLabel: "SEPA TRF TO LIVRET A REF 2026-10",
    amount: eur(-25_000),
    memo: undefined,
    counterparty: undefined,
    transfer: (
      <LineTransfer
        direction="out"
        other={{
          id: "line-1",
          day: "Oct 10",
          label: "SEPA TRF TO LIVRET A",
          account: "Livret A",
          amount: eur(25_000),
        }}
        setAside
        onOpenOther={() => undefined}
        onUnpair={() => Promise.resolve()}
      />
    ),
  },
};

/** Entered by hand: no import, no value date. */
export const ByHand: Story = {
  args: { importedFrom: undefined, valueOn: undefined, memo: undefined, counterparty: undefined },
};

/**
 * The movement a noted balance makes on an account kept by its balance: named by the page, with no
 * raw label, and made from the balance rather than entered by hand.
 */
export const BalanceMovement: Story = {
  args: {
    label: "Balance movement",
    rawLabel: "",
    account: "PerksHub",
    amount: eur(-9000),
    bookedOn: "31 October 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    importedFrom: undefined,
    origin: "Made from a noted balance",
  },
};

/**
 * A change in value (#411): the movement of a balance noted on an investment account. No category
 * to choose: the line says what it is, and its amount, with its sign, takes the muted colour.
 */
export const ChangeInValue: Story = {
  args: {
    label: "Balance movement",
    rawLabel: "",
    account: "Index plan",
    amount: eur(4120),
    bookedOn: "30 October 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    importedFrom: undefined,
    origin: "Made from a noted balance",
    valueChange: true,
  },
};

/**
 * A purchase's cash line (#455): titled by the trade, the security's name under it, "Investment" in
 * the place of a category with the way to the position, and the broker.
 */
export const Trade: Story = {
  args: {
    label: "Purchase · 20 units",
    rawLabel: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC",
    account: "PEA",
    amount: eur(-12_200),
    bookedOn: "12 March 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    importedFrom: undefined,
    trade: {
      security: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC",
      broker: { name: "Northbroker" },
      position: <TextLink href="#position">See the position</TextLink>,
    },
  },
};

/**
 * A deposit's cash line entered by hand (#482): titled by the operation, its transfer's other
 * account under it, and the broker.
 */
export const Deposit: Story = {
  args: {
    label: "Deposit",
    rawLabel: "",
    account: "PEA",
    amount: eur(30_000),
    bookedOn: "2 March 2026",
    valueOn: undefined,
    memo: undefined,
    counterparty: undefined,
    importedFrom: undefined,
    cashMove: { transfer: "from Everyday account", broker: { name: "Northbroker" } },
  },
};

export const Loading: Story = {
  render: () => <LineDetailSkeleton onClose={() => undefined} />,
};

export const French: Story = {
  args: { looksLike: "21 oct., MEALCARD GREENMARKET RIVERTON, −28,00 €" },
  render: (args) => (
    <InFrench>
      <LineDetail {...args} />
    </InFrench>
  ),
};

/** On a phone it is a sheet rising from the bottom edge, its label and amount at its top. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
