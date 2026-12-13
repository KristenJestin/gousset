// What an export holds (#22): each table of a user's data, the file it goes to, and what each of
// its columns means, as the manifest says it to whoever reads the archive without Gousset. A table
// added later (docs/data-model.md, "What later milestones add") is one more entry here; the
// end-to-end test of the export checks that every column of every user table is described.

/**
 * A column of an exported table: its name in the files, and what it holds. `exact`: a `numeric`
 * (v0.6, a quantity or a unit price), written as its text, so that no reader of the JSON rounds it
 * to a floating point number.
 */
export type ExportColumn = {
  readonly name: string;
  readonly holds: string;
  readonly exact?: boolean;
};

/** A table of a user's data as an export writes it: `<file>.json` and `<file>.csv`. */
export type ExportTable = {
  /** The database's table: one query reads it whole. */
  readonly table: string;
  /** The files' name, without extension. */
  readonly file: string;
  readonly holds: string;
  /** In the order the CSV file gives them. */
  readonly columns: ReadonlyArray<ExportColumn>;
  /** The columns its rows are ordered by: its id when left out, a table of links having none. */
  readonly orderedBy?: ReadonlyArray<string>;
};

const ID = { name: "id", holds: "the row's id (a uuid), which other files refer to" };
const OWNER = { name: "user_id", holds: "the user the row belongs to: you" };
const CREATED_AT = { name: "created_at", holds: "when the row was made" };
const UPDATED_AT = { name: "updated_at", holds: "when the row was last changed" };

export const ACCOUNTS: ExportTable = {
  table: "account",
  file: "accounts",
  holds: "every account you follow, of every kind",
  columns: [
    ID,
    OWNER,
    { name: "name", holds: "the account's name, as you call it" },
    { name: "kind", holds: "current, savings, card, investment, loan or benefit" },
    {
      name: "envelope",
      holds: "its tax envelope: pea, life_insurance, livret_a, other, per, or empty",
    },
    {
      name: "institution",
      holds:
        "the bank as it was typed before institutions (#209), no longer kept up to date: institution_id names it",
    },
    { name: "currency", holds: "the ISO 4217 code every amount of the account is in" },
    { name: "mode", holds: "lines (kept by its lines) or balance (kept by a balance noted)" },
    { name: "opening_balance_minor", holds: "the balance before its first line, in minor units" },
    { name: "opened_on", holds: "the day it was opened at the bank, when known" },
    { name: "closed_on", holds: "the day it was closed; empty while open" },
    { name: "iban", holds: "its IBAN, upper case without spaces" },
    { name: "number", holds: "the account number an OFX or QFX file gives" },
    {
      name: "settles_into_account_id",
      holds: "a deferred-debit card: the account (accounts.id) it is debited from",
    },
    {
      name: "credit_order",
      holds: "a benefit account: which credits are used first, oldest_first or expiring_first",
    },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (v0.3): the database keeps it last.
    {
      name: "balance_category_id",
      holds: "an account kept by its balance: the category (categories.id) its movement goes to",
    },
    {
      name: "top_up_days",
      holds:
        "a benefit account: the days its issuer takes to charge a purchase's rest to a bank card",
    },
    {
      name: "top_up_cap_minor",
      holds: "a benefit account: the most it pays a day, in minor units; empty when unknown",
    },
    {
      name: "issuer_aliases",
      holds: "a benefit account: the other names its issuer goes by on bank lines, a list",
    },
    // Added after the others (#209): the database keeps it last.
    {
      name: "institution_id",
      holds: "the bank, broker or issuer (institutions.id) it is at; empty for none",
    },
    // Added by v0.6 (#253), whose migrations come after the ones above.
    {
      name: "contribution_cap_minor",
      holds: "its envelope's cap on what may be paid in, in minor units; empty when it has none",
    },
    {
      name: "envelope_key_date",
      holds:
        "its envelope's key date (a PEA's five years, a life insurance's eight, a PER's retirement day), if any",
    },
    { name: "envelope_name", holds: "the name you gave an envelope of your own (other)" },
    // Added by v0.6.1 (#396), whose migration comes after the ones above.
    {
      name: "borrowed_minor",
      holds: "a loan: what was borrowed, in minor units, as you entered it; empty when unknown",
    },
    {
      name: "schedule_starts_mid_loan",
      holds:
        "a loan: whether its amortization schedule starts mid-loan, its first row not the first instalment",
    },
  ],
};

