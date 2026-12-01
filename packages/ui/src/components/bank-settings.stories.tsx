import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { bankKey } from "../lib/bank-choices";
import { InFrench } from "../stories/in-french";
import { MADE_UP_LOGO } from "../stories/made-up";
import { Block } from "./app-shell";
import { BankList, BankSheet } from "./bank-settings";
import type { BankSheetAccount, BankSheetErrors, BankSummary } from "./bank-settings";
import { Button } from "./button";

type MadeUpBank = BankSummary & { held: ReadonlyArray<BankSheetAccount> };

// Every bank and account here is invented. "NorthBank" is "Northbank" spelled another way, as an
// update leaves two spellings of one bank: the user merges them here.
const BANKS: ReadonlyArray<MadeUpBank> = [
  {
    id: "harbor",
    name: "Harbor Broker",
    accounts: 1,
    held: [{ id: "pea", name: "PEA" }],
  },
  {
    id: "mealcard",
    name: "MealCard",
    color: "orange",
    accounts: 1,
    held: [{ id: "vouchers", name: "Meal vouchers" }],
  },
  {
    id: "northbank",
    name: "Northbank",
    src: MADE_UP_LOGO,
    accounts: 3,
    held: [
      { id: "current", name: "Current account" },
      { id: "card", name: "Card" },
      { id: "livret", name: "Livret A" },
    ],
  },
  {
    id: "northbank-twin",
    name: "NorthBank",
    color: "violet",
    accounts: 1,
    held: [{ id: "old-savings", name: "Old savings", closed: true }],
  },
  {
    id: "riverside",
    name: "Riverside Bank",
    color: "teal",
    accounts: 2,
    held: [
      { id: "joint", name: "Joint account" },
      { id: "loan", name: "Home loan" },
    ],
  },
  { id: "southbank", name: "Southbank", accounts: 0, held: [] },
];

/** As the page refuses a file before sending it: over 256 KB. */
function checkLogo(file: File) {
  return file.size > 256 * 1024 ? "This logo is over 256 KB: choose a smaller file." : undefined;
}

/** Waits as a page's answer does. */
function answer() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 400);
  });
}

/** Another of the banks spelled as `bank` but for case or accents: what it is merged into. */
function twinOf(bank: MadeUpBank, others: ReadonlyArray<MadeUpBank>) {
  return others.find((each) => bankKey(each.name) === bankKey(bank.name));
}

type PageProps = {
  /** The bank whose sheet is open at first, by its id; `new` for "New bank"; none: the list. */
  openOn?: string;
  errors?: BankSheetErrors;
};

/** Settings, Banks as the app composes it: the list in its block, "New bank", a bank's sheet. */
function BanksPage({ openOn, errors }: PageProps) {
  const [open, setOpen] = useState(openOn !== undefined);
  const [opened, setOpened] = useState(0);
  const [bankId, setBankId] = useState(openOn === "new" ? undefined : openOn);
  const [done, setDone] = useState("Nothing done");
  const bank = BANKS.find((each) => each.id === bankId);
  const others = bank === undefined ? [] : BANKS.filter((each) => each.id !== bank.id);

  const twin = bank === undefined ? undefined : twinOf(bank, others);

  const show = (id: string | undefined) => {
    setBankId(id);
    setOpened(opened + 1);
    setOpen(true);
  };

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <Block
        title="Banks"
        description="Your banks, each with its logo or its initials, and the accounts it holds."
        actions={
          <Button icon="add" onClick={() => show(undefined)}>
            New bank
          </Button>
        }
      >
        <BankList banks={BANKS} onOpen={show} />
      </Block>
      <p data-testid="done" className="text-sm text-muted-foreground">
        {done}
      </p>
      <BankSheet
        key={opened}
        open={open}
        onOpenChange={setOpen}
        editing={bank?.name ?? null}
        initial={{ name: bank?.name ?? "", color: bank?.color ?? null, logo: { kind: "kept" } }}
        logoSrc={bank?.src}
        checkLogo={checkLogo}
        accounts={bank?.held}
        others={others}
        suggestedMerge={twin?.id}
        errors={errors}
        onSave={async (draft) => {
          await answer();
          setDone(`Saved: ${draft.name}, ${draft.color ?? "automatic"}, logo ${draft.logo.kind}`);
          setOpen(false);
        }}
        onMerge={async (intoId) => {
          await answer();
          setDone(`Merged ${bank?.name ?? ""} into ${intoId}`);
          setOpen(false);
        }}
        onDelete={async () => {
          await answer();
          setDone(`Deleted ${bank?.name ?? ""}`);
          setOpen(false);
        }}
      />
    </div>
  );
}

/**
 * Settings, Banks (#209): the user's banks, by name, each with its logo or initials and how many
 * accounts it holds ("no account" for none), and "New bank". A row opens the bank's sheet, the
 * one merchants open: its name, its colour ("Automatic" first), its logo (an upload, never
 * fetched), its accounts, "Merge into another bank" and Delete. Merge asks first, in a
 * confirmation that names both banks; a twin of its name (another spelling, as an update leaves
 * them) is chosen there at first. Delete stays disabled while the bank holds an account, and says
 * why. The sheet's title is the bank's name as saved.
 *
 * Motion: the sheet slides in from the right in 300 ms, ease-out, and out in 200 ms; from the
 * bottom on a phone; its backdrop fades in 200 ms. The confirmations fade and grow in 200 ms; a
 * chosen swatch's ring comes in 150 ms; a row's hover in 150 ms. Cut under reduced motion: nothing
 * slides.
 *
 * Don't: delete a bank that holds an account, merge without asking, or fetch a logo from the web.
 */
const meta = {
  title: "Settings/Banks",
  component: BanksPage,
} satisfies Meta<typeof BanksPage>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The list, by name: "NorthBank" beside "Northbank", Southbank with no account. */
export const Default: Story = {};

/** NorthBank's sheet: one closed account, Northbank chosen to merge it into, Delete disabled. */
export const Editing: Story = { args: { openOn: "northbank-twin" } };

/**
 * The confirmation of a merge, once Merge is pressed in NorthBank's sheet: it names both banks,
 * and its own Merge does it.
 */
export const Merging: Story = { args: { openOn: "northbank-twin" } };

/** A bank with no account: nothing to merge first, Delete enabled. */
export const WithoutAccounts: Story = { args: { openOn: "southbank" } };

/** "New bank": its name, colour and logo; no accounts, merge nor delete yet. */
export const New: Story = { args: { openOn: "new" } };

/** A name another bank of theirs has: said under the field, the sheet left open. */
export const Refused: Story = {
  args: {
    openOn: "southbank",
    errors: { name: "You already have a bank of this name: merge the two instead." },
  },
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: { openOn: "riverside" },
};

export const PhoneList: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const French: Story = {
  render: () => (
    <InFrench>
      <BanksPage openOn="northbank-twin" />
    </InFrench>
  ),
};
