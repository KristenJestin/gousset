import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteTrigger,
} from "@ui-sdk/react/autocomplete";
import type { ListAnnouncement } from "@ui-sdk/react/autocomplete";
import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { bankChoices } from "../lib/bank-choices";
import { controlClasses, groupFocusRing, itemClasses, popupClasses } from "../lib/form-classes";
import type { UiMessages } from "../lib/messages";
import { tileClasses } from "../lib/tile";
import { cn } from "../lib/utils";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Icon } from "./icon";
import { FormField } from "./text-field";

/** One of the user's banks, as the field offers it: its look, its name, how many accounts it holds. */
export type BankFieldBank = AvatarFace & {
  /** How many accounts it holds: "3 accounts" beside its name. */
  accounts: number;
};

export type BankFieldProps = {
  /** The bank's name as typed or chosen; empty for none. */
  value: string;
  onValueChange: (value: string) => void;
  /** The user's banks, in the order offered (by name). */
  banks: ReadonlyArray<BankFieldBank>;
  /** Why the bank was refused, under the field. */
  error?: string;
  disabled?: boolean;
  /** The name the bank's name submits under. */
  name?: string;
};

/** What screen readers hear once typing pauses, in the page's language. */
function announce(messages: UiMessages["forms"], change: ListAnnouncement) {
  switch (change.type) {
    case "results":
      return change.count === 0 ? null : messages.results(change.count);
    case "removed":
      return null;
  }
}

/** The tile before "Create": a dashed square with a plus, where a bank's avatar stands. */
function CreateTile() {
  return (
    <span
      aria-hidden="true"
      className={cn(
        tileClasses("sm", "rounded"),
        "border border-dashed border-input text-muted-foreground",
      )}
    >
      <Icon name="add" size="sm" />
    </span>
  );
}

/**
 * An account's bank (#209), on ui-sdk's `Autocomplete`: the user's banks, each with its avatar, its
 * name and how many accounts it holds, offered as soon as the field is focused and narrowed as the
 * user types (case and accents ignored). A name none of them has exactly adds "Create "<name>"" at
 * the top, which keeps the name typed (its `label`; its accessible name is its words): the page
 * makes the bank with the account. A name that differs from one of theirs only by case or accents
 * offers that bank first, before the creation, so that a twin is not made by mistake. The value is the name, empty for none; once it is one of
 * their banks, that bank's avatar stands before it. Its label is "Bank", its help says it is
 * optional and where its logo is given.
 *
 * Motion: the list fades in with a slight scale from the field (150 ms, ease-out) and leaves the
 * same way; cut under reduced motion. The avatars do not move.
 */
export function BankField({ value, onValueChange, banks, error, disabled, name }: BankFieldProps) {
  const messages = useUiMessages();
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const choices = bankChoices(banks, value);
  const chosen = banks.find((bank) => bank.name === value.trim());

  return (
    <FormField
      label={messages.banks.field}
      description={messages.banks.fieldDescription}
      error={error}
      disabled={disabled}
      name={name}
    >
      <Autocomplete
        value={value}
        onValueChange={(next) => onValueChange(next)}
        // The list is narrowed here (`bankChoices`), the creation and the twins in their places.
        filter={false}
        // Without a bank yet, there is nothing to offer before a name is typed.
        openOnFocus={banks.length > 0}
        // The first line is highlighted while typing, so Enter chooses it.
        autoHighlight
        announcement={(change) => announce(messages.forms, change)}
        disabled={disabled}
      >
        <div
          ref={setAnchor}
          className={cn(controlClasses("md"), groupFocusRing, "pe-1 has-data-disabled:opacity-50")}
        >
          {chosen === undefined ? null : (
            <Avatar name={chosen.name} src={chosen.src} color={chosen.color} size="sm" />
          )}
          <AutocompleteInput
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground data-disabled:cursor-not-allowed"
          />
          <AutocompleteTrigger
            aria-label={messages.forms.showOptions}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-muted data-disabled:cursor-not-allowed"
          >
            <Icon name="selector" />
          </AutocompleteTrigger>
        </div>
        <AutocompleteContent
          anchor={anchor}
          sideOffset={4}
          className={cn(
            popupClasses,
            "max-h-(--available-height) w-(--anchor-width) overflow-y-auto",
          )}
        >
          <AutocompleteList>
            {choices.map((choice) =>
              choice.kind === "create" ? (
                <AutocompleteItem
                  key={`create:${choice.name}`}
                  value={choice.name}
                  label={choice.name}
                  className={itemClasses}
                >
                  <CreateTile />
                  <span className="flex-1 truncate">{messages.banks.create(choice.name)}</span>
                </AutocompleteItem>
              ) : (
                <AutocompleteItem
                  key={choice.bank.name}
                  value={choice.bank.name}
                  label={choice.bank.name}
                  className={itemClasses}
                >
                  <Avatar
                    name={choice.bank.name}
                    src={choice.bank.src}
                    color={choice.bank.color}
                    size="sm"
                  />
                  <span className="flex-1 truncate">{choice.bank.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {messages.accounts.count(choice.bank.accounts)}
                  </span>
                </AutocompleteItem>
              ),
            )}
          </AutocompleteList>
        </AutocompleteContent>
      </Autocomplete>
    </FormField>
  );
}