export const INSTITUTIONS: ExportTable = {
  table: "institution",
  file: "institutions",
  holds: "the banks, brokers and issuers your accounts are at",
  columns: [
    ID,
    OWNER,
    { name: "name", holds: "its name, as you see it" },
    {
      name: "color",
      holds:
        "the palette colour its avatar is drawn on (red, orange, amber, olive, green, teal, cyan, blue, indigo, violet, pink, grey); empty for the automatic one",
    },
    CREATED_AT,
    UPDATED_AT,
  ],
};

export const ACCOUNT_BALANCES: ExportTable = {
  table: "account_balance",
  file: "account-balances",
  holds: "the balances statements gave and the ones you noted, each at the end of its day",
  columns: [
    ID,
    OWNER,
    { name: "account_id", holds: "the account (accounts.id)" },
    { name: "day", holds: "the balance is the one at the end of this day" },
    { name: "balance_minor", holds: "the balance, in minor units of the account's currency" },
    { name: "source", holds: "statement (read from a file) or noted (entered by you)" },
    { name: "import_id", holds: "the import it was read from (imports.id)" },
    // Added by v0.6 (#253).
    {
      name: "cash_only",
      holds: "true for the value you noted of an investment account's cash alone (a euro fund)",
    },
  ],
};

export const STATEMENT_LINES: ExportTable = {
  table: "statement_line",
  file: "statement-lines",
  holds: "every line of every account, as the bank wrote it",
  columns: [
    ID,
    OWNER,
    { name: "account_id", holds: "the account (accounts.id)" },
    { name: "import_id", holds: "the import that read it (imports.id); empty when entered" },
    { name: "source", holds: "import, manual, balance or counterpart" },
    {
      name: "state",
      holds: "counted, held (a near duplicate set aside for review) or discarded",
    },
    { name: "booked_on", holds: "the day the bank booked it" },
    { name: "value_on", holds: "its value date, when the bank gives one" },
    {
      name: "amount_minor",
      holds: "signed (negative: money leaving), in minor units of the account's currency",
    },
    { name: "original_amount_minor", holds: "what was paid in another currency, in its units" },
    { name: "original_currency", holds: "that currency's ISO 4217 code" },
    { name: "label", holds: "the bank's label" },
    { name: "memo", holds: "the rest of the bank's text, when the file has it" },
    { name: "counterparty_name", holds: "who paid or was paid, when the file names them" },
    { name: "counterparty_iban", holds: "their IBAN, when given" },
    { name: "bank_id", holds: "the bank's own reference for the line" },
    { name: "dedup_key", holds: "the key that recognises the line in a later import" },
    {
      name: "duplicate_of_line_id",
      holds: "a held line: the line it looks like (statement-lines.id)",
    },
    { name: "expires_on", holds: "a credit of a benefit account: the day it expires" },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (v0.3): the database keeps it last.
    {
      name: "review_state",
      holds: "to_review (the monthly review lists it) or done (you, or a sure rule, settled it)",
    },
    {
      name: "transfer_refused",
      holds: "true once you said the line is no transfer: Gousset no longer pairs it by itself",
    },
    {
      name: "balance_id",
      holds: "a line made from a balance you noted: that balance (account-balances.id)",
    },
    {
      name: "link_refused",
      holds: "true once you took the line out of an expense: Gousset no longer links it by itself",
    },
    {
      name: "refund_refused",
      holds:
        "true once you said money coming back is no refund: it is an income, never proposed again",
    },
    {
      name: "names_no_one",
      holds: "true when its label names no one (a PayPal deposit): it makes no merchant",
    },
    { name: "note", holds: "your note on the line; empty for none" },
  ],
};

