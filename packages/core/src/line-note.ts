// The user's own words on a line (#457), on its expense or income (`entry.note`). No server code:
// the page reads the limit too.

/** The most characters a note the user writes holds. */
export const MAX_NOTE = 500;

/** Its characters as the database counts them: an emoji once. */
export const noteLength = (note: string) => Array.from(note).length;

/** What was typed as a note: trimmed, null for none. */
export const noteOf = (typed: string): string | null => typed.trim() || null;

/**
 * The note of an expense a noted line joins, whose own entry goes: both are the user's words, the
 * expense's first; the same words once.
 */
export function joinedNotes(kept: string | null, joining: string | null): string | null {
  if (kept === null || joining === null || kept === joining) {
    return kept ?? joining;
  }

  return `${kept} · ${joining}`;
}
