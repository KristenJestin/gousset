import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

// #324's grey mockups, to choose a layout before the real components are written: the month's
// subscriptions and instalment plans in the review, each with what the user can say of it (no
// subscription, paid in instalments with its count, no plan, take the answer back), the count's
// dialog, and the merchant whose payments were said to be no subscription. A: every row answers
// from its "⋯" menu; B: a proposed plan asks its question in its row, the rest from the menu.
// Nothing here is a component of packages/ui. Every name and amount is made up, as on the
// screenshots' day, 24 Oct. 2026.

/** A row of the block, every text written out. */
type Row = {
  name: string;
  line: string;
  amount: string;
  /** A chip after the name: "Proposed", "Stopped", "Not a plan". */
  chip?: string;
  /** B: the question a proposed plan asks in its row. */
  question?: string;
};

const GYM: Row = { name: "Example Gym", line: "Monthly · next 5 Nov.", amount: "€29.90" };

const BAKERY: Row = {
  name: "Corner Bakery",
  line: "Monthly · next 18 Nov. · you said it is no instalment plan",
  amount: "€24.00",
  chip: "Not a plan",
};

const SHOP: Row = {
  name: "Example Shop",
  line: "3 of 4 paid · last one 5 Nov.",
  amount: "€49.72 a month",
  chip: "Proposed",
  question: "Paid in 4 instalments?",
};

const HOMEWARE: Row = {
  name: "Homeware Co",
  line: "2 of 3 paid · last one 15 Nov.",
  amount: "€120.00 a month",
};

const SUBSCRIPTIONS: ReadonlyArray<Row> = [
  GYM,
  { name: "Streamly", line: "Monthly · next 12 Nov.", amount: "€13.49" },
  BAKERY,
  { name: "Cloud Drive", line: "Yearly · next 3 Feb. 2027", amount: "€99.00" },
  {
    name: "Newsdaily",
    line: "Expected 8 Oct., did not come",
    amount: "€9.99",
    chip: "Stopped",
  },
];

const PLANS: ReadonlyArray<Row> = [
  SHOP,
  HOMEWARE,
  {
    name: "Example Sports",
    line: "Through Klarna · how many is not known",
    amount: "€35.00 a month",
    chip: "Proposed",
    question: "Paid in instalments: how many?",
  },
];

/** A mockup under a line saying which one it is. */
function Mockup({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-xs font-medium text-muted-foreground uppercase">{caption}</p>
      {children}
    </div>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full border px-2 text-xs text-muted-foreground">{children}</span>
  );
}

/** A grey button, drawn. */
function Drawn({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  return (
    <span
      className={
        strong
          ? "rounded-md bg-foreground px-3 py-1 text-xs font-medium text-background"
          : "rounded-md border px-3 py-1 text-xs font-medium"
      }
    >
      {children}
    </span>
  );
}

/** The row's "⋯" button, drawn. */
function More() {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md border text-muted-foreground">
      ⋯
    </span>
  );
}

/** One row: the merchant's initials, its name and line, its amount, and its menu. */
function RowView({ row, ask }: { row: Row; ask: boolean }) {
  const asking = ask && row.question !== undefined;

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
          {row.name.slice(0, 2).toUpperCase()}
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{row.name}</span>
            {row.chip === undefined ? null : <Chip>{row.chip}</Chip>}
          </span>
          <span className="truncate text-xs text-muted-foreground">{row.line}</span>
        </div>
        <span className="text-sm tabular-nums">{row.amount}</span>
        {asking ? null : <More />}
      </div>
      {asking ? (
        <div className="ml-11 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">{row.question}</span>
          <Drawn strong>Confirm…</Drawn>
          <Drawn>Not a plan</Drawn>
        </div>
      ) : null}
    </li>
  );
}