export const IMPORTS: ExportTable = {
  table: "import",
  file: "imports",
  holds: "every statement file you imported, with its summary",
  columns: [
    ID,
    OWNER,
    { name: "account_id", holds: "the account it went to (accounts.id)" },
    { name: "file_name", holds: "the file's name, as dropped" },
    { name: "file_sha256", holds: "the file's SHA-256, in hexadecimal" },
    { name: "format", holds: "ofx, qfx, qif, camt053, mt940 or csv" },
    { name: "profile_id", holds: "the CSV profile that read it (import-profiles.id)" },
    {
      name: "shipped_profile",
      holds: "or the key of a library profile it was read with without being taken (#258)",
    },
    { name: "status", holds: "queued, reading, waiting, saving, done, failed or undone" },
    { name: "period_from", holds: "the first day the file covers" },
    { name: "period_to", holds: "the last day the file covers" },
    { name: "lines_read", holds: "lines the file held" },
    { name: "lines_added", holds: "lines it added" },
    { name: "lines_duplicate", holds: "lines already known, not added again" },
    { name: "lines_held", holds: "lines held for review as near duplicates" },
    { name: "error_code", holds: "why it failed, as a code" },
    { name: "created_at", holds: "when the file was dropped" },
    { name: "finished_at", holds: "when the import ended" },
    { name: "undone_at", holds: "when it was undone" },
    // Added after the others (#20): the database keeps it last.
    { name: "job_id", holds: "the background job that ran it" },
    // Added after job_id (#130).
    {
      name: "balance_ignored",
      holds: "true when the file's balance of 0 looked empty, its account's lines saying otherwise",
    },
    // Added after balance_ignored (#458).
    {
      name: "iban_held_by_account_id",
      holds:
        "the account that had the file's IBAN already, the one chosen keeping none (accounts.id)",
    },
    // Added after iban_held_by_account_id (#453).
    {
      name: "security_names_asked",
      holds:
        "the securities the file names without an ISIN, which it waits for you to give; empty otherwise",
    },
  ],
};

export const IMPORT_PROFILES: ExportTable = {
  table: "import_profile",
  file: "import-profiles",
  holds: "your CSV profiles: how to read one bank's or broker's CSV files",
  columns: [
    ID,
    OWNER,
    { name: "name", holds: "the profile's name" },
    { name: "institution", holds: "the bank or broker it reads" },
    { name: "kind", holds: "statement (an account's lines) or operations (a broker's)" },
    {
      name: "definition",
      holds: "how to read the file (separator, columns, formats), as JSON with its version",
    },
    { name: "header", holds: "the file's header row, to recognise a file the profile reads" },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#258): the database keeps them last.
    { name: "library_key", holds: "a copy of a profile of Gousset's library: that profile's key" },
    { name: "library_version", holds: "the library's version it was copied from, or updated to" },
    {
      name: "library_definition",
      holds: "the definition as copied: yours differing from it is a copy you changed",
    },
    {
      name: "library_updated_from",
      holds: "the version it was brought up to date from, until Gousset said so",
    },
    {
      name: "library_kept_version",
      holds: "the library's newer version you chose not to take for your changed copy",
    },
  ],
};

export const CATEGORIES: ExportTable = {
  table: "category",
  file: "categories",
  holds: "your expense and income categories, on two levels",
  columns: [
    ID,
    OWNER,
    { name: "parent_id", holds: "the category it is under (categories.id); empty at the top" },
    { name: "kind", holds: "expense or income" },
    { name: "name", holds: "the category's name" },
    { name: "icon", holds: "the key of the icon it is shown with" },
    {
      name: "position",
      holds: "its place among its siblings, which are ordered by it, then by id",
    },
    { name: "archived_at", holds: "when it was archived; empty while in use" },
    {
      name: "benchmark_mode",
      holds: "what its spending is compared with: automatic (the six-month average), fixed or none",
    },
    {
      name: "benchmark_minor",
      holds: "a fixed benchmark, in minor units of your currency",
    },
    {
      name: "is_fallback",
      holds: "true for its kind's fallback (Other), where an entry goes until it is classified",
    },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#194): the database keeps it last.
    {
      name: "operation",
      holds:
        "loan, fee or interest: the lines of that operation, which name no merchant, go in it by default; empty for none",
    },
    // Added after the operation (#205).
    {
      name: "color",
      holds: "the key of the colour it is shown in; empty: its parent's, or none at the top",
    },
    // Added after the colour (#196).
    {
      name: "preset",
      holds:
        "the child of the default set it is (supermarket, energy, streaming…): the well-known merchants go in it by default; empty for none",
    },
  ],
};

