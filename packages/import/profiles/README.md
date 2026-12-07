# The library of import profiles

Profile files for exports Gousset does not read on its own, to take or leave (#250, #258): Gousset
ships no profile that reads a file by default, for statements as for brokers. A user maps a file
once and saves his own profile, on the import screen or through an agent over MCP; or he starts
from a profile of this library, which ships inside the app and is offered to nobody by default.

- **On the import screen**, a CSV file no profile of the user's reads waits for its columns, and
  the screen offers "Start from the library" next to mapping by hand: the library's profiles that
  read the file first, each saying whether it was checked or guessed. Chosen, it fills the columns
  and settings; saved ("Save as a profile", its name proposed), it becomes one of the user's
  profiles, a copy linked to the library. "Read the file this way" reads the file with it without
  keeping it.
- **Through the MCP door**, the `imports` tool lists the library (`library`), shows one with its
  file (`library` with `profile`, its key or name), and copies one into the user's profiles
  (`take_profile`); an agent can also test-read a library file on a waiting import
  (`test_profile` with the file's text as `profile_json`), adapt it, and keep it with
  `save_profile`, its key in `profile` keeping the link to the library:
  `{"action":"save_profile","import":"<the id>","name":"Fortuneo","profile_json":"<the file's text>","profile":"fortuneo-operations"}`.
- **A file of this folder imported by hand** through the profile import ("Import a profile file")
  is a profile of the user's like any shared file, linked to nothing.

From then on, the user's next export is read with it on its own: a statement's profile of places
recognises the header of the files it was taken for (the library's header for its style, or the
file's own when saved from a preview); the profiles that find their columns by their names (PayPal,
the brokers') recognise any file whose header names those they need. Only a file going into an
investment account is tried with a broker's profile, so that a bank statement whose header happens
to name the same columns is still read as a statement.

**A copy keeps the library's key and version** (`docs/data-model.md`, "Import profiles"). When a
profile's file changes here (a broker changed its export, a guessed column is confirmed), its
`version` rises in `src/library.ts`: a copy the user never changed takes the new version at his next
import or visit of the import screen, which says so once; a copy he changed is never overwritten,
and Gousset says a newer version exists until he takes it or keeps his own. Imports already made
keep what they read. **Raise the version with every change of a file**, and never give a key to
another profile: the copies and the imports keep the keys.

Each file is **exactly the JSON a user exports from Gousset** ("Export the profile" on the import
screen): a profile's definition (`CsvDefinition`, `src/operations-profile.ts` and
`src/csv-profile.ts`, README "CSV and import profiles" and "Brokers' operations"), written as the
export writes it, two spaces, every column of the version, a final line break, so that it can be
read as it is by the profile import, and `vp fmt` leaves it alone (`vite.config.ts`); the test of
the library (`src/library.test.ts`) checks it. Its `description` says, first, whether it is
**checked** on a real export or **guessed** (`Checked:` or `Guessed:`), and where its knowledge
comes from. What the app knows of it beside (its key, its name, its version, the header of its
files) is in `src/library.ts`.

The folders are by what a profile reads: `statements/` an account's statement, `operations/` a
broker's operations (`reads: "operations"`); a file is named by its key.

Each profile, its file, what it reads, and whether it was checked on a real export or guessed:

- `fr-debit-credit` (`statements/fr-debit-credit.json`): a French style, debit and credit
  columns. Guessed: a common style of export, shipped until 0.6, never checked on a real one.
- `de-signed` (`statements/de-signed.json`): a German style, one signed amount and a value date.
  Guessed, the same.
- `uk-paid-out-in` (`statements/uk-paid-out-in.json`): a British style, paid out and paid in
  columns. Guessed, the same.
- `us-signed` (`statements/us-signed.json`): a US style, one signed amount, month first. Guessed,
  the same.
- `paypal-activity` (`statements/paypal-activity.json`): PayPal's Activity Download report.
  Guessed: from PayPal's public description of the report, shipped until 0.6.
- `fortuneo-operations` (`operations/fortuneo-operations.json`): Fortuneo's history of operations
  of a PEA ("Historique des opérations bourse"). Checked on a real export of 2026-12 (#453), its
  version 2; the words of `Opération` other than `Achat Comptant` are still guessed.
- `degiro-transactions` (`operations/degiro-transactions.json`): Degiro's `Transactions.csv` in
  English. Guessed: Degiro's public help pages, remembered, never re-checked.

**The statements' styles** are the profiles Gousset shipped until 0.6, under the same keys: the
styles detection cannot settle by itself (a statement whose days are all the 12th or before reads
both day first and month first; columns named "Paid out" and "Paid in" say no direction detection
knows). A user who read a file with one of them before 0.6 was given a copy of it by the update.
The French style: `;`, Windows-1252, three lines above the table, `DD/MM/YYYY`, `,`, a value date,
debit and credit. The German: `;`, Windows-1252, `DD.MM.YYYY`, `,`, a value date, one signed
amount, a currency. The British: `,`, UTF-8, `DD/MM/YYYY`, `.`, paid out and paid in, a balance
left aside. The US: `,`, UTF-8, `MM/DD/YYYY`, `.`, one signed amount, a running balance left aside.

**PayPal's activity**: its columns found by their names (`layout`, README "PayPal's activity"),
whichever others its user selected and in English or French; only the rows that moved the balance
in the account's currency count.

**Fortuneo**, checked on a real export of a PEA's history (2026-12, a zip holding one CSV): `;`,
ISO-8859-1 (read as Windows-1252, which writes its characters the same), CRLF, every row ended by a
`;` (an empty last column), `DD/MM/YYYY`, a **decimal point**, a header row: `libellé;Opération;
Place;Date;Qté;Prix d'éxé;Montant brut;Courtage/Prélèvement;Montant net;Devise;`. Its columns are
found by their names (`Date`, `Opération`, `Libellé`, `Qté`, `Prix d'éxé`, `Courtage/Prélèvement`,
`Montant net`, `Devise`, and other names it may give them; `Place` and `Montant brut` are left
aside). **It names no ISIN**: a security is named in `libellé` alone, and the import asks the user,
once per name, which ISIN it is, keeping the answer for the next exports (`docs/data-model.md`,
v0.6, `security_name`); a `Code ISIN` column, guessed, is read when a file has one. It holds trades
only: the PEA's cash deposits are in its cash export (`Date opération;Date valeur;libellé;Débit;
Crédit;`, a decimal comma), which no profile reads yet. The words of its `Opération` column,
fourteen, each mapped to a kind: `Achat Comptant` checked, the others guessed; no reference, so an
operation is keyed by its content. Version 2 changed, for a copy never changed: the decimal point
(version 1 read a comma), `Courtage/Prélèvement` among the fees' names, `Prix d'éxé` among the
price's, `Code ISIN` optional.

**Degiro**: `,`, UTF-8, `DD-MM-YYYY`, a decimal point; purchases and sales only, told by the
quantity's sign (no column names the kind); each amount's currency in the unnamed column after it;
a price in another currency than the account's read from the trade's `Value` in the account's,
divided by the quantity. `Order ID` is not unique to a row (an order executed in parts repeats it).
Its `Account.csv` (deposits, dividends, fees) is not read.

## How to add a profile

1. Make it on Gousset's import screen from a real export, mapped by hand (its columns, the words
   of its kind column, its formats), and export it; or write it by hand, then export it from
   Gousset once imported, so that its text is the export's. A broker's export whose columns move
   is better found by names (`{ "names": [...] }`) than by places: write those by hand.
2. Put it in the folder of what it reads, named by its key, the institution and its export
   (`<broker>-<export>.json`). Begin its `description` with `Checked:` (read on a real export, its
   date) or `Guessed:` (from documentation or memory), then where its knowledge comes from. Never
   a real export's content: no amount, account number, name or reference of anyone.
3. Add it to `LIBRARY` in `src/library.ts`: its key, its name, version 1, the header of its files
   (normalised) for a profile of places, `null` for one that finds its columns by their names.
4. Add an invented export it reads to `@gousset/fixture` (`src/statements/brokers.ts` for a
   broker), and the file to the tests of the library (`src/library.test.ts`, and
   `packages/core/src/imports/profile-library.test.ts` for a broker): it reads the invented export
   into the lines, or the operations, kind words and dedup keys expected.
5. Add it to the list above, and a few lines on what it reads and what is guessed.

To change a profile: change its file, raise its `version` in `src/library.ts`, and say in the pull
request what a copy never changed will now read differently.
