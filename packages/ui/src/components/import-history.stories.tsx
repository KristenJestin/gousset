import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import type { ReactNode } from "react";

import { ACCOUNTS } from "../stories/made-up";
import { Button } from "./button";
import { Block } from "./data-block";
import { IconButton } from "./icon-button";
import { ImportColumns, ImportDone, ImportFold, ImportWaiting } from "./import-history";
import type { ImportDoneRow, ImportWaitingRow } from "./import-history";
import { ImportPrompt } from "./import-prompt";
import { ImportReach } from "./import-reach";
import { JobProgress } from "./job-progress";
import { Menu, MenuItem } from "./menu";
import { Select } from "./select";
import { TextLink } from "./text-link";

const ACCOUNT_ITEMS = ACCOUNTS.map(({ id, name }) => ({ value: id, label: name }));

/** The question of a file that names no account, the page's one primary action. */
function ChooseAccount({ file }: { file: string }) {
  return (
    <ImportPrompt
      message="This file does not say which account it belongs to."
      control={
        <Select
          label={`Account of ${file}`}
          hideLabel
          size="sm"
          items={ACCOUNT_ITEMS}
          placeholder="Choose the account"
        />
      }
      actions={<Button size="sm">Import into this account</Button>}
    />
  );
}

const WAITING: ReadonlyArray<ImportWaitingRow> = [
  {
    id: "northbank",
    file: "northbank-export-2026-12-07.ofx",
    facts: "OFX · Dec 1 to Dec 7 · 9 lines",
    content: <ChooseAccount file="northbank-export-2026-12-07.ofx" />,
  },
  {
    id: "livret",
    file: "livret-a-releve-2026-12.csv",
    facts: "CSV · Livret A",
    content: (
      <ImportPrompt
        message="Gousset could not tell on its own how to read this file's columns."
        actions={
          <Button size="sm" variant="secondary">
            Confirm the columns
          </Button>
        }
      />
    ),
  },
  {
    id: "card",
    file: "riverside-card-2026-12-07.qif",
    facts: "QIF · Deferred card",
    content: (
      <JobProgress
        title="Importing riverside-card-2026-12-07.qif"
        steps={[
          { id: "read", label: "Reading the file" },
          { id: "deduplicate", label: "Setting aside what is already known" },
          { id: "save", label: "Saving the new lines" },
        ]}
        phase="running"
        step="read"
        done={4}
        total={7}
        attempt={1}
        attempts={1}
      />
    ),
  },
];

/** A row's menu: undoing its import. */
function RowMenu({ file }: { file: string }) {
  return (
    <Menu align="end" trigger={<IconButton icon="more" label={`Actions of ${file}`} size="sm" />}>
      <MenuItem icon="undo">Undo this import</MenuItem>
    </Menu>
  );
}

const done = (row: Omit<ImportDoneRow, "actions">): ImportDoneRow => ({
  ...row,
  actions: <RowMenu file={row.file} />,
});

const DECEMBER: ReadonlyArray<ImportDoneRow> = [
  done({
    id: "current",
    file: "riverside-current-2026-12-07.ofx",
    facts: "Current account · Dec 1 to Dec 7",
    added: "3 new",
    known: "41 already known",
    review: <TextLink href="#review">1 to review</TextLink>,
    day: "today",
  }),
  done({
    id: "mealcard",
    file: "mealcard-2026-12-07.csv",
    facts: "MealCard · Dec 1 to Dec 7",
    added: "2 new",
    known: "12 already known",
    day: "today",
  }),
  done({
    id: "card",
    file: "riverside-card-2026-12-06.qif",
    facts: "Deferred card · Nov 1 to Dec 6",
    added: "5 new",
    known: "38 already known",
    review: <TextLink href="#review">2 to review</TextLink>,
    day: "Dec 6",
    note: "This file's balance looks empty and was ignored: it says 0, while the account's lines make it something else that day.",
  }),
  done({
    id: "again",
    file: "riverside-current-2026-12-02.ofx",
    facts: "Current account · Nov 28 to Dec 2",
    added: null,
    known: null,
    undone: "Undone",
    day: "Dec 2",
  }),
];

const NOVEMBER: ReadonlyArray<ImportDoneRow> = [
  done({
    id: "november",
    file: "riverside-current-2026-11-30.ofx",
    facts: "Current account · Nov 1 to Nov 30",
    added: "52 new",
    known: "0 already known",
    day: "Nov 30",
  }),
];

/** The files imported: this month's rows, the earlier months folded, the oldest under "Earlier". */
function Imported() {
  return (
    <Block title="Imported" aside="41 files since Jan 2025">
      <div className="flex flex-col">
        <ImportDone label="December 2026" month="December 2026" rows={DECEMBER} />
        <ImportFold title="November 2026" summary="6 files · 58 new lines">
          <ImportDone label="November 2026" rows={NOVEMBER} />
        </ImportFold>
        <ImportFold title="October 2026" summary="5 files · 61 new lines">
          <ImportDone label="October 2026" rows={NOVEMBER} />
        </ImportFold>
        <ImportFold title="Earlier" summary="22 files, Jan 2025 to Aug 2026">
          <ImportFold title="August 2026" summary="4 files · 49 new lines">
            <ImportDone label="August 2026" rows={NOVEMBER} />
          </ImportFold>
        </ImportFold>
      </div>
    </Block>
  );
}