/** The new block: the subscriptions, then the plans apart. */
function Block({ ask }: { ask: boolean }) {
  return (
    <section className="flex flex-col rounded-lg border bg-card p-4">
      <h2 className="font-semibold">Subscriptions and instalments</h2>
      <h3 className="mt-3 text-xs font-medium text-muted-foreground uppercase">Subscriptions</h3>
      <ul className="flex flex-col divide-y">
        {SUBSCRIPTIONS.map((row) => (
          <RowView key={row.name} row={row} ask={ask} />
        ))}
      </ul>
      <h3 className="mt-3 text-xs font-medium text-muted-foreground uppercase">
        Paid in instalments
      </h3>
      <ul className="flex flex-col divide-y">
        {PLANS.map((row) => (
          <RowView key={row.name} row={row} ask={ask} />
        ))}
      </ul>
    </section>
  );
}

/** A block of the review drawn as a grey box, by its title. */
function Placeholder({ title, tall = false }: { title: string; tall?: boolean }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 className="font-semibold text-muted-foreground">{title}</h2>
      <div className={tall ? "h-64 rounded-md bg-muted" : "h-24 rounded-md bg-muted"} />
    </section>
  );
}

/** A block folded on a phone: its title on one line. */
function FoldedLine({ title }: { title: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg border bg-card p-4">
      <span className="font-semibold text-muted-foreground">{title}</span>
      <span className="text-muted-foreground">›</span>
    </div>
  );
}

/** The toast an answer shows, with its undo. */
function Toast({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-3 text-sm shadow-md">
      <span className="flex-1">{text}</span>
      <Drawn>Undo</Drawn>
    </div>
  );
}

/** The review on a desktop: the new block in the side column, under the calendar. */
function Review({ ask }: { ask: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Monthly review · October 2026</h1>
      <Placeholder title="Month bar" />
      <div className="grid grid-cols-3 gap-4">
        <div className="col-span-2 flex flex-col gap-4">
          <Placeholder title="Where the money goes" tall />
          <Placeholder title="Lines to review" />
        </div>
        <div className="flex flex-col gap-4">
          <Placeholder title="Movements" />
          <Placeholder title="Flags" />
          <Placeholder title="Calendar" tall />
          <Block ask={ask} />
        </div>
      </div>
      <div className="flex justify-end">
        <div className="w-96">
          <Toast text="Example Gym's payments are no subscription." />
        </div>
      </div>
    </div>
  );
}

/** The review on a phone: the other side blocks folded, the new one unfolded. */
function ReviewPhone({ ask }: { ask: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-lg font-semibold">October 2026</h1>
      <Placeholder title="Month bar" />
      <Placeholder title="Where the money goes" />
      <FoldedLine title="Movements" />
      <FoldedLine title="Flags" />
      <FoldedLine title="Calendar" />
      <Block ask={ask} />
      <Toast text="Example Shop: paid in 4 instalments." />
    </div>
  );
}