export const ENTRIES: ExportTable = {
  table: "entry",
  file: "entries",
  holds: "what happened: each expense and income, with its category, made of parts of lines",
  columns: [
    ID,
    OWNER,
    { name: "kind", holds: "expense or income" },
    { name: "happened_on", holds: "the day it happened" },
    { name: "category_id", holds: "its category (categories.id)" },
    { name: "note", holds: "unused: your note is on the line (statement-lines.note)" },
    {
      name: "classified_by",
      holds:
        "default (not classified yet: in its merchant's default category, or its kind's fallback), rule or user (by you)",
    },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#25): the database keeps them last.
    {
      name: "merchant_id",
      holds: "the merchant a rule or you set (merchants.id); empty for none",
    },
    { name: "rule_id", holds: "the rule that classified it (rules.id); empty for none" },
  ],
};

export const ENTRY_PARTS: ExportTable = {
  table: "entry_part",
  file: "entry-parts",
  holds: "which lines pay each entry, or refund it, and by how much",
  columns: [
    ID,
    OWNER,
    { name: "entry_id", holds: "the entry (entries.id)" },
    { name: "line_id", holds: "the line (statement-lines.id)" },
    {
      name: "role",
      holds: "payment (money the entry's way: out for an expense, in for an income) or refund",
    },
    {
      name: "amount_minor",
      holds:
        "how much of the line, positive (0 for a loan's instalment of capital alone), in minor units of its account's currency",
    },
    // Added after the others (#560): the database keeps it last.
    {
      name: "merchant_id",
      holds:
        "on a refund of a line linked into another line's expense, who paid it back: the merchant its line had before (merchants.id); empty otherwise",
    },
  ],
};

export const MERCHANTS: ExportTable = {
  table: "merchant",
  file: "merchants",
  holds: "who you paid or were paid by, cleaned from the banks' labels",
  columns: [
    ID,
    OWNER,
    { name: "name", holds: "the merchant's name, as you see it" },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#23): the database keeps it last.
    {
      name: "default_category_id",
      holds: "the category (categories.id) its entries go in by default; empty for none",
    },
    // Added after the others (#30): the database keeps it last.
    {
      name: "is_intermediary",
      holds: "true for a payment intermediary (PayPal…): who was paid through it is set by hand",
    },
    // Added after the others (#34): the database keeps it last.
    {
      name: "subscription_dismissed",
      holds: "true when you said its payments are no subscription: none is proposed for it",
    },
    // Added after the others (#204): the database keeps it last.
    {
      name: "color",
      holds:
        "the palette colour its avatar is drawn on (red, orange, amber, olive, green, teal, cyan, blue, indigo, violet, pink, grey); empty for the automatic one",
    },
    // Added after the others (#403): the database keeps it last.
    {
      name: "made_by_hand",
      holds:
        "true when you made it yourself (created it, or moved a label to it): such a merchant is never removed for having no line",
    },
  ],
};

export const MERCHANT_ALIASES: ExportTable = {
  table: "merchant_alias",
  file: "merchant-aliases",
  holds: "the cleaned labels that name each merchant: a line whose label cleans to one is its",
  columns: [
    ID,
    OWNER,
    { name: "merchant_id", holds: "the merchant it names (merchants.id)" },
    { name: "alias", holds: "the cleaned label, upper case" },
    CREATED_AT,
  ],
};

export const TRANSFERS: ExportTable = {
  table: "transfer",
  file: "transfers",
  holds: "money moved between two of your accounts: the two lines paired as one transfer",
  columns: [
    ID,
    OWNER,
    { name: "out_line_id", holds: "the line money left by (statement-lines.id)" },
    { name: "in_line_id", holds: "the line it came in by (statement-lines.id)" },
    { name: "paired_by", holds: "who paired them: import (found by Gousset), rule or user" },
    // Added after the others (#29): the database keeps it last.
    {
      name: "funds_entry_id",
      holds: "the expense (entries.id) a refund from a benefit account funds; empty for none",
    },
  ],
};

