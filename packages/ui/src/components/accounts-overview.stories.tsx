import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { MADE_UP_LOGO } from "../stories/made-up";
import {
  AccountGroup,
  AccountRow,
  AccountsGroupingChoice,
  AccountsOverviewSkeleton,
  AccountsTotals,
  BankGroup,
  ClosedAccounts,
  GroupedAccounts,
} from "./accounts-overview";
import type {
  AccountGroupId,
  AccountTrackingMode,
  AccountsGrouping,
  AccountsOverviewTotal,
} from "./accounts-overview";
import type { AvatarFace } from "./avatar";
import { Button } from "./button";

const eur = (minor: number) => ({ minor, currency: "EUR" });

// Every bank, account and amount here is invented.
const NORTHBANK = { name: "Northbank", src: MADE_UP_LOGO } satisfies AvatarFace;
const RIVERSIDE = { name: "Riverside Bank", color: "teal" } satisfies AvatarFace;
const HARBOR = { name: "Harbor Broker" } satisfies AvatarFace;
const MEALCARD = { name: "MealCard", color: "orange" } satisfies AvatarFace;

const USES = {
  available: "Available",
  restricted: "Restricted use",
  invested: "Savings and investments",
  owed: "Owed",
} satisfies { [Use in AccountGroupId]: string };

/** The groups by use, in the page's order. */
const USE_ORDER = ["available", "restricted", "invested", "owed"] as const;

type MadeUpAccount = {
  id: string;
  name: string;
  envelope?: string;
  bank?: AvatarFace;
  use: AccountGroupId;
  tracking: AccountTrackingMode;
  through: string | null;
  behind?: boolean;
  balance: { minor: number; currency: string };
};

const ACCOUNTS: ReadonlyArray<MadeUpAccount> = [
  {
    id: "current",
    name: "Current account",
    bank: NORTHBANK,
    use: "available",
    tracking: "lines",
    through: "31 Oct.",
    balance: eur(191_240),
  },
  {
    id: "card",
    name: "Card",
    bank: NORTHBANK,
    use: "available",
    tracking: "lines",
    through: "31 Oct.",
    balance: eur(-23_110),
  },
  {
    id: "joint",
    name: "Joint account",
    bank: RIVERSIDE,
    use: "available",
    tracking: "lines",
    through: "28 Oct.",
    balance: eur(79_870),
  },
  {
    id: "cash",
    name: "Cash",
    use: "available",
    tracking: "balance",
    through: null,
    balance: eur(0),
  },
  {
    id: "vouchers",
    name: "Meal vouchers",
    bank: MEALCARD,
    use: "restricted",
    tracking: "lines",
    through: "24 Oct.",
    behind: true,
    balance: eur(12_600),
  },
  {
    id: "livret",
    name: "Livret A",
    envelope: "Livret A",
    bank: NORTHBANK,
    use: "invested",
    tracking: "balance",
    through: "noted on 26 Oct.",
    balance: eur(940_000),
  },
  {
    id: "pea",
    name: "PEA",
    envelope: "PEA",
    bank: HARBOR,
    use: "invested",
    tracking: "balance",
    through: "noted on 26 Oct.",
    balance: eur(954_000),
  },
  {
    id: "loan",
    name: "Home loan",
    bank: RIVERSIDE,
    use: "owed",
    tracking: "balance",
    through: "noted on 1 Nov.",
    balance: eur(-4_230_000),
  },
];

const TOTALS: ReadonlyArray<AccountsOverviewTotal> = [
  { id: "available", label: "Available", amounts: [eur(248_000)] },
  { id: "restricted", label: "Restricted use", amounts: [eur(12_600)] },
  { id: "invested", label: "Savings and investments", amounts: [eur(1_894_000)] },
  { id: "owed", label: "Owed", amounts: [eur(-4_230_000)] },
];

