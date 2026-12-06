/** What a list's month separators read of a row. */
type Monthed = { id: string; month?: string };

/** The month a row starts, when it is the first of its month. */
export function monthStartedBy(rows: ReadonlyArray<Monthed>, index: number): string | undefined {
  const month = rows[index]?.month;

  return month === rows[index - 1]?.month ? undefined : month;
}

/** A month's separator passing from a row that folds away to the next one (#456). */
export type MonthHandover = {
  /** The row that left, which keeps the separator in place while its line folds. */
  from: string;
  /** The row that takes it, drawn under it until the fold ends. */
  to: string;
  /** The fold ended: `to` draws the separator itself. */
  done: boolean;
};

/**
 * The handover as the rows go from `before` to `rows`. One starts when the row reviewed
 * (`foldingId`, `drawn` on screen) leaves, it opened its month and the next row of that month comes
 * to its place, nothing else changing above. The `current` one goes on while the list is read again.
 */
export function monthHandover(
  current: MonthHandover | undefined,
  before: ReadonlyArray<Monthed>,
  rows: ReadonlyArray<Monthed>,
  foldingId: string | undefined,
  drawn: boolean,
): MonthHandover | undefined {
  const pending = current?.done === false ? current : undefined;
  const index = before.findIndex((row) => row.id === foldingId);
  const left = before[index];

  if (left === undefined || rows.some((row) => row.id === left.id)) {
    const taker = rows.findIndex((row) => row.id === pending?.to);

    return monthStartedBy(rows, taker) === undefined ? undefined : pending;
  }

  const month = monthStartedBy(before, index);
  const next = before[index + 1];
  const place = rows.findIndex((row) => row.id === next?.id);

  if (
    month === undefined ||
    next?.month !== month ||
    place < 0 ||
    rows[place - 1]?.id !== before[index - 1]?.id
  ) {
    return undefined;
  }

  // Reviewed while it was itself taking a separator over: the row that holds it still does.
  if (pending?.to === left.id) {
    return { from: pending.from, to: next.id, done: false };
  }

  return drawn ? { from: left.id, to: next.id, done: false } : undefined;
}