export const RULES: ExportTable = {
  table: "rule",
  file: "rules",
  holds: "your rules: what a line must match, and the merchant and category its entry then gets",
  columns: [
    ID,
    OWNER,
    {
      name: "position",
      holds: "its place: rules are tried in this order, the first that matches wins",
    },
    { name: "enabled", holds: "false when it is turned off" },
    {
      name: "conditions",
      holds: "what a line must match, as JSON: label, account, amount, direction, day or date",
    },
    { name: "set_merchant_id", holds: "the merchant it sets (merchants.id); empty for none" },
    { name: "set_category_id", holds: "the category it sets (categories.id); empty for none" },
    { name: "applied_count", holds: "how many lines it classified" },
    {
      name: "created_from",
      holds: "correction (proposed when you corrected a line) or user (written on its screen)",
    },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#37): the database keeps it last.
    {
      name: "attach_subject_id",
      holds: "the subject (subjects.id) it attaches its lines' expenses to; empty for none",
    },
    // Added after the others (#214): the database keeps them last.
    {
      name: "set_transfer",
      holds: "true when it makes its lines transfers, in place of a category",
    },
    {
      name: "transfer_account_id",
      holds:
        "the account kept by its balance (accounts.id) its lines are transfers with; empty for none, or once that account was deleted",
    },
  ],
};

export const SUBJECTS: ExportTable = {
  table: "subject",
  file: "subjects",
  holds: "what you spend for (a van, a house, a trip), nested: a subject counts its children's",
  columns: [
    ID,
    OWNER,
    { name: "parent_id", holds: "the subject it is under (subjects.id); empty at the top" },
    { name: "name", holds: "the subject's name" },
    { name: "archived_at", holds: "when it was archived; empty while in use" },
    {
      name: "estimated_value_minor",
      holds: "what it is worth, in minor units of value_currency; empty when it has no value",
    },
    { name: "value_currency", holds: "the ISO 4217 code of its estimated value" },
    {
      name: "loan_account_id",
      holds:
        "its one loan (accounts.id) before several were kept, in subject-loans; no longer used",
    },
    { name: "starts_on", holds: "the first day of its period; empty when it has no dates" },
    { name: "ends_on", holds: "the last day of its period; empty while it goes on" },
    CREATED_AT,
    UPDATED_AT,
    // Added after the others (#217): the database keeps them last.
    {
      name: "payback_from",
      holds: "who pays it back, when someone else does; empty when it is not paid back",
    },
    { name: "payback_asked_on", holds: "the day you asked to be paid back; empty for none" },
    {
      name: "payback_settled_on",
      holds: "the day you marked it paid back by hand; empty for none",
    },
  ],
};

export const ENTRY_SUBJECTS: ExportTable = {
  table: "entry_subject",
  file: "entry-subjects",
  holds: "which subjects each expense is for: it counts in full in each",
  columns: [
    { name: "entry_id", holds: "the expense (entries.id)" },
    { name: "subject_id", holds: "one of its subjects (subjects.id)" },
    OWNER,
  ],
  orderedBy: ["entry_id", "subject_id"],
};

export const SUBJECT_ACCOUNTS: ExportTable = {
  table: "subject_account",
  file: "subject-accounts",
  holds: "the accounts linked to each subject (a van's fuel card, say)",
  columns: [
    { name: "subject_id", holds: "the subject (subjects.id)" },
    { name: "account_id", holds: "an account linked to it (accounts.id)" },
    OWNER,
  ],
  orderedBy: ["subject_id", "account_id"],
};

export const SUBJECT_LOANS: ExportTable = {
  table: "subject_loan",
  file: "subject-loans",
  holds:
    "the loans each subject with a value is bought with (a home loan and a zero-rate loan, say)",
  columns: [
    { name: "subject_id", holds: "the subject (subjects.id)" },
    { name: "account_id", holds: "one of its loans (accounts.id)" },
    OWNER,
  ],
  orderedBy: ["subject_id", "account_id"],
};

