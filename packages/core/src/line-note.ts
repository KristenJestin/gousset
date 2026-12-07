// The user's own words on a line (#457, `statement_line.note`). No server code: the page reads the
// limit too.

/** The most characters a note holds. */
export const MAX_NOTE = 500;

/** Its characters as the database counts them: an emoji once. */
export const noteLength = (note: string) => Array.from(note).length;

/** What was typed as a note: trimmed, null for none. NUL goes: Postgres holds none in a text. */
export const noteOf = (typed: string): string | null =>
  typed.replaceAll("\u0000", "").trim() || null;