function Accounts() {
  return (
    <Block title="Your accounts" aside="imported to">
      <ImportReach
        label="Your accounts, imported to"
        rows={[
          { id: "livret", name: "Livret A", icon: "savings", reach: "Nov 30", behind: true },
          { id: "pea", name: "Northbank PEA", icon: "investments", reach: "Nov 30", behind: true },
          { id: "card", name: "Deferred card", icon: "card", reach: "Dec 6", behind: true },
          { id: "current", name: "Current account", icon: "bank", reach: "Dec 7" },
          { id: "mealcard", name: "MealCard", icon: "wallet", reach: "by hand", quiet: true },
          { id: "mortgage", name: "Mortgage", icon: "loan", reach: "its schedule", quiet: true },
        ]}
        foot="Old savings, closed Dec 5, asks for nothing."
      />
    </Block>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-6xl">{children}</div>;
}

/**
 * The import screen's files (#510): those waiting for an answer first, each with its question and
 * the answer beside it; then those imported, one line each, this month's as rows and each earlier
 * month folded to one line that opens in place; beside them (under them on a phone), how far each
 * account is imported, those behind first on the warning's fill.
 *
 * Motion: a file's question and a month's files unfold where they appear (250 ms, ease-out), the
 * fold's chevron turning with them; cut under reduced motion.
 *
 * Don't: open a summary under a finished file, or offer to continue to a review of nothing: a
 * finished file is one line, its link to review only when it has lines to review.
 */
const meta = {
  title: "Import/Import history",
  component: ImportColumns,
  args: { children: null, aside: null },
  render: () => (
    <Screen>
      <ImportColumns aside={<Accounts />}>
        <Block title="Waiting for you">
          <ImportWaiting label="Waiting for you" rows={WAITING} />
        </Block>
        <Imported />
      </ImportColumns>
    </Screen>
  ),
} satisfies Meta<typeof ImportColumns>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Morgan: three files waiting, December's files, the earlier months folded. */
export const Default: Story = {};

/** Nothing waits: the files imported come first. */
export const NothingWaiting: Story = {
  render: () => (
    <Screen>
      <ImportColumns aside={<Accounts />}>
        <Imported />
      </ImportColumns>
    </Screen>
  ),
};

const LONG_NAME = "northbank_current-account_statement_full-history_2016-01-01_to_2026-10-31.ofx";

/** A long name keeps its end (dates, extension) and gives way at its start. */
export const LongName: Story = {
  render: () => (
    <Screen>
      <ImportColumns aside={<Accounts />}>
        <Block title="Imported">
          <ImportDone
            label="December 2026"
            rows={[
              done({
                id: "history",
                file: LONG_NAME,
                facts: "Current account · Jan 1, 2016 to Oct 31",
                added: "4,790 new",
                known: "22 already known",
                day: "today",
              }),
            ]}
          />
        </Block>
      </ImportColumns>
    </Screen>
  ),
};

/** A press shows or hides the file's question, which unfolds under it. */
function OpeningAQuestion() {
  const [asked, setAsked] = useState(false);
  const file = "northbank-export-2026-12-07.ofx";

  return (
    <div className="flex w-full max-w-3xl flex-col items-start gap-4">
      <Block title="Waiting for you">
        <ImportWaiting
          label="Waiting for you"
          rows={[
            {
              id: "northbank",
              file,
              facts: "OFX · Dec 1 to Dec 7 · 9 lines",
              content: asked ? <ChooseAccount file={file} /> : undefined,
            },
          ]}
        />
      </Block>
      <Button variant="secondary" onClick={() => setAsked(!asked)}>
        {asked ? "Hide the question" : "Ask for the account"}
      </Button>
    </div>
  );
}

/** A waiting file's question appears at the press of the button: it unfolds. */
export const OpeningRow: Story = { render: () => <OpeningAQuestion /> };

/** A press finishes a file's import: its line arrives above the others. */
function FinishingAnImport() {
  const [finished, setFinished] = useState(false);

  return (
    <div className="flex w-full max-w-3xl flex-col items-start gap-4">
      <Block title="Imported">
        <ImportDone label="December 2026" rows={DECEMBER.slice(finished ? 0 : 1, 2)} />
      </Block>
      <Button variant="secondary" onClick={() => setFinished(true)}>
        Finish the import
      </Button>
    </div>
  );
}

/** A finished file arrives at the top of its month's rows: it unfolds. */
export const Arriving: Story = { render: () => <FinishingAnImport /> };