export const SUBJECT_ENTRIES_REFUSED: ExportTable = {
  table: "subject_entry_refused",
  file: "subject-entries-refused",
  holds: "the expenses of a dated subject's period you said are not its: no longer proposed for it",
  columns: [
    { name: "subject_id", holds: "the subject (subjects.id)" },
    { name: "entry_id", holds: "the expense refused for it (entries.id)" },
    OWNER,
  ],
  orderedBy: ["subject_id", "entry_id"],
};

export const SUBJECT_PAYBACKS: ExportTable = {
  table: "subject_payback",
  file: "subject-paybacks",
  holds:
    "the lines coming in that pay back a subject: each is no income, but what came back for it",
  columns: [
    { name: "line_id", holds: "the line that pays it back (statement-lines.id)" },
    { name: "subject_id", holds: "the subject it pays back (subjects.id)" },
    OWNER,
    CREATED_AT,
  ],
  orderedBy: ["line_id"],
};

export const LINE_ATTACHMENTS: ExportTable = {
  table: "line_attachment",
  file: "line-attachments",
  holds: "the receipts you attached to lines: each one's file is in receipt-files/<its id>/",
  columns: [
    ID,
    OWNER,
    { name: "line_id", holds: "the line it is attached to (statement-lines.id)" },
    { name: "file_name", holds: "the file's name, as you attached it" },
    {
      name: "media_type",
      holds: "what the file is: application/pdf, image/jpeg, image/png or image/heic",
    },
    { name: "size", holds: "the file's size, in bytes" },
    { name: "stored_name", holds: "the file's name on the server, in its receipts directory" },
    { name: "created_at", holds: "when it was attached" },
  ],
};

export const INSTALMENT_PLANS: ExportTable = {
  table: "instalment_plan",
  file: "instalment-plans",
  holds: "the series of payments you said are a purchase paid in instalments: no subscription",
  columns: [
    { name: "first_entry_id", holds: "the expense of its first instalment (entries.id)" },
    OWNER,
    {
      name: "count",
      holds: "how many monthly instalments pay it; empty for a series you said is no plan",
    },
    CREATED_AT,
    {
      name: "count_unknown",
      holds: "a purchase paid in instalments whose count you do not know: it takes each next one",
    },
  ],
  orderedBy: ["first_entry_id"],
};

export const LOAN_INSTALMENTS: ExportTable = {
  table: "loan_instalment",
  file: "loan-instalments",
  holds: "each loan's amortization schedule, one row per instalment, and the line that paid it",
  columns: [
    ID,
    OWNER,
    { name: "account_id", holds: "the loan (accounts.id)" },
    { name: "due_on", holds: "the day the instalment is due" },
    { name: "interest_minor", holds: "its interest, in minor units of the loan's currency" },
    { name: "insurance_minor", holds: "its insurance, in minor units of the loan's currency" },
    {
      name: "capital_minor",
      holds: "the capital it repays, in minor units of the loan's currency",
    },
    {
      name: "capital_left_minor",
      holds: "the capital still owed once it is paid, in minor units of the loan's currency",
    },
    {
      name: "line_id",
      holds: "the line that paid it, split by it (statement-lines.id); empty until found",
    },
    CREATED_AT,
  ],
};

export const SECURITIES: ExportTable = {
  table: "security",
  file: "securities",
  holds: "the securities you hold or held, one per ISIN, whichever account holds them",
  columns: [
    ID,
    OWNER,
    { name: "isin", holds: "its ISIN; empty for a holding without one" },
    { name: "name", holds: "its name, as the broker or you gave it" },
    { name: "currency", holds: "the ISO 4217 code it is quoted in" },
    CREATED_AT,
    UPDATED_AT,
  ],
};

export const SECURITY_NAMES: ExportTable = {
  table: "security_name",
  file: "security-names",
  holds:
    "the ISIN you gave for each security a broker's file names without one, so that its next file is read alone",
  columns: [
    ID,
    OWNER,
    {
      name: "name",
      holds: "the security's name as compared: trimmed, its inner spaces made one, in upper case",
    },
    { name: "isin", holds: "the ISIN you gave for it" },
    CREATED_AT,
    UPDATED_AT,
  ],
};

