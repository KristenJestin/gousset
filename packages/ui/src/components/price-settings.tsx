import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { FormMessage } from "./form-message";
import { Icon } from "./icon";
import type { IconName } from "./icon";
import { Select } from "./select";
import type { ChoiceItem } from "./select";
import { Switch } from "./switch";

export type PriceSettingsProps = {
  /** Prices are fetched once a day. */
  enabled: boolean;
  /** The source chosen, by its value among `sources`. */
  source: string;
  /** The sources to choose from, named in the page's language ("Yahoo Finance"). */
  sources: ReadonlyArray<ChoiceItem>;
  /** When the job last worked, already worded ("24 Oct. 2026, 06:00"); left out for never. */
  succeededAt?: string;
  /** When the job last failed, already worded; left out for never. */
  failedAt?: string;
  /** The last run failed: a note says what it means. */
  failing?: boolean;
  /** Days a price stays fresh, which the note of fetching off says. */
  staleAfterDays: number;
  /** The administrator changes them; anyone else reads them. */
  canManage: boolean;
  /** The switch's value is being saved, shown at once: the switch says so until the save ends. */
  pending?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  onSourceChange?: (source: string) => void;
  /** A refusal of the last save, worded by the page. */
  error?: string;
};

/** A line of what the job says of itself: its label, then its time at the end. */
function JobLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/** A sentence that tells what a state means, set apart under the times. */
function StateNote({ icon, children }: { icon: IconName; children: string }) {
  return (
    <p className="flex items-start gap-2 rounded-md bg-muted p-3 text-xs">
      <span className="flex shrink-0 text-muted-foreground">
        <Icon name={icon} size="sm" />
      </span>
      {children}
    </p>
  );
}

/**
 * The installation's price settings (#251; docs/data-model.md, v0.6, `installation_settings`), for
 * every user at once: the switch "Fetch prices daily", which takes effect as soon as it changes,
 * the source (a select, and a line saying that only ISINs are sent to it), then when the job last
 * worked and last failed, and what fetching off or a failed run means. The administrator changes
 * them; anyone else reads them, the controls disabled and a line saying who changes them.
 *
 * Motion: the switch's thumb and colour move in 150 ms (`Switch`), and it shows the value being
 * saved; the select's list fades in (150 ms, `Select`). Cut under reduced motion.
 */
export function PriceSettings({
  enabled,
  source,
  sources,
  succeededAt,
  failedAt,
  failing = false,
  staleAfterDays,
  canManage,
  pending = false,
  onEnabledChange,
  onSourceChange,
  error,
}: PriceSettingsProps) {
  const messages = useUiMessages().prices;

  return (
    <div data-slot="price-settings" className="flex flex-col gap-5">
      <Switch
        label={messages.fetch}
        description={messages.fetchHelp}
        checked={enabled}
        pending={pending}
        disabled={!canManage}
        onCheckedChange={onEnabledChange}
      />
      <Select
        label={messages.source}
        description={messages.sourceHelp}
        items={sources}
        value={source}
        disabled={!canManage}
        onValueChange={(next) => {
          if (next !== null) {
            onSourceChange?.(next);
          }
        }}
      />
      <div className="flex flex-col gap-3 border-t pt-4 text-sm">
        <dl className="flex flex-col gap-2">
          <JobLine label={messages.lastWorked}>{succeededAt ?? messages.never}</JobLine>
          <JobLine label={messages.lastFailed}>{failedAt ?? messages.never}</JobLine>
        </dl>
        {enabled && failing ? <StateNote icon="warning">{messages.failedNote}</StateNote> : null}
        {enabled ? null : <StateNote icon="info">{messages.offNote(staleAfterDays)}</StateNote>}
      </div>
      {canManage ? null : <p className="text-xs text-muted-foreground">{messages.readOnly}</p>}
      <FormMessage message={error} />
    </div>
  );
}
