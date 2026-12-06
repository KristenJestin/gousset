import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import type { AccountTrackingMode } from "./accounts-overview";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

function SettingsRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium text-foreground">{value}</dd>
    </div>
  );
}

/** Something an imported file recognises the account by, and what makes the account forget it. */
export type AccountIdentifier = {
  value: string;
  onForget: () => Promise<void> | void;
};

function IdentifierRow({
  label,
  value,
  forgetLabel,
  onForget,
}: {
  label: string;
  value: string;
  forgetLabel: string;
  onForget: AccountIdentifier["onForget"];
}) {
  const messages = useUiMessages().accounts;

  return (
    <div className="flex items-center justify-between gap-4 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center justify-end gap-2 font-medium text-foreground">
        <span className="min-w-0 text-right break-words tabular-nums">{value}</span>
        <Button variant="quiet" size="sm" aria-label={forgetLabel} onClick={onForget}>
          {messages.settingsForget}
        </Button>
      </dd>
    </div>
  );
}

export type AccountSettingsProps = {
  /** Already worded by the page ("Current account", "Life insurance"): the account's kind. */
  kind: string;
  tracking: AccountTrackingMode;
  /** An ISO 4217 code ("EUR"), shown as given. */
  currency: string;
  /** Already worded ("14 May 2018"); `null` or left out for unknown. */
  openedOn?: string | null;
  institution?: string;
  /** A card's deferred-debit account, as the user names it; left out for every other kind. */
  settlesInto?: string;
  /**
   * A benefit account's order of use for its credits, already worded ("Oldest first"); left out
   * for every other kind.
   */
  creditOrder?: string;
  /**
   * An account kept by its balance: the category its movements go to, already worded ("Eating out
   * › Meals", "None"); left out for an account kept by its lines.
   */
  balanceCategory?: string;
  /**
   * The IBAN imported files recognise the account by, compact (shown in groups of four); left out
   * while it has none.
   */
  iban?: AccountIdentifier;
  /** The account number they recognise it by (an OFX `ACCTID`); left out while it has none. */
  number?: AccountIdentifier;
  /** The "Edit" action, opening the account's form. */
  action?: ReactNode;
};

/**
 * An account's settings, read only (docs/wireframes, screen 7, block 4): its kind, how it is
 * tracked, its currency, when it was opened, its institution and, for a card, what it settles
 * into; for a benefit account, the order its credits are used in; for an account kept by its
 * balance, the category its movements go to; and what imported files recognise it by, each with a
 * "Forget" button. `action` holds the "Edit" button that opens the form.
 *
 * Motion: none of its own; a row forgotten leaves with the page's next reading.
 */
export function AccountSettings({
  kind,
  tracking,
  currency,
  openedOn,
  institution,
  settlesInto,
  creditOrder,
  balanceCategory,
  iban,
  number,
  action,
}: AccountSettingsProps) {
  const messages = useUiMessages().accounts;
  const notSet = messages.settingsNotSet;

  return (
    <div className="flex flex-col gap-3">
      {action === undefined ? null : <div className="flex justify-end">{action}</div>}
      <dl className="flex flex-col gap-2">
        <SettingsRow label={messages.settingsKind} value={kind} />
        <SettingsRow
          label={messages.settingsTracking}
          value={tracking === "lines" ? messages.trackingLines : messages.trackingBalance}
        />
        <SettingsRow label={messages.settingsCurrency} value={currency} />
        <SettingsRow label={messages.settingsOpenedOn} value={openedOn ?? notSet} />
        <SettingsRow label={messages.settingsInstitution} value={institution ?? notSet} />
        {settlesInto === undefined ? null : (
          <SettingsRow label={messages.settingsSettlesInto} value={settlesInto} />
        )}
        {creditOrder === undefined ? null : (
          <SettingsRow label={messages.settingsCreditOrder} value={creditOrder} />
        )}
        {balanceCategory === undefined ? null : (
          <SettingsRow label={messages.settingsBalanceCategory} value={balanceCategory} />
        )}
        {iban === undefined ? null : (
          <IdentifierRow
            label={messages.settingsIban}
            value={iban.value.replaceAll(/(.{4})(?=.)/g, "$1 ")}
            forgetLabel={messages.settingsForgetIban}
            onForget={iban.onForget}
          />
        )}
        {number === undefined ? null : (
          <IdentifierRow
            label={messages.settingsNumber}
            value={number.value}
            forgetLabel={messages.settingsForgetNumber}
            onForget={number.onForget}
          />
        )}
      </dl>
      {iban === undefined && number === undefined ? null : (
        <p className="text-xs text-soft-foreground">{messages.settingsRecognised}</p>
      )}
    </div>
  );
}

/** `AccountSettings` on its way: as many rows as the loaded block has. */
export function AccountSettingsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-5 items-center justify-between gap-4">
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-3.5 w-28" />
        </div>
      ))}
    </div>
  );
}