export const INVESTMENT_OPERATIONS: ExportTable = {
  table: "investment_operation",
  file: "investment-operations",
  holds:
    "what each line of an investment account was: a deposit, a withdrawal, a purchase, a sale, a dividend or a fee",
  columns: [
    ID,
    OWNER,
    {
      name: "line_id",
      holds: "its line (statement-lines.id), whose day and amount are the operation's",
    },
    { name: "kind", holds: "deposit, withdrawal, purchase, sale, dividend or fee" },
    {
      name: "security_id",
      holds: "its security (securities.id); empty for a deposit, a withdrawal or a custody fee",
    },
    {
      name: "quantity",
      holds: "a purchase's or a sale's number of units, an exact decimal written as text",
      exact: true,
    },
    {
      name: "unit_price",
      holds:
        "a purchase's or a sale's price of one unit in the account's currency, as the broker wrote it, an exact decimal written as text",
      exact: true,
    },
    {
      name: "fees_minor",
      holds: "its fees, or a dividend's withholding tax, in minor units of the account's currency",
    },
    CREATED_AT,
    UPDATED_AT,
    // After updated_at: the migration added it to a table that had it, so the database ends on it.
    {
      name: "paid_by_employer",
      holds:
        "whether its deposit was paid by the employer rather than from the user's pocket (#530)",
    },
  ],
};

export const SECURITY_MANUAL_PRICES: ExportTable = {
  table: "security_manual_price",
  file: "security-manual-prices",
  holds: "the prices you entered by hand for your securities, one a day",
  columns: [
    ID,
    OWNER,
    { name: "security_id", holds: "the security it prices (securities.id)" },
    { name: "day", holds: "the day of the price" },
    {
      name: "price",
      holds: "the price of one unit in the security's currency, an exact decimal written as text",
      exact: true,
    },
    CREATED_AT,
    UPDATED_AT,
  ],
};

export const PLANNED_PAYMENTS: ExportTable = {
  table: "planned_payment",
  file: "planned-payments",
  holds: "the payments you declared in advance: what, from or into which account, how often",
  columns: [
    ID,
    OWNER,
    { name: "name", holds: "its name, as you wrote it" },
    { name: "account_id", holds: "the account it is paid from or into (accounts.id)" },
    { name: "kind", holds: "expense (money out) or income (money in)" },
    {
      name: "amount_minor",
      holds: "what is expected, positive, in minor units of the account's currency",
    },
    {
      name: "tolerance_percent",
      holds: "approximate: within this percentage of the amount; empty otherwise",
    },
    {
      name: "tolerance_minor",
      holds:
        "approximate: within this amount, in minor units of the account's currency; empty otherwise",
    },
    { name: "category_id", holds: "its category (categories.id); empty for none" },
    { name: "merchant_id", holds: "who is paid or pays (merchants.id); empty for none" },
    { name: "rhythm", holds: "weekly, monthly or yearly" },
    { name: "every", holds: "every that many weeks, months or years" },
    {
      name: "day_rule",
      holds:
        "start_day (the day of starts_on), last_day (the month's last) or last_business_day (the month's last business day)",
    },
    {
      name: "business_day_shift",
      holds:
        "where a day that is a weekend or a public holiday moves: none, before or after, to the nearest business day",
    },
    { name: "starts_on", holds: "the first day it can occur" },
    { name: "ends_on", holds: "its last day, as declared; empty for none" },
    { name: "occurrence_count", holds: "how many times it occurs; empty for no count" },
    { name: "paused_since", holds: "paused from that day; empty when it is not" },
    { name: "ended_on", holds: "the day you ended it; empty when you did not" },
    CREATED_AT,
    UPDATED_AT,
    // Last, as the migration that added it left it: the manifest follows the table.
    {
      name: "label_pattern",
      holds:
        "a text a line's label contains to pay it, read when no merchant is set; empty for none",
    },
  ],
};

export const PLANNED_PAYMENT_SKIPS: ExportTable = {
  table: "planned_payment_skip",
  file: "planned-payment-skips",
  holds: "the occurrences of your planned payments you said will not come",
  columns: [
    OWNER,
    { name: "planned_payment_id", holds: "its planned payment (planned-payments.id)" },
    {
      name: "occurs_on",
      holds: "the occurrence's own day, before any move off a weekend or a holiday",
    },
    CREATED_AT,
  ],
  orderedBy: ["planned_payment_id", "occurs_on"],
};

