import { useId, useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { automaticColorOf } from "../lib/automatic-color";
import type { PaletteColor } from "../lib/palette";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Button } from "./button";
import { ColorSwatches } from "./color-swatches";
import { Combobox } from "./combobox";
import { AlertDialog } from "./dialog";
import { FormMessage } from "./form-message";
import { Icon } from "./icon";
import { LogoField } from "./logo-field";
import { Sheet } from "./sheet";
import { TextField } from "./text-field";

// Settings, Banks (#209): the user's banks in a list, and a bank's sheet, the one merchants open
// (#204), to name it, give it its look, merge it into another bank or delete it.

/** One of the user's banks in the list: its look, its name, how many accounts it holds. */
export type BankSummary = AvatarFace & {
  id: string;
  /** How many accounts it holds, closed ones included: "3 accounts", "no account". */
  accounts: number;
};

/**
 * The user's banks, by name, named "Banks" for screen readers: each row is a button that opens the
 * bank's sheet, with its avatar (32 px), its name, how many accounts it holds and a chevron. The
 * page puts "New bank" beside its block's title.
 *
 * Motion: a row's background shows on hover in 150 ms, cut under reduced motion; the avatars do
 * not move.
 */
export function BankList({
  banks,
  onOpen,
}: {
  banks: ReadonlyArray<BankSummary>;
  /** Opens the bank's sheet. */
  onOpen: (bankId: string) => void;
}) {
  const messages = useUiMessages();

  return (
    <ul aria-label={messages.banks.list} data-slot="bank-list" className="flex flex-col divide-y">
      {banks.map((bank) => (
        <li key={bank.id} className="flex">
          <button
            type="button"
            onClick={() => onOpen(bank.id)}
            className="-mx-2 flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-2 py-3 text-start transition-colors duration-150 ease-out hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <Avatar name={bank.name} src={bank.src} color={bank.color} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
              {bank.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {messages.accounts.count(bank.accounts)}
            </span>
            <span className="flex shrink-0 text-muted-foreground">
              <Icon name="next" size="sm" />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The logo as the sheet holds it: the saved one kept, a file picked to upload, or removed. */
export type BankLogoChange =
  | { kind: "kept" }
  | { kind: "picked"; file: File; preview: string | undefined }
  | { kind: "removed" };

/** A bank as the sheet holds it, sent on save. */
export type BankDraft = {
  name: string;
  /** The colour picked; `null` for the name's automatic one. */
  color: PaletteColor | null;
  logo: BankLogoChange;
};

/** One of the bank's accounts, named in its sheet. */
export type BankSheetAccount = { id: string; name: string; closed?: boolean };

/** Another of the user's banks, one this bank may be merged into. */
export type BankMergeTarget = { id: string; name: string };

/** A refusal said under its field, or under the form. */
export type BankSheetErrors = { name?: string; logo?: string; form?: string };

export type BankSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The bank edited, by its name as saved, which titles the sheet; `null` for a new one. */
  editing: string | null;
  /** The draft it opens with, its logo `kept`. A new opening changes the sheet's `key`. */
  initial: BankDraft;
  /** The saved logo's address, shown while it is kept. */
  logoSrc?: string;
  /** Why a file picked cannot be its logo (its type, its size), said at once; `undefined`: fine. */
  checkLogo?: (file: File) => string | undefined;
  /** Its accounts, closed ones included. A bank with any is not deleted. */
  accounts?: ReadonlyArray<BankSheetAccount>;
  /** The user's other banks, it left out: what it may be merged into. */
  others?: ReadonlyArray<BankMergeTarget>;
  /**
   * Among `others`, the bank chosen at first to merge it into: one whose name differs from its only
   * by case or accents (`bankKey`), as an update leaves two spellings of one bank.
   */
  suggestedMerge?: string;
  /** Sends the draft; the page says a refusal with `errors`, and closes the sheet once accepted. */
  onSave: (draft: BankDraft) => Promise<void>;
  /** Merges it into the bank chosen, once confirmed; the page then closes the sheet. */
  onMerge?: (intoId: string) => Promise<void>;
  /** Deletes it, once confirmed; the page then closes the sheet. */
  onDelete?: () => Promise<void>;
  errors?: BankSheetErrors;
};

/** Where the logo shown comes from: the file picked, none once removed, or the saved one. */
function logoShown(logo: BankLogoChange, saved: string | undefined): string | undefined {
  switch (logo.kind) {
    case "picked": {
      return logo.preview;
    }

    case "removed": {
      return undefined;
    }

    case "kept": {
      return saved;
    }
  }
}

/**
 * A bank, new or saved, in the side sheet merchants open (#209): its name, its colour (the
 * palette's swatches, "Automatic" first), its logo (an upload, never fetched), then, for a saved
 * one, its accounts, "Merge into another bank" (a combobox of the user's other banks and a Merge
 * button, asked first in a confirmation that names both banks) and Delete, disabled while it holds
 * an account; a twin of its name (`suggestedMerge`) is chosen there at first. Its title is the
 * bank's name as saved, "New bank" for a new one. It opens on the name; while sent it stays open,
 * Save busy; a refusal is said under its field, any other above the buttons. A file the page
 * refuses (`checkLogo`) is said at once under the logo, and not kept.
 *
 * Motion: the sheet slides in from the right in 300 ms, ease-out, and out in 200 ms, ease-in; from
 * the bottom on a phone; its backdrop fades in 200 ms (`Sheet`). The confirmations fade and grow in
 * 200 ms (`AlertDialog`); a chosen swatch's ring comes in 150 ms. Cut under reduced motion: the
 * sheet is there, or not, and nothing slides.
 */
export function BankSheet({
  open,
  onOpenChange,
  editing,
  initial,
  logoSrc,
  checkLogo,
  accounts = [],
  others = [],
  suggestedMerge,
  onSave,
  onMerge,
  onDelete,
  errors = {},
}: BankSheetProps) {
  const messages = useUiMessages().banks;
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [logoRefusal, setLogoRefusal] = useState<string>();

  const change = (patch: Partial<BankDraft>) => {
    setDraft({ ...draft, ...patch });
  };

  const save = async () => {
    setSaving(true);

    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ?? messages.newBank}
      description={editing === null ? messages.newDescription : undefined}
      sending={saving}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      actions={
        <Button type="submit" loading={saving}>
          {editing === null ? messages.add : messages.save}
        </Button>
      }
    >
      <TextField
        label={messages.name}
        value={draft.name}
        onChange={(event) => change({ name: event.target.value })}
        error={errors.name}
        autoComplete="off"
        required
      />
      <ColorSwatches
        label={messages.color}
        value={draft.color}
        onChange={(color) => change({ color })}
        noneLabel={messages.colorAutomatic}
        noneColor={automaticColorOf(draft.name)}
        disabled={saving}
      />
      <LogoField
        label={messages.logo}
        name={draft.name}
        color={draft.color}
        src={logoShown(draft.logo, logoSrc)}
        description={messages.logoDescription}
        error={logoRefusal ?? errors.logo}
        disabled={saving}
        onFile={(file, preview) => {
          // Refused here before a byte is sent: the server would refuse it too.
          const refused = checkLogo?.(file);

          setLogoRefusal(refused);

          if (refused === undefined) {
            change({ logo: { kind: "picked", file, preview } });
          }
        }}
        onRemove={() => {
          setLogoRefusal(undefined);
          change({ logo: { kind: "removed" } });
        }}
      />
      {editing === null ? null : (
        <>
          <BankAccounts accounts={accounts} />
          {onMerge === undefined || others.length === 0 ? null : (
            <MergeBank
              bank={editing}
              others={others}
              suggested={suggestedMerge}
              disabled={saving}
              onMerge={onMerge}
            />
          )}
          {onDelete === undefined ? null : (
            <DeleteBank
              bank={editing}
              held={accounts.length > 0}
              disabled={saving}
              onDelete={onDelete}
            />
          )}
        </>
      )}
      <FormMessage message={errors.form} />
    </Sheet>
  );
}

/** The bank's accounts, by name, a closed one said so; or that it holds none. */
function BankAccounts({ accounts }: { accounts: ReadonlyArray<BankSheetAccount> }) {
  const messages = useUiMessages().banks;
  const labelId = useId();

  return (
    <div className="flex flex-col gap-1.5" data-slot="bank-accounts">
      <span id={labelId} className="text-sm font-medium text-foreground">
        {messages.accounts}
      </span>
      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{messages.accountsNone}</p>
      ) : (
        <ul aria-labelledby={labelId} className="flex flex-col gap-1 text-sm">
          {accounts.map((account) => (
            <li key={account.id} className="truncate">
              {account.closed === true ? messages.accountClosed(account.name) : account.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "Merge into another bank": the bank to keep, among the user's others, what the merge does once
 * one is chosen, and Merge, which asks first in a confirmation naming both banks.
 */
function MergeBank({
  bank,
  others,
  suggested,
  disabled,
  onMerge,
}: {
  /** The bank merged away, by its name as saved. */
  bank: string;
  others: ReadonlyArray<BankMergeTarget>;
  /** The one chosen at first, its twin. */
  suggested: string | undefined;
  disabled: boolean;
  onMerge: (intoId: string) => Promise<void>;
}) {
  const messages = useUiMessages().banks;
  const [intoId, setIntoId] = useState<string | null>(suggested ?? null);
  const into = others.find((other) => other.id === intoId);
  const what = into === undefined ? messages.mergeAbout : messages.mergeWhat(bank, into.name);

  return (
    <div className="flex flex-col items-start gap-3 border-t pt-4" data-slot="bank-merge">
      <div className="flex w-full flex-col">
        <Combobox
          label={messages.mergeInto}
          items={others.map((other) => ({ value: other.id, label: other.name }))}
          placeholder={messages.mergeSearch}
          value={intoId}
          onValueChange={setIntoId}
          description={what}
          disabled={disabled}
        />
      </div>
      <AlertDialog
        trigger={
          <Button variant="secondary" disabled={disabled || into === undefined}>
            {messages.merge}
          </Button>
        }
        title={messages.mergeTitle(bank, into?.name ?? "")}
        description={what}
        confirmLabel={messages.merge}
        destructive
        onConfirm={async () => {
          if (into !== undefined) {
            await onMerge(into.id);
          }
        }}
      />
    </div>
  );
}

/** Delete, asked first; disabled while the bank holds an account, with why under it. */
function DeleteBank({
  bank,
  held,
  disabled,
  onDelete,
}: {
  bank: string;
  /** It holds an account: it is merged, not deleted. */
  held: boolean;
  disabled: boolean;
  onDelete: () => Promise<void>;
}) {
  const messages = useUiMessages().banks;

  return (
    <div className="flex flex-col items-start gap-1.5 border-t pt-4" data-slot="bank-delete">
      <AlertDialog
        trigger={
          <Button variant="secondary" icon="delete" disabled={disabled || held}>
            {messages.delete}
          </Button>
        }
        title={messages.deleteTitle(bank)}
        description={messages.deleteWhat}
        confirmLabel={messages.delete}
        destructive
        onConfirm={onDelete}
      />
      {held ? <p className="text-xs text-muted-foreground">{messages.deleteHeld}</p> : null}
    </div>
  );
}