/** One account's row, as the app passes it whatever the grouping: each group shows what it needs. */
function Row({ account, index }: { account: MadeUpAccount; index: number }) {
  return (
    <AccountRow
      href={`#${account.id}`}
      name={account.name}
      envelope={account.envelope}
      bank={account.bank}
      use={USES[account.use]}
      tracking={account.tracking}
      through={account.through}
      behind={account.behind}
      balance={account.balance}
      restricted={account.use === "restricted"}
      index={index}
    />
  );
}

/** The groups by use, in the page's order. */
function UseGroups() {
  return USE_ORDER.map((use, index) => {
    const accounts = ACCOUNTS.filter((account) => account.use === use);
    const total = accounts.reduce((sum, account) => sum + account.balance.minor, 0);

    return (
      <AccountGroup key={use} id={use} title={USES[use]} totals={[eur(total)]} index={index}>
        {accounts.map((account, row) => (
          <Row key={account.id} account={account} index={row} />
        ))}
      </AccountGroup>
    );
  });
}

/**
 * The groups by bank, by name, "No bank" last; a bank that holds money and lends it says each side,
 * a bank whose every account is of restricted use has its total hatched.
 */
function BankGroups() {
  return [HARBOR, MEALCARD, NORTHBANK, RIVERSIDE, null].map((bank, index) => {
    const accounts = ACCOUNTS.filter((account) => (account.bank ?? null) === bank);
    let held = 0;
    let owed = 0;

    for (const account of accounts) {
      if (account.use === "owed") {
        owed += account.balance.minor;
      } else {
        held += account.balance.minor;
      }
    }

    const mixed = held !== 0 && owed !== 0;

    return (
      <BankGroup
        key={bank?.name ?? "none"}
        bank={bank}
        count={accounts.length}
        totals={[eur(held + owed)]}
        split={mixed ? { held: [eur(held)], owed: [eur(owed)] } : undefined}
        restricted={accounts.every((account) => account.use === "restricted")}
        index={index}
      >
        {accounts.map((account, row) => (
          <Row key={account.id} account={account} index={row} />
        ))}
      </BankGroup>
    );
  });
}

/** The full page as the app would compose it, each row a link (here a plain anchor). */
function Overview({ initial = "use" }: { initial?: AccountsGrouping }) {
  const [grouping, setGrouping] = useState(initial);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AccountsGroupingChoice value={grouping} onChange={setGrouping} />
        <Button icon="add">Add an account</Button>
      </div>
      <AccountsTotals totals={TOTALS} />
      <GroupedAccounts grouping={grouping} byUse={<UseGroups />} byBank={<BankGroups />} />
      <ClosedAccounts count={1}>
        <AccountRow
          href="#old-savings"
          name="Old savings account"
          bank={NORTHBANK}
          tracking="lines"
          through="2 Jan. 2021"
          balance={eur(0)}
          closed
        />
      </ClosedAccounts>
    </div>
  );
}

/** A newly created account, added at the top of its group: it slides in from the side. */
function AddingAnAccount() {
  const [added, setAdded] = useState(false);

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <AccountGroup
        id="available"
        title="Available"
        totals={added ? [eur(241_240)] : [eur(191_240)]}
      >
        {added ? (
          <AccountRow
            href="#new"
            name="New current account"
            bank={RIVERSIDE}
            tracking="lines"
            through={null}
            balance={eur(50_000)}
            justCreated
          />
        ) : null}
        <AccountRow
          href="#current"
          name="Current account"
          bank={NORTHBANK}
          tracking="lines"
          through="31 Oct."
          balance={eur(191_240)}
        />
      </AccountGroup>
      <Button variant="secondary" onClick={() => setAdded(true)} disabled={added}>
        Add an account
      </Button>
    </div>
  );
}