export const PLANNED_PAYMENT_MATCHES: ExportTable = {
  table: "planned_payment_match",
  file: "planned-payment-matches",
  holds: "the line that paid each occurrence of your planned payments",
  columns: [
    OWNER,
    { name: "planned_payment_id", holds: "its planned payment (planned-payments.id)" },
    {
      name: "occurs_on",
      holds: "the occurrence's own day, before any move off a weekend or a holiday",
    },
    { name: "line_id", holds: "the line that paid it (statement-lines.id)" },
    { name: "by_user", holds: "true when you linked it by hand, false when it was matched" },
    CREATED_AT,
  ],
  orderedBy: ["planned_payment_id", "occurs_on"],
};

export const PLANNED_PAYMENT_REFUSALS: ExportTable = {
  table: "planned_payment_refusal",
  file: "planned-payment-refusals",
  holds: "the lines you unlinked from a planned payment, which are never matched to it again",
  columns: [
    OWNER,
    { name: "planned_payment_id", holds: "the planned payment (planned-payments.id)" },
    { name: "line_id", holds: "the line unlinked (statement-lines.id)" },
    CREATED_AT,
  ],
  orderedBy: ["planned_payment_id", "line_id"],
};

export const PLANNED_PAYMENT_AMOUNTS: ExportTable = {
  table: "planned_payment_amount",
  file: "planned-payment-amounts",
  holds:
    "the earlier amounts of your planned payments: the occurrences before the day it was replaced expect it",
  columns: [
    OWNER,
    { name: "planned_payment_id", holds: "its planned payment (planned-payments.id)" },
    {
      name: "replaced_on",
      holds:
        "the day the next amount took effect: an occurrence whose own day is before it, and after the earlier ones', expects this one",
    },
    {
      name: "amount_minor",
      holds: "what was expected, positive, in minor units of the account's currency",
    },
    {
      name: "tolerance_percent",
      holds: "approximate: within this percentage of the amount; empty otherwise",
    },
    {
      name: "tolerance_minor",
      holds:
        "approximate: within this amount, in minor units of the account's currency; empty otherwise",
    },
    CREATED_AT,
  ],
  orderedBy: ["planned_payment_id", "replaced_on"],
};

/** Every table an export writes, in the manifest's order. */
export const EXPORT_TABLES: ReadonlyArray<ExportTable> = [
  ACCOUNTS,
  INSTITUTIONS,
  ACCOUNT_BALANCES,
  STATEMENT_LINES,
  IMPORTS,
  IMPORT_PROFILES,
  CATEGORIES,
  ENTRIES,
  ENTRY_PARTS,
  TRANSFERS,
  MERCHANTS,
  MERCHANT_ALIASES,
  RULES,
  SUBJECTS,
  ENTRY_SUBJECTS,
  SUBJECT_ACCOUNTS,
  SUBJECT_ENTRIES_REFUSED,
  SUBJECT_PAYBACKS,
  LINE_ATTACHMENTS,
  INSTALMENT_PLANS,
  LOAN_INSTALMENTS,
  SUBJECT_LOANS,
  SECURITIES,
  INVESTMENT_OPERATIONS,
  SECURITY_MANUAL_PRICES,
  SECURITY_NAMES,
  PLANNED_PAYMENTS,
  PLANNED_PAYMENT_SKIPS,
  PLANNED_PAYMENT_MATCHES,
  PLANNED_PAYMENT_REFUSALS,
  PLANNED_PAYMENT_AMOUNTS,
];

/** Where the files imported go: one folder per import, named by its id. */
export const IMPORT_FILES_FOLDER = "import-files";

/** Where the merchants' logos go (#204): one file each, named by its merchant's id. */
export const MERCHANT_LOGOS_FOLDER = "merchant-logos";

/** Where the institutions' logos go (#209): one file each, named by its institution's id. */
export const INSTITUTION_LOGOS_FOLDER = "institution-logos";

/** Where the receipts' files go (#217): one folder per receipt, named by its id. */
export const RECEIPT_FILES_FOLDER = "receipt-files";
