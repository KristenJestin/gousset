import { Schema } from "effect";

import degiro from "../profiles/operations/degiro-transactions.json" with { type: "json" };
import fortuneo from "../profiles/operations/fortuneo-operations.json" with { type: "json" };
import deSigned from "../profiles/statements/de-signed.json" with { type: "json" };
import frDebitCredit from "../profiles/statements/fr-debit-credit.json" with { type: "json" };
import paypalActivity from "../profiles/statements/paypal-activity.json" with { type: "json" };
import ukPaidOutIn from "../profiles/statements/uk-paid-out-in.json" with { type: "json" };
import usSigned from "../profiles/statements/us-signed.json" with { type: "json" };
import { CsvDefinition, readsOperations } from "./operations-profile";

// The library of import profiles (#258, `profiles/` and its README, docs/data-model.md, "Import
// profiles"): profile files for exports Gousset does not read on its own, shipped inside the app
// and offered to nobody by default. No profile of it reads a file until the user takes it, which copies
// it into his own profiles; the screen and the MCP door list it, so that a user or his agent starts
// from the nearest one. Each file is the JSON a user exports from Gousset; what the app knows of it
// beside (its key, its name, its version, the header of its files) is here.
//
// The statements' profiles are the styles Gousset shipped until 0.6 under the same keys, which the
// imports they read keep (`import.shipped_profile`): a common style of bank export detection cannot
// settle alone (a statement whose days are all the 12th or before, columns named "Paid out" and
// "Paid in"), and PayPal's activity (#201), a table that is not one line per row (`layout`). The
// brokers' are the layouts #250 wrote from public documentation, then removed from the code.

/** A profile of the library, as the screen and the MCP door list it. */
export type LibraryProfile = {
  /**
   * Stable, and never given to another profile: a copy keeps it (`import_profile.library_key`), and
   * an import it read keeps it (`import.shipped_profile`), as the shipped profiles' keys were.
   */
  readonly key: string;
  readonly name: string;
  /**
   * Raised by one each time its file changes: a copy taken from an older version, never changed
   * since, is brought up to date; one the user changed is told a newer version exists.
   */
  readonly version: number;
  /** An account's statement, or a broker's operations: what its definition reads. */
  readonly reads: "statement" | "operations";
  /** Read on a real export (its description begins `Checked:`), or guessed (`Guessed:`). */
  readonly checked: boolean;
  /** What it reads and where its knowledge comes from: its definition's `description`. */
  readonly description: string;
  /**
   * The header row of its files, normalised (`normalizeHeader`), past the lines it skips, which a
   * copy keeps to recognise them; `null` for a profile finding its columns by their names, which
   * recognises its files without it.
   */
  readonly header: string | null;
  readonly profile: CsvDefinition;
};

const decode = Schema.decodeUnknownSync(CsvDefinition);

/** An entry, with what its definition says of itself. */
function described(
  entry: Pick<LibraryProfile, "key" | "name" | "version" | "header" | "profile">,
): LibraryProfile {
  const description = entry.profile.description ?? "";

  return {
    ...entry,
    reads: readsOperations(entry.profile) ? "operations" : "statement",
    checked: description.startsWith("Checked:"),
    description,
  };
}

/** The library, statements first, in the order the former shipped profiles were tried. */
export const LIBRARY: ReadonlyArray<LibraryProfile> = [
  described({
    key: "fr-debit-credit",
    name: "French style: debit and credit columns",
    version: 1,
    header: "date;date de valeur;libellé;débit;crédit",
    profile: decode(frDebitCredit),
  }),
  described({
    key: "de-signed",
    name: "German style: one signed amount, value date",
    version: 1,
    header: "buchungstag;wertstellung;verwendungszweck;betrag;währung",
    profile: decode(deSigned),
  }),
  described({
    key: "uk-paid-out-in",
    name: "British style: paid out and paid in columns",
    version: 1,
    header: "date;type;description;paid out;paid in;balance",
    profile: decode(ukPaidOutIn),
  }),
  described({
    key: "us-signed",
    name: "US style: one signed amount, month first",
    version: 1,
    header: "date;description;amount;running bal.",
    profile: decode(usSigned),
  }),
  described({
    key: "paypal-activity",
    name: "PayPal activity",
    version: 1,
    // The report's mandatory columns, in its order: what the copies of the profile shipped before
    // 0.6 keep. A file is recognised by its columns' names (`layout`), whichever others its user
    // selected and whatever their language.
    header:
      "date;time;timezone;name;type;status;currency;gross;fee;net;from email address;to email address;transaction id;reference txn id;receipt id",
    profile: decode(paypalActivity),
  }),
  described({
    key: "fortuneo-operations",
    name: "Fortuneo: history of operations",
    version: 2,
    header: null,
    profile: decode(fortuneo),
  }),
  described({
    key: "degiro-transactions",
    name: "Degiro: Transactions.csv",
    version: 1,
    header: null,
    profile: decode(degiro),
  }),
];

/** The library's profile under `key`, or `undefined` when it has none. */
export function libraryProfile(key: string): LibraryProfile | undefined {
  return LIBRARY.find((each) => each.key === key);
}