/**
 * The accounts overview (docs/wireframes, screen 3): the four totals (never converted across
 * currencies), then the accounts grouped by use or by bank, as the user chooses ("By use", the
 * default, or "By bank", #209); closed accounts sit apart, collapsed. A row is a single link to
 * the account's page.
 *
 * By use: `available`, `invested` ("savings and investments", which also holds plain savings
 * accounts), `restricted` (hatched) and `owed` (a loan's total is negative); each row shows its
 * bank's avatar (its logo, else its initials on its colour) before its name, and its bank's name
 * in a column on a desktop; an account at no bank has neither. On a phone the column goes.
 *
 * By bank: one group per bank, by name, "No bank" last, each with its avatar, its name, its count
 * of accounts and its net total per currency; a bank that holds money and lends it (a loan) says
 * each side in small beside it, and a bank whose every account is of restricted use is hatched.
 * Its rows carry their use or envelope as a chip, and no avatar. A group's accessible name is its
 * bank's name.
 *
 * Loading: `AccountsOverviewSkeleton`, as many groups and rows as the page will show.
 *
 * Motion: groups and rows fade and slide up on first paint, staggered; a newly created account
 * slides in from the side instead. Changing the grouping cross-fades the groups in 150 ms, no row
 * moving. Cut under reduced motion.
 *
 * Don't: show a group with nothing in it, convert a currency into another in a total, or put a
 * bank's avatar on a row inside its own bank's group.
 */
const meta = {
  title: "Accounts/Overview",
  component: Overview,
} satisfies Meta<typeof Overview>;

export default meta;

type Story = StoryObj<typeof meta>;

/** By use: each row with its bank's logo or initials; the cash, at no bank, with neither. */
export const Default: Story = {};

/** By bank: Riverside Bank holds a loan, MealCard is hatched, the cash is under "No bank", last. */
export const ByBank: Story = { args: { initial: "bank" } };

export const AddingAccount: Story = { render: () => <AddingAnAccount /> };

export const Loading: Story = { render: () => <AccountsOverviewSkeleton /> };

/**
 * An investment account whose value is unknown (#491): one of its positions has no price, so its row
 * says "Value unknown" rather than its cash as if it were the whole, and a note under the totals
 * says they count it at its cash alone.
 */
function ValueUnknownOverview() {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <AccountsTotals
        totals={[{ id: "invested", label: "Savings and investments", amounts: [eur(1_830_214)] }]}
        notes={[
          {
            id: "pea",
            text: "Northbank PEA counts at its cash alone in the totals: 1 position has no price in EUR.",
          },
        ]}
      />
      <AccountGroup id="invested" title="Savings and investments" totals={[eur(1_830_214)]}>
        <AccountRow
          href="#livret"
          name="Livret A"
          envelope="Livret A"
          bank={RIVERSIDE}
          tracking="lines"
          through={null}
          balance={eur(1_825_000)}
        />
        <AccountRow
          href="#pea"
          name="Northbank PEA"
          envelope="PEA"
          bank={NORTHBANK}
          tracking="lines"
          through={null}
          balance={null}
          index={1}
        />
      </AccountGroup>
    </div>
  );
}

export const ValueUnknown: Story = { render: () => <ValueUnknownOverview /> };

/** A company PER (#530): its envelope's chip, then how long its money stays locked. */
function LockedPlanOverview() {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <AccountGroup id="invested" title="Savings and investments" totals={[eur(53_000)]}>
        <AccountRow
          href="#per"
          name="Company PER"
          envelope="PER"
          locked="Locked until Mar 1, 2050"
          bank={NORTHBANK}
          tracking="lines"
          through={null}
          balance={eur(53_000)}
        />
      </AccountGroup>
    </div>
  );
}

export const LockedPlan: Story = { render: () => <LockedPlanOverview /> };

/** On a French page (`<html lang="fr">`): amounts and words in French. */
export const French: Story = {
  render: () => (
    <InFrench>
      <Overview initial="bank" />
    </InFrench>
  ),
};

/** On a phone, by use: the avatars stay, the bank's column goes. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <Overview />,
};

/** On a phone, by bank: each bank's name and net total; its count and its two sides go. */
export const PhoneByBank: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  render: () => <Overview initial="bank" />,
};