/** A menu, drawn open under its row. */
function OpenMenu({ row, items }: { row: Row; items: ReadonlyArray<string> }) {
  return (
    <div className="flex w-80 flex-col gap-1">
      <ul className="rounded-lg border bg-card px-4">
        <RowView row={row} ask={false} />
      </ul>
      <ul className="ml-auto flex w-64 flex-col rounded-lg border bg-card py-1 text-sm shadow-md">
        {items.map((item) => (
          <li key={item} className="px-3 py-2">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What each kind of row's menu holds. */
function Menus() {
  return (
    <div className="flex flex-wrap items-start gap-6">
      <Mockup caption="A subscription">
        <OpenMenu row={GYM} items={["Not a subscription", "Paid in instalments…"]} />
      </Mockup>
      <Mockup caption="A subscription the user said is no plan">
        <OpenMenu
          row={BAKERY}
          items={["Not a subscription", "Paid in instalments…", "Take my answer back"]}
        />
      </Mockup>
      <Mockup caption="A proposed plan (A only)">
        <OpenMenu row={SHOP} items={["Confirm, 4 instalments…", "Not an instalment plan"]} />
      </Mockup>
      <Mockup caption="A confirmed plan">
        <OpenMenu row={HOMEWARE} items={["Change the count…", "Take my answer back"]} />
      </Mockup>
    </div>
  );
}

/** The dialog "Paid in instalments…" and "Confirm…" open: the count, 2 to 36. */
function CountDialog() {
  return (
    <div className="flex min-h-96 items-center justify-center bg-muted p-4">
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-lg border bg-card p-5 shadow-md">
        <h2 className="font-semibold">Paid in instalments</h2>
        <p className="text-sm text-muted-foreground">
          Example Shop, €49.72 a month, first paid on 5 Jul. 2026. It is no subscription any more
          and ends after its last instalment.
        </p>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Instalments</span>
          <span className="flex items-center gap-2">
            <span className="w-24 rounded-md border px-3 py-1.5 tabular-nums">4</span>
            <span className="text-xs text-muted-foreground">2 to 36</span>
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <Drawn>Cancel</Drawn>
          <Drawn strong>Confirm</Drawn>
        </div>
      </div>
    </div>
  );
}

/** The merchant's page: its payments said to be no subscription, and the way back. */
function MerchantPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Example Gym</h1>
      <Placeholder title="Labels, category, logo" />
      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center">
        <div className="flex flex-1 flex-col gap-1">
          <h2 className="font-semibold">Subscriptions</h2>
          <p className="text-sm text-muted-foreground">
            You said its payments are no subscription: they are never proposed as one.
          </p>
        </div>
        <Drawn>Propose them again</Drawn>
      </section>
      <Placeholder title="Its expenses" tall />
    </div>
  );
}

/**
 * #324's mockups, in grey, to choose a layout:
 *
 * - A: a "Subscriptions and instalments" block in the review's side column, under the calendar:
 *   the subscriptions, then the plans apart; every row answers from its "⋯" menu. An answer shows a
 *   toast with its undo.
 * - B: the same block; a proposed plan asks its question in its row ("Confirm…", "Not a plan"), the
 *   others keep the menu.
 * - Menus: what each kind of row's menu holds; the count's dialog; the merchant's page once its
 *   payments were said to be no subscription.
 *
 * Motion: none, a mockup. Built, a row that leaves its group folds away as the operations' reviewed
 * row does (its height to 0, 200 ms, ease-out); one that comes into the other group fades in, 200
 * ms. Both are cut under reduced motion.
 */
const meta = {
  title: "Mockups/Subscription controls",
  component: Review,
  args: { ask: false },
} satisfies Meta<typeof Review>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A: the block in the review, every row with its menu. */
export const A: Story = {
  render: () => (
    <Mockup caption="A: every row answers from its menu">
      <Review ask={false} />
    </Mockup>
  ),
};

export const APhone: Story = {
  render: () => (
    <Mockup caption="A on a phone">
      <ReviewPhone ask={false} />
    </Mockup>
  ),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** B: a proposed plan asks in its row. */
export const B: Story = {
  render: () => (
    <Mockup caption="B: a proposed plan asks in its row">
      <Review ask />
    </Mockup>
  ),
};

export const BPhone: Story = {
  render: () => (
    <Mockup caption="B on a phone">
      <ReviewPhone ask />
    </Mockup>
  ),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** What each kind of row's menu holds. */
export const RowMenus: Story = { render: () => <Menus /> };

/** The count, 2 to 36, for "Paid in instalments…" and "Confirm…". */
export const Count: Story = {
  render: () => (
    <Mockup caption="The count's dialog">
      <CountDialog />
    </Mockup>
  ),
};

export const CountPhone: Story = {
  render: () => (
    <Mockup caption="The count's dialog on a phone">
      <CountDialog />
    </Mockup>
  ),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** The merchant's page, its payments said to be no subscription. */
export const Merchant: Story = {
  render: () => (
    <Mockup caption="The merchant's page">
      <MerchantPage />
    </Mockup>
  ),
};

export const MerchantPhone: Story = {
  render: () => (
    <Mockup caption="The merchant's page on a phone">
      <MerchantPage />
    </Mockup>
  ),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
