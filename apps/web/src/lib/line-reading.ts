import type { LineRow } from "@gousset/core";
import { m } from "@gousset/i18n/messages";

import { institutionAvatar } from "./institution-logo";
import { merchantAvatar } from "./merchant-logo";

// How a line reads, in the operations list and on an account's page alike (#413, #418, #509):
// its merchant's name with the bank's label under it, a line that names no one by its bank, the
// rest by its label.

/** What a row reads by, and the bank's label to put under it, when it has a name of its own. */
export type Reading = { readonly label: string; readonly bankLabel?: string };

/** A line's label; the movement a noted balance makes has none of its own: the app names it. */
export function lineLabel(line: LineRow): string {
  return line.fromBalance ? m.lineFromBalance() : line.label;
}

/**
 * What a line reads by (#413): its merchant's name, with the bank's label to put under it; a line
 * that names no one (an instalment, a fee, interest) by its bank, or "Instalment of <loan>" (#418),
 * the same way; any other line with no merchant (a transfer), or the movement a noted balance makes,
 * by its label alone.
 */
export function readingOf(line: LineRow): Reading {
  if (line.fromBalance) {
    return { label: lineLabel(line) };
  }

  if (line.merchant !== null) {
    return { label: line.merchant.name, bankLabel: line.label };
  }

  const name =
    line.bank === null
      ? undefined
      : line.bank.loan === null
        ? line.bank.institution?.name
        : m.operationsInstalmentOf({ loan: line.bank.loan });

  return name === undefined ? { label: lineLabel(line) } : { label: name, bankLabel: line.label };
}

/** The bank of a line that names no one (#418), by logo or initials, when its account has one. */
export function bankAvatarOf(line: LineRow) {
  const bank = line.bank?.institution;

  return bank === null || bank === undefined ? undefined : institutionAvatar(bank);
}

/** Who a line paid, by logo or initials: its merchant's, else its bank's (#418). */
export function avatarOf(line: LineRow) {
  return line.merchant === null ? bankAvatarOf(line) : merchantAvatar(line.merchant);
}
