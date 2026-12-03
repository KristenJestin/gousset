import { useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";
import type { PlannedState } from "./planned-list";
import { StatusChip } from "./status-chip";

/** One occurrence of a planned payment, already worded by the page. */
export type PlannedOccurrenceRow = {
  /** Its own day, a stable key. */
  id: string;
  /** Its due day, worded ("1 Mar."). */
  day: string;
  state: PlannedState;
  /** What its state says besides ("nothing matched", "+€3.00"). */
  note?: string;
  /** The line that paid it ("PRLV MOBILECO 0226 · 2 Feb."); none when no line did. */
  line?: string;
  /** Its amount: the line's when one paid it, else the planned one. */
  amount: string;
  /**
   * What can be done with it (Skip, Link a line, Unlink, Take back), each named so that it reads
   * alone ("Skip 1 Apr.").
   */
  actions?: ReadonlyArray<PlannedOccurrenceAction>;
};

/** One action on an occurrence. */
export type PlannedOccurrenceAction = {
  label: string;
  /** Its accessible name, which says the occurrence. */
  name: string;
  onSelect: () => Promise<void> | void;
};

export type PlannedOccurrencesProps = {
  /** The list's accessible name. */
  label: string;
  /** The next ones to come, then those due, the latest first. */
  rows: ReadonlyArray<PlannedOccurrenceRow>;
  /** How many rows show before "Show N earlier". */
  shown?: number;
};

/**
 * A planned payment's occurrences on its page (#282; docs/wireframes, screen 15): the latest first,
 * the next to come on top, each with its state, the line that paid it, its amount and one action.
 * Past `shown`, the earlier ones wait behind "Show N earlier".
 *
 * Motion: none of its own; an action's button is busy while it is sent, and the earlier rows come
 * at once.
 */
export function PlannedOccurrences({ label, rows, shown = 12 }: PlannedOccurrencesProps) {
  const messages = useUiMessages().planned;
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, shown);
  const hidden = rows.length - visible.length;

  return (
    <div className="flex flex-col gap-3">
      <div
        aria-hidden
        className="flex gap-3 border-b pb-2 text-xs text-muted-foreground max-md:hidden"
      >
        <span className="w-24 shrink-0">{messages.columnOccurrence}</span>
        <span className="w-52 shrink-0">{messages.columnState}</span>
        <span className="min-w-0 flex-1">{messages.columnLine}</span>
        <span className="w-28 shrink-0 text-end">{messages.columnAmount}</span>
        <span className="w-48 shrink-0" />
      </div>
      <ul aria-label={label} className="flex flex-col divide-y" data-slot="planned-occurrences">
        {visible.map((row) => (
          <Row key={row.id} row={row} />
        ))}
      </ul>
      {hidden > 0 ? (
        <div>
          <Button variant="secondary" size="sm" onClick={() => setAll(true)}>
            {messages.showEarlier(hidden)}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Row({ row }: { row: PlannedOccurrenceRow }) {
  return (
    <li
      data-slot="planned-occurrence"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm md:flex-nowrap"
    >
      <span className="w-24 shrink-0 tabular-nums text-foreground">{row.day}</span>
      <span className="flex min-w-0 items-center gap-2 max-md:order-3 max-md:basis-full md:w-52 md:shrink-0">
        <StatusChip tone={row.state.tone}>{row.state.label}</StatusChip>
        {row.note === undefined ? null : (
          <span className="truncate text-xs text-muted-foreground">{row.note}</span>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground max-md:order-4 max-md:basis-full">
        {row.line ?? "—"}
      </span>
      <span className="shrink-0 text-end tabular-nums text-foreground max-md:order-2 max-md:ms-auto md:w-28">
        {row.amount}
      </span>
      <span className="flex shrink-0 flex-wrap justify-end gap-1 max-md:order-5 md:w-48">
        {(row.actions ?? []).map((action) => (
          <ActionButton key={action.label} action={action} />
        ))}
      </span>
    </li>
  );
}

/** One action's button, busy while what it does is sent. */
function ActionButton({ action }: { action: PlannedOccurrenceAction }) {
  const [busy, setBusy] = useState(false);

  const act = async () => {
    setBusy(true);

    try {
      await action.onSelect();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={action.name}
      loading={busy}
      onClick={() => void act()}
    >
      {action.label}
    </Button>
  );
}
