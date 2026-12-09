import {
  IMPORT_STEPS,
  ImportProfiles,
  Imports,
  MAX_PENDING_UPLOADS,
  MAX_UPLOAD_PARTS,
  UPLOAD_MINUTES,
} from "@gousset/core";
import type {
  AccountImportedTo,
  CreatedUpload,
  CsvPreview,
  CsvReadRefusal,
  FileUploadStatus,
  ImportAccount,
  ImportFormat,
  ImportHistory,
  ImportPage,
  ImportProfileEntry,
  ImportSummary,
  LibraryEntry,
  LibraryNotices,
  ProfileChoice,
  ProfilesForImport,
  RepeatableOperations,
  Started,
  SecurityNameAnswer,
  Undone,
} from "@gousset/core";
import { CsvDefinition, findsColumnsByName, isPlace, minorDigits } from "@gousset/import";
import { Cause, Duration, Effect, Exit, Schema } from "effect";

import { ToolRefusal, defineTool } from "../tool";
import type { Caller } from "../tool";

const FORMATS = ["ofx", "qfx", "qif", "camt053", "mt940", "csv"] as const;

/** A broker's operations profile, as an agent writes one (`OperationsProfile`, version 2). */
export const PROFILE_EXAMPLE = JSON.stringify({
  version: 2,
  reads: "operations",
  separator: ";",
  encoding: "utf8",
  skipRows: 0,
  headerRow: true,
  dateFormat: "DD/MM/YYYY",
  decimalMark: ",",
  columns: { bookedOn: 1, kind: 2, isin: 3, securityName: 4, quantity: 5, unitPrice: 6, amount: 7 },
  kinds: [
    { word: "Achat", kind: "purchase" },
    { word: "Vente", kind: "sale" },
  ],
  referenceUnique: false,
});

/** An account's statement profile (`CsvProfile`, version 1): every column, `null` where none. */
export const STATEMENT_EXAMPLE = JSON.stringify({
  version: 1,
  separator: ";",
  encoding: "utf8",
  skipRows: 0,
  headerRow: true,
  dateFormat: "DD/MM/YYYY",
  decimalMark: ",",
  columns: {
    bookedOn: 1,
    valueOn: null,
    amount: { kind: "signed", column: 3 },
    label: 2,
    memo: null,
    bankId: null,
    currency: null,
  },
});

/** What each field's description said before it shrank to what a call needs (#544): the help has it, word for word. */
const FIELD_HELP = {
  file_name: "upload: the file's name, with its extension (statement-2026-10.ofx).",
  content: "upload: the file's text, whole, as it is.",
  content_base64:
    "upload, instead of content: the file's bytes in base64, for a file not in UTF-8.",
  file_upload:
    "upload, instead of content: the id create_upload gave, once the file was sent to its address. status: that id, to see whether the file arrived.",
  size: "create_upload: the file's exact size in bytes (wc -c < statement.ofx).",
  parts: `create_upload: how many parts the file is sent in, 1 by default, ${MAX_UPLOAD_PARTS} at most: more than one only when a proxy refuses a request that large.`,
  format: "upload, create_upload: the file's format, when its name and content do not tell it.",
  account: "upload, create_upload: the account's name, as the user calls it (any case).",
  import:
    "status, undo: the import's id, as upload and list give it. profiles: a CSV import's id, to see which profiles read its file. test_profile, save_profile, confirm: the CSV import waiting for its columns.",
  profile_json: `test_profile, save_profile, confirm: a profile as the JSON text of a profile file (what Gousset exports). A broker's operations: ${PROFILE_EXAMPLE} Columns count from 1, or are found by the header's names ({"names":["Montant net"]}, "optional":true when a file may lack it; {"after":["Price"]}: the unnamed column after it); leave out those the file lacks. Others: valueOn, label, reference, securityCurrency, amountCurrency, feesCurrency, priceCurrency, value (the trade's worth in the account's currency, for a price in another). kinds: each word of the kind column as purchase, sale, dividend, fee, deposit or withdrawal; kind null: the quantity's sign tells a purchase from a sale. referenceUnique: true when the broker's reference is unique to each row. An account's statement: ${STATEMENT_EXAMPLE}`,
  name: "save_profile: the profile's name, for the user. forget_isin: the security's.",
  profile:
    "confirm, instead of profile_json: a profile's name, as profiles lists it. library, take_profile: a library profile's key or name. update_profile, keep_profile: the name of the user's copy. save_profile: the key of the library profile it started from, to keep the link.",
  before: "list: an import's id, to list the older ones, as a list's last line writes it.",
  after: "security_names: the last name listed, to read on.",
  isins: "give_isins, change_isins: each security's name, as asked or listed, and its ISIN.",
} as const;

/** Each field's help, as `name: text`, for the helps of the actions that take them. */
const fieldsHelp = (names: ReadonlyArray<keyof typeof FIELD_HELP>) =>
  names.map((name) => `${name}: ${FIELD_HELP[name]}`).join("\n");

const ImportsInput = Schema.Struct({
  action: Schema.Literals([
    "upload",
    "create_upload",
    "status",
    "list",
    "undo",
    "profiles",
    "test_profile",
    "save_profile",
    "confirm",
    "library",
    "take_profile",
    "update_profile",
    "keep_profile",
    "give_isins",
    "security_names",
    "change_isins",
    "forget_isin",
  ]).annotate({
    description: "See the description.",
  }),
  file_name: Schema.optional(
    Schema.String.annotate({ description: "upload, create_upload: the file's name." }),
  ),
  content: Schema.optional(Schema.String.annotate({ description: "upload: the file's text." })),
  content_base64: Schema.optional(
    Schema.String.annotate({ description: "upload: the file's bytes in base64." }),
  ),
  file_upload: Schema.optional(
    Schema.String.annotate({ description: "upload: the id create_upload gave. status: that id." }),
  ),
  size: Schema.optional(
    Schema.Int.annotate({ description: "create_upload: the file's size in bytes." }),
  ),
  parts: Schema.optional(
    Schema.Int.annotate({ description: "create_upload: parts to send it in, 1 by default." }),
  ),
  format: Schema.optional(Schema.Literals(FORMATS)),
  account: Schema.optional(
    Schema.String.annotate({ description: "upload, create_upload: the account's name." }),
  ),
  import: Schema.optional(Schema.String.annotate({ description: "The import's id." })),
  profile_json: Schema.optional(
    Schema.String.annotate({
      description: "test_profile, save_profile, confirm: a profile's JSON text; see help.",
    }),
  ),
  name: Schema.optional(
    Schema.String.annotate({
      description: "save_profile: the profile's name. forget_isin: the security's.",
    }),
  ),
  profile: Schema.optional(
    Schema.String.annotate({ description: "A profile's name or key, as profiles lists it." }),
  ),
  before: Schema.optional(
    Schema.String.annotate({ description: "list: an import's id, to list the older ones." }),
  ),
  after: Schema.optional(
    Schema.String.annotate({ description: "security_names: the last name listed." }),
  ),
  isins: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, isin: Schema.String })).annotate({
      description: "give_isins, change_isins: each security's name and ISIN.",
    }),
  ),
});

type ImportsInput = typeof ImportsInput.Type;

const DESCRIPTION = `Imports bank statement files into the user's accounts, without duplicates, and lists, follows and undoes imports. Use it when the user gives a statement file (OFX, QFX, QIF, CAMT.053, MT940, CSV) or asks what was imported. A broker's CSV of operations goes the same way into an investment account. Writes need a connection allowed to read and write.

A small file goes in the call: {"action":"upload","file_name":"october.ofx","content":"OFXHEADER:100..."}. A file you can reach from a shell, larger than a few tens of kilobytes, goes through create_upload, then upload with file_upload: see its help.

Refused, saying what to do: an empty file, one over 10 MB, a format not recognised, an account name matching none or several of the user's accounts, an import id the user does not have, undoing an import still running. A CSV file no profile reads waits for its columns.

Actions:
- upload (writes): imports one file; answers lines read, added, already known, held for review.
- create_upload (writes): a file upload's address, for a large file.
- status (reads): one import's state, or whether a file upload arrived.
- list (reads): the imports, newest first.
- undo (writes, destructive): removes the lines one import added.
- profiles, library (reads): the user's CSV profiles; Gousset's ready-made ones.
- test_profile (reads): reads a waiting CSV with a profile you write; save_profile keeps it, confirm imports with it (writes).
- take_profile, update_profile, keep_profile (writes): a library profile's copy and its versions.
- give_isins (writes): the ISINs of securities a broker's file names without one.
- security_names (reads), change_isins, forget_isin (writes): the ISINs given.

Each action's detail, fields and a call: {"action":"help","about":"upload"}`;

/** The description as it was before #544: each sentence is in the help of the action it is about. */
const INTRO_HELP =
  "Imports bank statement files into the user's accounts, without duplicates, and lists, follows and undoes imports. Use it when the user gives a statement file (OFX, QFX, QIF, CAMT.053, MT940, CSV) or asks what was imported. A broker's CSV of operations, read with an operations profile of the user's, goes the same way into an investment account, its summary counting operations.";

const FILE_UPLOAD_HELP =
  'A file you can reach from a shell, larger than a few tens of kilobytes, goes through a file upload, so that its bytes never pass through the conversation: {"action":"create_upload","file_name":"2024-2026.ofx","size":1048576} (its exact size in bytes), then, from that shell, curl -sS -F \'file=@2024-2026.ofx\' <the address it gave>, then {"action":"upload","file_upload":"<the id it gave>"}. A smaller file goes in the call itself: {"action":"upload","file_name":"october.ofx","content":"OFXHEADER:100..."}';

const REFUSED_HELP = `Refused: an empty file, a file over 10 MB (through content, a request carries 4 MB at most, about 3 MB of file in base64: send a larger one through create_upload), a format not recognised, an account name matching none or several of the user's accounts (the refusal names them), more than ${MAX_PENDING_UPLOADS} file uploads waiting, a file upload used, expired or not received whole, an import id the user does not have, and undoing an import still running. A CSV file no profile reads waits for its columns: map them with test_profile, save_profile and confirm, or on Gousset's import screen. Writes need a connection allowed to read and write.`;

const ISIN_LINE_HELP =
  "security_names (reads), change_isins, forget_isin (writes): the ISINs the user gave for names: see help.";

const LIBRARY_LINE_HELP =
  "library (reads), take_profile, update_profile, keep_profile (writes): see help.";

/** A call's arguments, as an example writes them. */
type Arguments = { readonly [key: string]: string | number };

const call = (args: Arguments) => `imports ${JSON.stringify(args)}`;

const refuse = (message: string, example: Arguments) =>
  Effect.fail(new ToolRefusal({ message, example: call(example) }));

/** A name or file name cut to `length`, so that one long name never fills a page. */
function clip(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

const STILL_RUNNING = new Set(["queued", "reading", "saving"]);

/** How often an upload reads its import again, and for how long, before it answers. */
const POLL = Duration.millis(500);
const SETTLE_POLLS = 30;

function period(summary: ImportSummary): string {
  return summary.periodFrom === null || summary.periodTo === null
    ? "no period yet"
    : `${summary.periodFrom} to ${summary.periodTo}`;
}

function accountName(summary: ImportSummary): string {
  return summary.account === null ? "no account yet" : summary.account.name;
}

function counts(summary: ImportSummary): string {
  if (summary.reads === "operations") {
    return `${summary.linesRead} operations read: ${summary.linesAdded} added, ${summary.linesDuplicate} already known (duplicates)`;
  }

  return `${summary.linesRead} lines read: ${summary.linesAdded} added, ${summary.linesDuplicate} already known (duplicates), ${summary.linesHeld} held for review as near duplicates`;
}

/** Some banks write a balance of 0.00 for an account that is not empty: the import ignored it. */
function balanceText(summary: ImportSummary): string {
  return summary.balanceIgnored
    ? "The file's balance looks empty and was ignored: it says 0, while the account's lines make it something else that day. The account is not checked against it."
    : "";
}

/** What a waiting import waits for, in words. */
function waitingStep(summary: ImportSummary): string {
  switch (summary.waitingFor) {
    case "profile": {
      return "waiting: for the CSV's columns to be confirmed";
    }

    case "securities": {
      return "waiting: for the ISINs of securities its file names without one";
    }

    case "account":
    case null: {
      return "waiting: for its account to be chosen";
    }
  }
}

/** The most names a waiting import's answer writes in its call: the next answer asks the rest. */
const NAMES_ASKED_SHOWN = 30;

/** What an import waiting for ISINs (#453) says: the names, and the call that gives them. */
function isinsText(summary: ImportSummary): string {
  const names = summary.securityNamesAsked
    .slice(0, NAMES_ASKED_SHOWN)
    .map((name) => clip(name, 200));

  const more = summary.securityNamesAsked.length - names.length;

  const answer = {
    action: "give_isins",
    import: summary.id,
    isins: names.map((name) => ({ name, isin: "<its ISIN>" })),
  };

  return [
    `${summary.fileName} names ${summary.securityNamesAsked.length === 1 ? "a security" : "securities"} without an ISIN, and waits for the user to give it: ${names.map((name) => `"${name}"`).join(", ")}${more > 0 ? ` (and ${more} more, asked once these are given)` : ""}.`,
    `Ask the user which ISIN each is; never guess one. Then: imports ${JSON.stringify(answer)}`,
    "Each ISIN is kept for the user: the broker's next file naming it is read alone. The user may also give them on Gousset's import screen, where this import waits.",
  ].join("\n");
}

/** Where the job stands, in its steps (read, deduplicate, save). */
function stepOf(summary: ImportSummary): string {
  const all = IMPORT_STEPS.join(", ");

  switch (summary.status) {
    case "queued": {
      return `queued: none of its steps (${all}) has started yet`;
    }

    case "reading": {
      return `running: step read (1 of ${IMPORT_STEPS.length})`;
    }

    case "saving": {
      return `running: step save (${IMPORT_STEPS.length} of ${IMPORT_STEPS.length})`;
    }

    case "done": {
      return `done: all ${IMPORT_STEPS.length} steps (${all}) done`;
    }

    case "waiting": {
      return waitingStep(summary);
    }

    case "failed": {
      return "failed";
    }

    case "undone": {
      return "undone";
    }
  }
}

/** Why an import failed, in words, with what to do. */
function failureText(code: string | null): string {
  switch (code) {
    case "CURRENCY_MISMATCH": {
      return "The file's currency is not its account's. Upload it again naming, with account, an account in the file's currency.";
    }

    case "NOT_AN_INVESTMENT_ACCOUNT": {
      return "A broker's operations go only into an investment account kept by its lines. Upload the file again naming, with account, the user's investment account (a PEA, a securities account).";
    }

    case "OperationRefused":
    case "InvalidIsin":
    case "InvalidQuantity": {
      return `A row of the broker's file is no operation Gousset can keep (${code}): an ISIN whose check digit is wrong, a quantity or an amount it cannot hold. Check the file is the broker's export, unchanged; then upload it again.`;
    }

    case "QUEUE_UNAVAILABLE": {
      return "Gousset could not start the import. Upload the file again in a moment.";
    }

    case "NEEDS_CURRENCY":
    case "NEEDS_PROFILE": {
      return "The file needs its account (and, for a CSV, its columns) to be read. Upload it again naming its account, or finish it on Gousset's import screen.";
    }

    case "NotAStatement":
    case "MalformedFile":
    case "MissingField":
    case "InvalidField":
    case "UnsupportedContent":
    case "InvalidOption": {
      return `The file could not be read as a statement (${code}). Check it is the bank's export, whole and unchanged, or name its format with format; then upload it again.`;
    }

    default: {
      return `It failed on Gousset's side (${code ?? "no reason recorded"}). Upload the file again; if it keeps failing, tell the administrator.`;
    }
  }
}

/** What a done import says when another account has the file's IBAN already (#458). */
function ibanText(summary: ImportSummary): string {
  const holder = summary.ibanHeldBy;

  return holder === null
    ? ""
    : `${accountName(summary)} did not keep the file's IBAN: ${holder} has it, and the next file naming it goes there. If it is ${accountName(summary)}'s, clear it first: accounts ${JSON.stringify({ action: "edit", name: holder, iban: "" })}`;
}

/** One import, as status answers it. */
function statusText(summary: ImportSummary): string {
  return [
    `${summary.fileName} (${summary.format}): ${stepOf(summary)}.`,
    `Account: ${accountName(summary)}. Period: ${period(summary)}.`,
    `${counts(summary)}.`,
    balanceText(summary),
    ibanText(summary),
    summary.status === "failed" ? failureText(summary.errorCode) : "",
    summary.waitingFor === "securities" ? isinsText(summary) : "",
    `Import id: ${summary.id}`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function waitingText(
  summary: ImportSummary,
  accounts: ReadonlyArray<ImportAccount>,
  viaFileUpload: boolean,
): string {
  if (summary.waitingFor === "securities") {
    return `${isinsText(summary)}\nImport id: ${summary.id}`;
  }

  if (summary.waitingFor === "profile") {
    return `${summary.fileName} waits for its CSV columns to be confirmed: the user confirms them on Gousset's import screen (Imports), where this import waits, then call: ${call({ action: "status", import: summary.id })}. Or map them yourself: ${call({ action: "test_profile", import: summary.id, profile_json: "…" })}, then confirm. No profile of the user's reads it; Gousset's library has ready-made ones, none the user's until taken: ${call({ action: "library" })}, and which would read it: ${call({ action: "profiles", import: summary.id })}.`;
  }

  const names = accounts.map((each) => each.name);
  const example = names[0] ?? "Current account";

  return [
    `${summary.fileName} waits for its account: the file does not say which of the user's accounts it is.`,
    names.length === 0
      ? "The user has no open account yet: one must be added in Gousset first."
      : `The user's accounts: ${names.join(", ")}.`,
    viaFileUpload
      ? `Send it again through a new file upload naming the account (create_upload with file_name, size and account: "${example}"), or choose the account on Gousset's import screen, where this import waits.`
      : `Upload it again naming the account, as ${call({ action: "upload", file_name: summary.fileName, content: "…", account: example })}, or choose the account on Gousset's import screen, where this import waits.`,
    `Import id: ${summary.id}`,
  ].join("\n");
}

function doneText(summary: ImportSummary): string {
  const readWith = summary.profile === null ? "" : ` with ${clip(summary.profile, 100)}`;

  return [
    `Imported ${summary.fileName} into ${accountName(summary)}, ${period(summary)}.`,
    summary.reads === "operations" ? `Read as a broker's operations${readWith}.` : "",
    `${counts(summary)}.`,
    summary.linesHeld > 0
      ? "The lines held wait for the user's review: they count only once confirmed."
      : "",
    balanceText(summary),
    ibanText(summary),
    `Import id: ${summary.id} (to undo it: ${call({ action: "undo", import: summary.id })})`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function sameFileText(started: Started): string {
  return started.sameFile === null
    ? ""
    : `This same file was already imported, as ${started.sameFile.fileName} on ${started.sameFile.importedAt.slice(0, 10)}: nothing is added twice.\n\n`;
}

const IMPORT_NOT_FOUND = (importId: string) =>
  refuse(
    `The user has no import with the id ${clip(importId, 60)}. List the imports to find its id.`,
    { action: "list" },
  );

/** The database did not answer: no refusal, the call fails as an error on Gousset's side. */
const failure = <Failed>(failed: Failed) => Effect.die(failed);

const UNAVAILABLE = () =>
  refuse("Gousset could not start the import just now. Try the same call again in a moment.", {
    action: "list",
  });

/** The account the user named, matched by name in any case, or a refusal naming the accounts. */
function namedAccount(
  owner: string,
  name: string,
  example: Arguments,
): Effect.Effect<string, ToolRefusal, Imports> {
  return Effect.gen(function* () {
    const imports = yield* Imports;
    const accounts = yield* imports.accounts(owner).pipe(Effect.orDie);
    const wanted = name.trim().toLowerCase();
    const matching = accounts.filter((each) => each.name.trim().toLowerCase() === wanted);
    const [only] = matching;
    const names = accounts.map((each) => each.name);

    if (matching.length === 1 && only !== undefined) {
      return only.id;
    }

    if (names.length === 0) {
      return yield* refuse(
        `No account is named ${clip(name, 80)}: the user has no open account yet. Add one in Gousset first, or leave account out when the file names its account (IBAN or number).`,
        example,
      );
    }

    const why =
      matching.length > 1
        ? `Several accounts are named ${clip(name, 80)}: Gousset cannot tell which one is meant.`
        : `No account is named ${clip(name, 80)}.`;

    return yield* refuse(
      `${why} The user's accounts: ${clip(names.join(", "), 1200)}. Name one of them exactly, or leave account out when the file names its account.`,
      { ...example, account: names[0] ?? "Current account" },
    );
  });
}

const decodeBase64 = Schema.decodeUnknownExit(Schema.Uint8ArrayFromBase64);

/** The file's bytes, from exactly one of content and content_base64. */
function bytesOf(input: ImportsInput, fileName: string): Effect.Effect<Uint8Array, ToolRefusal> {
  const example = { action: "upload", file_name: fileName, content: "…" };

  if (input.content !== undefined && input.content_base64 !== undefined) {
    return refuse(
      "Give the file once: content (its text) or content_base64 (its bytes in base64), not both.",
      example,
    );
  }

  if (input.content !== undefined) {
    return Effect.succeed(new TextEncoder().encode(input.content));
  }

  if (input.content_base64 === undefined) {
    return refuse(
      "upload needs the file: content (its text) or content_base64 (its bytes in base64, for a file not in UTF-8).",
      example,
    );
  }

  const decoded = decodeBase64(input.content_base64.replaceAll(/\s/g, ""));

  return Exit.isSuccess(decoded)
    ? Effect.succeed(decoded.value)
    : refuse(
        "content_base64 is not valid base64. Give the file's bytes in base64, or its text in content.",
        example,
      );
}

/** Reads the import again until it no longer runs, for 15 seconds at most. */
function settle(owner: string, summary: ImportSummary) {
  return Effect.gen(function* () {
    const imports = yield* Imports;
    let current = summary;

    for (let poll = 0; poll < SETTLE_POLLS && STILL_RUNNING.has(current.status); poll += 1) {
      yield* Effect.sleep(POLL);
      current = yield* imports.show(owner, summary.id);
    }

    return current;
  });
}

/**
 * What an import's answer says first of the user's copies of library profiles (#258): those its job
 * brought up to date, then forgotten, said once; the changed ones with a newer version, said until
 * the user chooses. Only a write says it once: a read says it and forgets nothing.
 */
function noticesSaid(owner: string): Effect.Effect<string, never, ImportProfiles> {
  return Effect.gen(function* () {
    const service = yield* ImportProfiles;
    const notices = yield* service.notices(owner);

    yield* service.acknowledge(
      owner,
      notices.updated.map((each) => each.id),
    );

    return noticesText(notices)
      .map((line) => `${line}\n`)
      .join("");
  }).pipe(Effect.catchTag("QueryFailed", failure));
}

function settledText(
  owner: string,
  started: Started,
  summary: ImportSummary,
  viaFileUpload: boolean,
): Effect.Effect<string, never, Imports | ImportProfiles> {
  return Effect.gen(function* () {
    const notice = `${yield* noticesSaid(owner)}${sameFileText(started)}`;

    switch (summary.status) {
      case "done": {
        return `${notice}${doneText(summary)}`;
      }

      case "waiting": {
        const imports = yield* Imports;

        const accounts =
          summary.waitingFor === "account" ? yield* imports.accounts(owner).pipe(Effect.orDie) : [];

        return `${notice}${waitingText(summary, accounts, viaFileUpload)}`;
      }

      case "failed": {
        return `${notice}The import of ${summary.fileName} failed. ${failureText(summary.errorCode)}\nImport id: ${summary.id}`;
      }

      case "queued":
      case "reading":
      case "saving":
      case "undone": {
        return `${notice}The import of ${summary.fileName} is still running (${stepOf(summary)}). Follow it with: ${call({ action: "status", import: summary.id })}`;
      }
    }
  });
}

function upload(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const fileName = input.file_name;

    if (fileName === undefined || fileName.trim() === "") {
      return yield* refuse(
        "upload needs file_name: the file's name with its extension, which tells its format.",
        { action: "upload", file_name: "october.ofx", content: "…" },
      );
    }

    const content = yield* bytesOf(input, fileName);

    const accountId =
      input.account === undefined
        ? null
        : yield* namedAccount(owner, input.account, {
            action: "upload",
            file_name: fileName,
            content: "…",
          });

    const format: ImportFormat | null = input.format ?? null;
    const imports = yield* Imports;
    const started = yield* imports.start(owner, { fileName, content, format, accountId });
    const settled = yield* settle(owner, started.started);

    return yield* settledText(owner, started, settled, false);
  }).pipe(
    Effect.catchTags({
      EmptyFile: () =>
        refuse("The file is empty: give its whole content.", {
          action: "upload",
          file_name: "october.ofx",
          content: "…",
        }),
      FileTooLarge: (tooLarge) =>
        refuse(
          `The file is ${(tooLarge.bytes / 1024 / 1024).toFixed(1)} MB; an import takes ${tooLarge.limit / 1024 / 1024} MB at most. Export a shorter period from the bank and upload that.`,
          { action: "upload", file_name: "october.ofx", content: "…" },
        ),
      UnknownFormat: () =>
        refuse(
          `Gousset cannot tell this file's format from its name or content. Name it with format: one of ${FORMATS.join(", ")}.`,
          {
            action: "upload",
            file_name: input.file_name ?? "statement.xml",
            content: "…",
            format: "camt053",
          },
        ),
      AccountNotFound: () =>
        refuse("This account is no longer the user's. List their accounts again and name one.", {
          action: "upload",
          file_name: input.file_name ?? "statement.xml",
          content: "…",
          account: "Current account",
        }),
      ImportUnavailable: UNAVAILABLE,
      ImportNotFound: (missing) => IMPORT_NOT_FOUND(missing.importId),
      QueryFailed: failure,
    }),
  );
}

/** Where the upload route serves (apps/web): the app's own address, then a file upload's token. */
const UPLOAD_PATH = "/api/import-uploads/";

const CREATE_EXAMPLE = { action: "create_upload", file_name: "statement.ofx", size: 1_048_576 };

/** A word of a shell command, quoted whole. */
const quoted = (word: string) => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/** The command that sends a file, or one numbered part of it, to an upload address. */
function curlOf(path: string, address: string, part: number | null): string {
  const numbered = part === null ? "" : ` -F part=${part}`;

  return `curl -sS${numbered} -F ${quoted(`file=@${path}`)} ${address}`;
}

function createdText(created: CreatedUpload, origin: string): string {
  const address = `${origin}${UPLOAD_PATH}${created.token}`;
  const name = clip(created.fileName, 100);

  const head = [
    `File upload made for ${name}: ${created.size} bytes, in ${created.parts === 1 ? "one part" : `${created.parts} parts`}, until ${created.expiresAt} (${UPLOAD_MINUTES} minutes). Its address works for this file only and is a secret: write it nowhere but the command.`,
  ];

  const send =
    created.parts === 1
      ? [
          "Send the file from a shell in its folder, as it is (not converted, not compressed):",
          curlOf(created.fileName, address, null),
        ]
      : [
          `Send it in ${created.parts} parts, in order, each with its number: together they are the file as it is, ${created.size} bytes. Split it, for example, with: split -n ${created.parts} -d -a 2 ${quoted(created.fileName)} ${quoted(`${created.fileName}.part`)}`,
          ...Array.from({ length: created.parts }, (_, index) =>
            curlOf(`${created.fileName}.part${String(index).padStart(2, "0")}`, address, index + 1),
          ),
        ];

  return [
    ...head,
    ...send,
    `Each part's answer says what arrived. Then import it: ${call({ action: "upload", file_upload: created.id })}`,
    `File upload id: ${created.id}`,
  ].join("\n");
}

function createUpload(input: ImportsInput, caller: Caller) {
  const owner = caller.userId;
  const { grantId, origin } = caller;

  return Effect.gen(function* () {
    const fileName = input.file_name?.trim().slice(0, 255) ?? "";

    if (fileName === "") {
      return yield* refuse(
        "create_upload needs file_name: the file's name with its extension, which tells its format.",
        CREATE_EXAMPLE,
      );
    }

    if (input.size === undefined) {
      return yield* refuse(
        "create_upload needs size: the file's exact size in bytes, as wc -c < statement.ofx prints it.",
        { ...CREATE_EXAMPLE, file_name: fileName },
      );
    }

    if (input.content !== undefined || input.content_base64 !== undefined) {
      return yield* refuse(
        "create_upload takes no content: the file goes to the address it answers. To give the file's text in the call itself, use upload.",
        { ...CREATE_EXAMPLE, file_name: fileName, size: input.size },
      );
    }

    // The door gives both to every call; a caller without them never made a grant.
    if (grantId === undefined || origin === undefined) {
      return yield* refuse(
        "This connection cannot make a file upload: connect Gousset again through its consent page.",
        { action: "list" },
      );
    }

    const accountId =
      input.account === undefined
        ? null
        : yield* namedAccount(owner, input.account, {
            ...CREATE_EXAMPLE,
            file_name: fileName,
            size: input.size,
          });

    const imports = yield* Imports;

    const created = yield* imports.createUpload(owner, {
      grantId,
      fileName,
      size: input.size,
      parts: input.parts ?? 1,
      accountId,
      format: input.format ?? null,
    });

    return createdText(created, origin);
  }).pipe(
    Effect.catchTags({
      EmptyFile: () =>
        refuse(
          "size is 0: an empty file imports nothing. Give the file's size in bytes.",
          CREATE_EXAMPLE,
        ),
      FileTooLarge: (tooLarge) =>
        refuse(
          `The file is ${(tooLarge.bytes / 1024 / 1024).toFixed(1)} MB; an import takes ${tooLarge.limit / 1024 / 1024} MB at most. Export a shorter period from the bank and upload that.`,
          CREATE_EXAMPLE,
        ),
      TooManyParts: (tooMany) =>
        refuse(
          `parts goes from 1 to ${tooMany.limit}, never more parts than bytes. Most files go in one part: leave parts out.`,
          CREATE_EXAMPLE,
        ),
      TooManyFileUploads: (tooMany) =>
        refuse(
          `The user has ${tooMany.limit} file uploads waiting already, the most at once. Import them (upload with their file_upload) or let them expire, ${UPLOAD_MINUTES} minutes after they were made; then make this one.`,
          { action: "upload", file_upload: "<a file upload's id>" },
        ),
      AccountNotFound: () =>
        refuse("This account is no longer the user's. List their accounts again and name one.", {
          ...CREATE_EXAMPLE,
          account: "Current account",
        }),
      QueryFailed: failure,
    }),
  );
}

/** Imports the file sent to a file upload, as upload imports a file given in the call. */
function uploadFile(input: ImportsInput, caller: Caller, id: string) {
  const owner = caller.userId;
  const again = { action: "upload", file_upload: id };

  return Effect.gen(function* () {
    if (input.content !== undefined || input.content_base64 !== undefined) {
      return yield* refuse(
        "Give the file once: file_upload (a file sent to its address) or content, not both.",
        again,
      );
    }

    const accountId =
      input.account === undefined ? null : yield* namedAccount(owner, input.account, again);

    const imports = yield* Imports;

    const started = yield* imports.startUpload(owner, id, caller.grantId ?? "", {
      format: input.format ?? null,
      accountId,
    });

    const settled = yield* settle(owner, started.started);

    return yield* settledText(owner, started, settled, true);
  }).pipe(
    Effect.catchTags({
      FileUploadNotFound: () =>
        refuse(
          `No file upload ${clip(id, 60)} waits for this connection: it was imported already (a file upload is imported once), it expired and was deleted, or another connection made it. Make a new one and send the file again.`,
          CREATE_EXAMPLE,
        ),
      FileUploadExpired: (expired) =>
        refuse(
          `This file upload expired at ${expired.expiresAt}, before it was imported. Make a new one and send the file again.`,
          CREATE_EXAMPLE,
        ),
      FileUploadIncomplete: (incomplete) =>
        refuse(
          `The file has not all arrived: ${incomplete.partsReceived} of ${incomplete.parts} part(s), ${incomplete.bytesReceived} of ${incomplete.size} bytes. Send the rest to the address create_upload gave, then call upload again.`,
          { action: "status", file_upload: id },
        ),
      UnknownFormat: () =>
        refuse(
          `Gousset cannot tell this file's format from its name or content. Name it with format: one of ${FORMATS.join(", ")}. The file upload waits until it expires.`,
          { ...again, format: "camt053" },
        ),
      AccountNotFound: () =>
        refuse("This account is no longer the user's. List their accounts again and name one.", {
          ...again,
          account: "Current account",
        }),
      // The file upload was used: the import holding its file exists, failed.
      ImportUnavailable: () =>
        refuse(
          "Gousset kept the file but could not start its import just now: the import is listed as failed, and the file upload is used. Find it with list; the user runs it again on Gousset's import screen, or make a new file upload and send the file again.",
          { action: "list" },
        ),
      ImportNotFound: (missing) => IMPORT_NOT_FOUND(missing.importId),
      QueryFailed: failure,
    }),
  );
}

/** One file upload, as status answers it. */
function fileUploadText(status: FileUploadStatus): string {
  const name = clip(status.fileName, 100);

  switch (status.state) {
    case "pending": {
      return [
        `${name}: pending, ${status.partsReceived} of ${status.parts} part(s) received (${status.bytesReceived} of ${status.size} bytes), until ${status.expiresAt}.`,
        status.parts === 1
          ? "Send the file to the address create_upload gave."
          : `Send part ${status.partsReceived + 1} next to the address create_upload gave.`,
        `File upload id: ${status.id}`,
      ].join("\n");
    }

    case "uploaded": {
      return `${name}: uploaded, whole (${status.size} bytes), until ${status.expiresAt}. Import it: ${call({ action: "upload", file_upload: status.id })}`;
    }

    case "expired": {
      return `${name}: expired at ${status.expiresAt}, before it was imported. Make a new file upload and send the file again: ${call({ action: "create_upload", file_name: status.fileName, size: status.size })}`;
    }
  }
}

function fileUploadStatus(owner: string, id: string) {
  return Effect.gen(function* () {
    const imports = yield* Imports;

    return fileUploadText(yield* imports.uploadStatus(owner, id));
  }).pipe(
    Effect.catchTags({
      FileUploadNotFound: () =>
        refuse(
          `The user has no file upload ${clip(id, 60)} waiting: it was imported (then list shows its import), or it expired and was deleted.`,
          { action: "list" },
        ),
      QueryFailed: failure,
    }),
  );
}

function needImport(action: "status" | "undo") {
  return refuse(`${action} needs import: the import's id, as upload and list give it.`, {
    action,
    import: "<an id from list>",
  });
}

function listText(page: ImportPage): string {
  if (page.imports.length === 0) {
    return "No imports here: the user has imported no statement yet (or none older).";
  }

  const lines = page.imports.map(
    (each) =>
      `- ${clip(each.fileName, 100)}, ${clip(accountName(each), 60)}, ${period(each)}, ${each.status}, imported ${each.createdAt.slice(0, 10)}: ${each.linesRead} read, ${each.linesAdded} added, ${each.linesDuplicate} duplicates, ${each.linesHeld} held. Id: ${each.id}`,
  );

  const next =
    page.next === null
      ? "These are all of them."
      : `Older imports: ${call({ action: "list", before: page.next })}`;

  return [`Imports, newest first:`, ...lines, "", next].join("\n");
}

/** How many months the list's first page counts one by one; the earlier ones are summed. */
const MONTHS_SAID = 24;

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

/** One account's line: how far it is imported, as the import screen's column says it (#510). */
function importedToText(each: AccountImportedTo): string {
  switch (each.asks) {
    case "schedule":
      return `- ${clip(each.name, 60)}: kept by its schedule, asks for no statement.`;
    case "hand":
      return `- ${clip(each.name, 60)}: kept by hand, asks for no statement.`;
    case "statements": {
      const reach =
        each.importedTo === null ? "nothing imported yet" : `imported to ${each.importedTo}`;

      return `- ${clip(each.name, 60)}: ${reach}${each.behind ? ", behind" : ""}.`;
    }
  }
}

/**
 * What the import screen shows first (#510), before the list's first page: how far each account is
 * imported, those behind first; the files waiting for the user; the files and new lines by month.
 */
function historyText(history: ImportHistory): string {
  const accounts =
    history.accounts.length === 0
      ? []
      : [
          "Accounts, how far each is imported, those behind first:",
          ...history.accounts.map(importedToText),
        ];

  const closed = history.closed.map(
    (each) => `${clip(each.name, 60)}, closed ${each.closedOn}, asks for nothing more.`,
  );

  const waiting =
    history.waiting.length === 0
      ? []
      : [
          `Waiting for the user: ${plural(history.waiting.length, "file", "files")}: ${history.waiting
            .map((each) => clip(each.fileName, 100))
            .join(", ")}.`,
        ];

  const said = history.months.slice(0, MONTHS_SAID);
  const earlier = history.months.slice(MONTHS_SAID);

  const months = said.map(
    (each) =>
      `${each.month}: ${plural(each.files, "file", "files")}, ${plural(each.linesAdded, "new line", "new lines")}`,
  );

  const first = earlier.at(-1);

  if (first !== undefined) {
    const files = earlier.reduce((sum, each) => sum + each.files, 0);

    months.push(`earlier, from ${first.month}: ${plural(files, "file", "files")}`);
  }

  const byMonth = months.length === 0 ? [] : [`Imported by month: ${months.join("; ")}.`];

  return [...accounts, ...closed, ...waiting, ...byMonth].join("\n");
}

/** An ISIN given, as a result writes it: `"A FUND": XX0000000002`. */
const givenText = (answer: SecurityNameAnswer) => `"${clip(answer.name, 200)}": ${answer.isin}`;

const changeCall = (name: string) =>
  `imports ${JSON.stringify({ action: "change_isins", isins: [{ name, isin: "<its ISIN>" }] })}`;

const forgetCall = (name: string) => call({ action: "forget_isin", name });

/** The ISINs an undone import's securities were given (#472): they stay, and where to change them. */
function keptText(answers: ReadonlyArray<SecurityNameAnswer>): string {
  const name = answers[0]?.name ?? "";

  return `The ISINs given with it stay: ${answers.map(givenText).join("; ")}. To change one: ${changeCall(name)}; to forget one: ${forgetCall(name)}; or in Gousset's Settings, Investments.`;
}

/** How many names a page of `security_names` lists: under a result's limit at their longest. */
const NAMES_LISTED = 50;

/** A page of the ISINs given: `answers` are those of the names after `after`, all of them. */
function securityNamesText(
  answers: ReadonlyArray<SecurityNameAnswer>,
  after: string | undefined,
): string {
  if (answers.length === 0) {
    return after === undefined
      ? "No ISIN given for a security's name yet: an import asks for one when a broker's file names a security without it."
      : `No name after "${clip(after, 200)}".`;
  }

  const name = "<a name above>";
  const page = answers.slice(0, NAMES_LISTED);
  // The name the next page starts after, when one remains.
  const next = answers.length > page.length ? page.at(-1) : undefined;

  return [
    "The ISINs the user gave for securities' names: a file naming one is filed under its ISIN, unasked.",
    ...page.map((answer) => `- ${givenText(answer)}`),
    ...(next === undefined
      ? []
      : [`More names: ${call({ action: "security_names", after: next.name })}`]),
    "",
    `To change one: ${changeCall(name)}`,
    `To forget one, so that the next file naming it asks again: ${forgetCall(name)}`,
  ].join("\n");
}

const notAnswered = (name: string) =>
  refuse(
    `No ISIN was given for "${clip(name, 200)}". List the names that have one, and give a name as written there.`,
    { action: "security_names" },
  );

/** What the ISINs replaced leave saved (#472): a file repeating those operations adds them again. */
function repeatableText({ isin, operations }: RepeatableOperations): string {
  return operations === 1
    ? `1 operation saved under ${isin} would be added again by a file repeating it; undo its import and import it again to move it.`
    : `${operations} operations saved under ${isin} would be added again by a file repeating them; undo their import and import it again to move them.`;
}

function listSecurityNames(owner: string, after: string | undefined) {
  return Effect.gen(function* () {
    const imports = yield* Imports;

    return securityNamesText(yield* imports.securityNames(owner, after), after);
  }).pipe(Effect.catchTag("QueryFailed", failure));
}

function changeIsins(input: ImportsInput, owner: string) {
  const example = changeCall("<a name security_names lists>");

  const refuseWith = (message: string) => Effect.fail(new ToolRefusal({ message, example }));

  const isins = input.isins ?? [];

  if (isins.length === 0) {
    return refuseWith(
      "change_isins needs isins: each name as security_names lists it, with its new ISIN.",
    );
  }

  return Effect.gen(function* () {
    const imports = yield* Imports;
    const { changed, repeatable } = yield* imports.changeSecurityNames(owner, isins);

    return [
      `Changed: ${changed.map(givenText).join("; ")}. The next files naming these are filed under them. Operations already saved are not moved.`,
      ...repeatable.map(repeatableText),
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      SecurityNameNotAnswered: (missing) => notAnswered(missing.name),
      InvalidIsin: (invalid) =>
        refuseWith(
          `${clip(invalid.isin, 40)} is no ISIN: two letters, nine letters or digits, and a check digit that holds (ISO 6166). Nothing was changed. Ask the user for it again; never guess one.`,
        ),
      QueryFailed: failure,
    }),
  );
}

function forgetSecurityIsin(input: ImportsInput, owner: string) {
  const { name } = input;

  if (name === undefined) {
    return refuse("forget_isin needs name: the security's name, as security_names lists it.", {
      action: "forget_isin",
      name: "<a name security_names lists>",
    });
  }

  return Effect.gen(function* () {
    const imports = yield* Imports;
    const gone = yield* imports.forgetSecurityName(owner, name);

    return `Forgot ${givenText(gone)}. The next file naming it asks for its ISIN again. Operations already saved are not moved.`;
  }).pipe(
    Effect.catchTags({
      SecurityNameNotAnswered: (missing) => notAnswered(missing.name),
      QueryFailed: failure,
    }),
  );
}

function undoText({
  undone,
  linesRemoved,
  linesGivenBack,
  transfersRemoved,
  laterOverlapping,
  months,
  answersKept,
}: Undone) {
  return [
    `Undid the import of ${undone.fileName} (${accountName(undone)}, ${period(undone)}): ${linesRemoved} lines removed.`,
    linesGivenBack > 0
      ? `${linesGivenBack} lines of other imports count again: they were held as near duplicates of its lines.`
      : "",
    transfersRemoved > 0
      ? `${transfersRemoved} transfers its lines were a side of are undone with them: their other sides are no transfer any more, until paired again.`
      : "",
    laterOverlapping > 0
      ? `${laterOverlapping} later imports of this account overlap its period and skipped some of its lines as duplicates: those lines are gone now. Importing its file again brings them back.`
      : "",
    months.length > 0 ? `Months changed: ${months.join(", ")}.` : "",
    answersKept.length > 0 ? keptText(answersKept) : "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/** How a profile reads a file: `@gousset/import`'s `CsvDefinition`, as core lists it. */
type Definition = NonNullable<ImportProfileEntry["definition"]>;

/** A broker's operations' profile (`OperationsProfile`). */
type OperationsProfile = Extract<Definition, { readonly reads: "operations" }>;

const SEPARATORS = {
  ";": "semicolons",
  ",": "commas",
  "\t": "tabs",
  "|": "pipes",
} satisfies { readonly [separator in Definition["separator"]]: string };

/** How a table is split and its values written, in a few words. */
function tableText(profile: Definition): ReadonlyArray<string> {
  const header = profile.headerRow ? "a header row" : "no header row";

  return [
    `separated by ${SEPARATORS[profile.separator]}`,
    `encoded ${profile.encoding}`,
    profile.skipRows === 0 ? header : `${profile.skipRows} lines skipped above ${header}`,
    `dates ${profile.dateFormat}`,
    profile.decimalMark === "," ? "decimal comma" : "decimal point",
  ];
}

type Place = OperationsProfile["columns"]["amount"];

/** Where a profile finds a column: at its place, or by its name. */
function placeText(place: Place): string {
  if (isPlace(place)) {
    return `column ${place}`;
  }

  return "names" in place
    ? `the column named ${clip(place.names[0] ?? "", 40)}`
    : `the column after ${clip(place.after[0] ?? "", 40)}`;
}

/** How a broker's operations profile reads a file: into an investment account only. */
function operationsText(profile: OperationsProfile): string {
  const { kind, amount } = profile.columns;

  const kinds =
    kind === null
      ? "each row a purchase or a sale by its quantity's sign"
      : `the kind in ${placeText(kind)}, ${profile.kinds.map((each) => `${clip(each.word, 40)} as ${each.kind}`).join(", ")}`;

  return [
    "a broker's operations, into an investment account",
    ...tableText(profile),
    kinds,
    `the amount in ${placeText(amount)}`,
  ].join(", ");
}

/** How a profile reads a file, in a few words: what an agent needs to choose one. */
function readsText(profile: Definition): string {
  if ("reads" in profile) {
    return operationsText(profile);
  }

  if (profile.layout === "paypal-activity") {
    return "PayPal's activity export, its columns found by their names in English or French, the completed rows that moved the balance in the account's currency, a payment in another currency by its conversion; days and amounts read as the file writes them";
  }

  const { amount } = profile.columns;

  const amounts =
    amount.kind === "signed"
      ? `one signed amount in column ${amount.column}`
      : `debit in column ${amount.debit} and credit in column ${amount.credit}`;

  // A CSV declares no period: the user said this bank's export goes up to its day (#264).
  const reach =
    profile.reachesImportDay === true ? ["the export reaching the day it is imported"] : [];

  return [...tableText(profile), amounts, ...reach].join(", ");
}

/** What a copy of a library profile says of its link: its version, a change, a newer version. */
function linkText(entry: ImportProfileEntry): string {
  if (entry.source === "library" || entry.library === null) {
    return "";
  }

  const { key, version, changed, newer } = entry.library;
  const state = changed ? ", changed by the user" : "";
  const onItsOwn = changed ? "" : ", taken on its own at the next import";
  const later = newer === null ? "" : `; the library has a version ${newer}${onItsOwn}`;

  return ` (${clip(key, 60)}, version ${version}${state}${later})`;
}

/** Whose a profile is: the user's, his copy of a library profile, or the library's. */
function whoseText(entry: ImportProfileEntry): string {
  if (entry.source === "library") {
    return "in Gousset's library, not the user's until taken";
  }

  return entry.library === null ? "the user's" : `the user's, from the library${linkText(entry)}`;
}

/** A profile by its name: whose it is, and the institution it reads. */
function profileName(entry: ImportProfileEntry): string {
  const institution = entry.institution === null ? "" : ` (${clip(entry.institution, 60)})`;
  const whose = whoseText(entry);
  const operations = entry.kind === "operations" ? ", for a broker's operations" : "";

  return `${clip(entry.name, 100)}${institution}, ${whose}${operations}`;
}

const PROFILES_OF_IMPORT = call({ action: "profiles", import: "<a CSV import's id>" });

const LIBRARY_CALL = call({ action: "library" });

/**
 * What the library's newer versions did to the user's copies (`ImportProfiles.notices`): those
 * brought up to date, said once, and those he changed, said until he chooses; nothing otherwise.
 */
function noticesText(notices: LibraryNotices): ReadonlyArray<string> {
  const updated = notices.updated.map(
    (each) =>
      `Brought up to date from Gousset's library, never changed by the user: ${clip(each.name, 100)}, from version ${each.from} to ${each.to}.`,
  );

  const newer = notices.newer.map(
    (each) =>
      `Gousset's library has a version ${each.newer} of ${clip(each.name, 100)}, which the user changed after taking version ${each.version}. Take it in place of the changes: ${call({ action: "update_profile", profile: each.name })}; or keep the user's: ${call({ action: "keep_profile", profile: each.name })}.`,
  );

  const said = [...updated, ...newer];

  return said.length === 0 ? [] : [...said, ""];
}

function profilesText(entries: ReadonlyArray<ImportProfileEntry>, notices: LibraryNotices): string {
  const lines = entries.map((entry) =>
    entry.definition === null
      ? `- ${profileName(entry)}: its definition can no longer be read; the user saves it again on Gousset's import screen.`
      : `- ${profileName(entry)}: ${readsText(entry.definition)}.`,
  );

  return [
    ...noticesText(notices),
    lines.length === 0
      ? "The user has no CSV import profile yet."
      : "The user's CSV import profiles. On upload, a CSV file is read with the first profile whose header row it has, or, for PayPal activity and a profile that finds its columns by their names, whose header row names those columns among any others.",
    ...lines,
    "",
    `Which of them read one CSV import's file: ${PROFILES_OF_IMPORT}`,
    `Gousset's library has ready-made profiles, none read until taken: ${LIBRARY_CALL}`,
  ].join("\n");
}

function usedText(found: ProfilesForImport): string {
  if (found.used !== null) {
    return found.used.source === "library"
      ? `This import read its file with ${clip(found.used.name, 100)}, from Gousset's library, without taking it.`
      : `This import read its file with ${clip(found.used.name, 100)}.`;
  }

  return found.status === "done"
    ? "This import names no profile Gousset still has: its columns were detected or confirmed on Gousset's import screen, or the profile it used was deleted since."
    : `No profile has read it yet (it is ${found.status}).`;
}

/** How a profile recognises a file by its header row. */
function headerText(definition: Definition): string {
  if ("reads" in definition) {
    return findsColumnsByName(definition)
      ? "the file's header row names the profile's columns"
      : "its header row is the file's";
  }

  return definition.layout === "paypal-activity"
    ? "the file's header row names PayPal's mandatory columns"
    : "its header row is the file's";
}

function profilesForText(found: ProfilesForImport): string {
  const fileName = clip(found.fileName, 100);

  const lines = found.fitting.map(({ profile, by }) => {
    const { definition } = profile;

    const header = definition === null ? "its header row is the file's" : headerText(definition);

    return `- ${profileName(profile)}: ${by === "header" ? header : "a test read of the file's first lines succeeds"}.`;
  });

  const offered = found.library.map(({ profile, by }) => {
    const { definition } = profile;

    const header = definition === null ? "its header row is the file's" : headerText(definition);
    const key = profile.source === "library" ? profile.key : profile.name;

    return `- ${profileName(profile)}: ${by === "header" ? header : "a test read of the file's first lines succeeds"}. Take it: ${call({ action: "take_profile", profile: key })}`;
  });

  return [
    lines.length === 0
      ? `No profile of the user's reads ${fileName}: Gousset's import screen proposes its columns from the file, and the user can save them as a profile there.`
      : `Profiles that read ${fileName}:\n${lines.join("\n")}`,
    offered.length === 0
      ? `No profile of Gousset's library reads it either: ${LIBRARY_CALL}`
      : `Gousset's library has profiles that would read it:\n${offered.join("\n")}`,
    usedText(found),
  ].join("\n");
}

function profiles(input: ImportsInput, owner: string) {
  const importId = input.import;

  return Effect.gen(function* () {
    const service = yield* ImportProfiles;

    if (importId !== undefined) {
      return profilesForText(yield* service.forImport(owner, importId));
    }

    const notices = yield* service.notices(owner);

    return profilesText(yield* service.list(owner), notices);
  }).pipe(
    Effect.catchTags({
      ImportNotFound: () =>
        refuse(
          `The user has no CSV import with the id ${clip(importId ?? "", 60)}, or its file was removed by an undo. List the imports to find a CSV one's id, or leave import out to list every profile.`,
          { action: "list" },
        ),
      QueryFailed: failure,
    }),
  );
}

const decodeProfile = Schema.decodeUnknownExit(Schema.fromJsonString(CsvDefinition));

/** How much of a profile's decoding error a refusal quotes: enough to say what is wrong. */
const PROBLEM_LENGTH = 900;

const TEST_EXAMPLE = {
  action: "test_profile",
  import: "<the waiting import's id>",
  profile_json: PROFILE_EXAMPLE,
};

/** The profile `profile_json` writes, decoded as a profile file is, or why it is none. */
function writtenProfile(
  input: ImportsInput,
  action: string,
): Effect.Effect<CsvDefinition, ToolRefusal> {
  if (input.profile_json === undefined) {
    return refuse(
      `${action} needs profile_json: the profile, as the JSON text of a profile file.`,
      TEST_EXAMPLE,
    );
  }

  const decoded = decodeProfile(input.profile_json);

  if (Exit.isSuccess(decoded)) {
    return Effect.succeed(decoded.value);
  }

  const issue = Cause.squash(decoded.cause);
  const problem = issue instanceof Error ? issue.message : "It holds no profile Gousset reads.";

  return refuse(
    `profile_json is no profile Gousset reads: ${clip(problem, PROBLEM_LENGTH)} Write it as the example does.`,
    TEST_EXAMPLE,
  );
}

/** The CSV import a profile action reads, by its id, or a refusal saying to give it. */
function waitingImport(input: ImportsInput, action: string): Effect.Effect<string, ToolRefusal> {
  return input.import === undefined
    ? refuse(`${action} needs import: the id of the CSV import waiting for its columns.`, {
        ...TEST_EXAMPLE,
        action,
      })
    : Effect.succeed(input.import);
}

/** Minor units as a decimal number in `currency`, or in ten-thousandths before an account. */
function amountOf(minor: number, currency: string | null): string {
  const digits = currency === null ? 4 : minorDigits(currency);
  const text = String(Math.abs(minor)).padStart(digits + 1, "0");
  const whole = text.slice(0, text.length - digits);
  const fraction = digits === 0 ? "" : `.${text.slice(text.length - digits)}`;

  return `${minor < 0 ? "-" : ""}${whole}${fraction}${currency === null ? "" : ` ${currency}`}`;
}

/** Why a test read refused the file, at its line and column. */
function refusalText(refusal: CsvReadRefusal): string {
  const where = [
    refusal.line === null ? "" : `line ${refusal.line}`,
    refusal.column === null ? "" : `column ${refusal.column}`,
    refusal.field === null ? "" : `field ${refusal.field}`,
    refusal.text === null ? "" : `value ${JSON.stringify(clip(refusal.text, 40))}`,
  ]
    .filter((part) => part !== "")
    .join(", ");

  return `The profile does not read this file: ${refusal.error}${where === "" ? "" : ` at ${where}`}. A kind word it does not list, a column at the wrong place or a format (date, decimal mark, separator, encoding, lines to skip) the file does not write gives this. Fix profile_json and test again.`;
}

/** The file's columns, as the profile splits its header row, numbered as profiles count them. */
function columnsText(preview: CsvPreview): string {
  const [first = []] = preview.rows;

  const named = first
    .slice(0, 40)
    .map((cell, index) => `${index + 1} ${JSON.stringify(clip(cell, 40))}`)
    .join(", ");

  return named === "" ? "The file shows no row with these settings." : `First row: ${named}.`;
}

/** A test read of a waiting import's file with a profile, as the import screen shows it. */
function testText(preview: CsvPreview): string {
  if ("refused" in preview.read) {
    return [columnsText(preview), refusalText(preview.read.refused)].join("\n");
  }

  const lines = preview.read.lines.map(
    (line) =>
      `- ${line.bookedOn}${line.kind === null ? "" : `, ${line.kind}`}, ${clip(line.label, 60)}, ${amountOf(line.amountMinor, preview.currency)}`,
  );

  return [
    columnsText(preview),
    `The profile reads the file's first lines${preview.currency === null ? " (no account yet: amounts in ten-thousandths)" : ""}:`,
    ...lines,
    "Keep it with save_profile, or import the file with it with confirm.",
  ].join("\n");
}

/** The test read of a waiting CSV import's file with a profile (`Imports.csvPreview`). */
const previewWith = (owner: string, importId: string, definition: CsvDefinition) =>
  Effect.gen(function* () {
    const imports = yield* Imports;

    return yield* imports.csvPreview(owner, importId, definition);
  }).pipe(
    Effect.catchTags({
      ImportNotFound: () =>
        refuse(
          `The user has no CSV import with the id ${clip(importId, 60)}, or its file was removed by an undo. List the imports to find the one waiting for its columns.`,
          { action: "list" },
        ),
      QueryFailed: failure,
    }),
  );

/** The profile read must succeed before it is kept or imported with, as on the import screen. */
function readsFile(preview: CsvPreview, importId: string): Effect.Effect<void, ToolRefusal> {
  return "refused" in preview.read
    ? refuse(refusalText(preview.read.refused), { ...TEST_EXAMPLE, import: importId })
    : Effect.void;
}

function testProfile(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const importId = yield* waitingImport(input, "test_profile");
    const definition = yield* writtenProfile(input, "test_profile");

    return testText(yield* previewWith(owner, importId, definition));
  });
}

function saveProfile(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const importId = yield* waitingImport(input, "save_profile");
    const definition = yield* writtenProfile(input, "save_profile");
    const preview = yield* previewWith(owner, importId, definition);

    yield* readsFile(preview, importId);

    const service = yield* ImportProfiles;

    const saved = yield* service.save(owner, {
      name: input.name ?? "",
      institution: null,
      definition,
      header: preview.header,
      fromLibrary: input.profile ?? null,
    });

    const linked =
      saved.source === "stored" && saved.library !== null
        ? `, a copy of the library's ${clip(saved.library.key, 60)} (version ${saved.library.version}${saved.library.changed ? ", changed" : ""})`
        : "";

    return [
      `Saved ${clip(saved.name, 100)} as the user's profile${saved.kind === "operations" ? ", for a broker's operations" : ""}${linked}: a file with the same header row is read with it on upload.`,
      `Import the waiting file with it: ${call({ action: "confirm", import: importId, profile: saved.name })}`,
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      ProfileNameMissing: () =>
        refuse("save_profile needs name: the profile's name, as the user will see it.", {
          ...TEST_EXAMPLE,
          action: "save_profile",
          name: "Broker's operations",
        }),
      ProfileTooLong: (tooLong) =>
        refuse(
          `The profile's ${tooLong.field} is longer than ${tooLong.limit} characters: give a shorter one.`,
          { ...TEST_EXAMPLE, action: "save_profile", name: "Broker's operations" },
        ),
      TooManyProfiles: (tooMany) =>
        refuse(
          `The user keeps ${tooMany.limit} profiles, the most: one must be deleted on Gousset's import screen first. Meanwhile, import the file with profile_json: confirm needs no saved profile.`,
          { ...TEST_EXAMPLE, action: "confirm" },
        ),
      ProfileNotFound: (missing) =>
        refuse(
          `Gousset's library has no profile ${clip(missing.profile, 80)}: give in profile the key of the library profile this one started from, as library lists it, or leave profile out.`,
          { action: "library" },
        ),
      QueryFailed: failure,
    }),
  );
}

/** A library profile's line: name, key, version, checked or guessed, what it reads. */
function libraryLine(entry: LibraryEntry): string {
  const reads = entry.kind === "operations" ? "a broker's operations" : "an account's statement";

  const copies =
    entry.copies === 0
      ? ""
      : `, ${entry.copies === 1 ? "one profile" : `${entry.copies} profiles`} of the user's a copy of it`;

  return `- ${clip(entry.name, 100)} (${entry.key}), version ${entry.version}, ${entry.checked ? "checked on a real export" : "guessed"}, ${reads}${copies}: ${clip(entry.description, 600)}`;
}

function libraryText(entries: ReadonlyArray<LibraryEntry>, notices: LibraryNotices): string {
  return [
    ...noticesText(notices),
    "Gousset's library of import profiles: ready-made, offered to nobody by default, none read until the user takes it (a copy into the user's profiles, which keeps its key and version).",
    ...entries.map(libraryLine),
    "",
    `One whole, with its profile file: ${call({ action: "library", profile: "fr-debit-credit" })}`,
    `Take one as the user's: ${call({ action: "take_profile", profile: "fr-debit-credit" })}; or adapt it to a waiting file: test_profile with its file as profile_json, then save_profile with the same profile_json and its key in profile.`,
  ].join("\n");
}

/** The library profile named by `name`: by its key, or its name in any case. */
function libraryNamed(
  entries: ReadonlyArray<LibraryEntry>,
  name: string,
): LibraryEntry | undefined {
  const wanted = name.trim().toLowerCase();

  return entries.find(
    (entry) => entry.key === wanted || entry.name.trim().toLowerCase() === wanted,
  );
}

const NOT_IN_LIBRARY = (name: string, entries: ReadonlyArray<LibraryEntry>) =>
  refuse(
    `Gousset's library has no profile ${clip(name, 80)}.${entries.length === 0 ? " List it to find its keys." : ` Its profiles' keys: ${entries.map((entry) => entry.key).join(", ")}.`}`,
    { action: "library" },
  );

function library(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const service = yield* ImportProfiles;
    const entries = yield* service.library(owner);

    if (input.profile === undefined) {
      return libraryText(entries, yield* service.notices(owner));
    }

    const found = libraryNamed(entries, input.profile);

    if (found === undefined) {
      return yield* NOT_IN_LIBRARY(input.profile, entries);
    }

    const file = yield* service.exportFile(owner, { kind: "library", key: found.key });

    const header =
      found.header === null
        ? "It finds its columns by their names: it recognises any file whose header row names them."
        : `It recognises the files whose header row is: ${clip(found.header, 600)}`;

    return [
      libraryLine(found),
      found.definition === null ? "" : `It reads: ${readsText(found.definition)}.`,
      header,
      `Take it as the user's: ${call({ action: "take_profile", profile: found.key })}`,
      `Or adapt it: test_profile on a waiting import with this file as profile_json, then save_profile with the same profile_json and "profile":"${found.key}", which keeps the link to the library.`,
      "Its profile file:",
      file.content,
    ]
      .filter((line) => line !== "")
      .join("\n");
  }).pipe(
    Effect.catchTags({
      ProfileNotFound: () => NOT_IN_LIBRARY(input.profile ?? "", []),
      ProfileUnreadable: () => NOT_IN_LIBRARY(input.profile ?? "", []),
      QueryFailed: failure,
    }),
  );
}

function takeProfile(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const service = yield* ImportProfiles;
    const entries = yield* service.library(owner);

    if (input.profile === undefined) {
      return yield* refuse("take_profile needs profile: the key or name of a library profile.", {
        action: "take_profile",
        profile: "fr-debit-credit",
      });
    }

    const found = libraryNamed(entries, input.profile);

    if (found === undefined) {
      return yield* NOT_IN_LIBRARY(input.profile, entries);
    }

    const taken = yield* service.take(owner, found.key);

    return [
      `Took ${clip(taken.name, 100)} from Gousset's library (version ${found.version}): it is now one of the user's profiles, and the next file it recognises is read with it on upload. Never changed, it takes the library's newer versions on its own.`,
      `Import a CSV waiting for its columns with it: ${call({ action: "confirm", import: "<the waiting import's id>", profile: taken.name })}`,
    ].join("\n");
  }).pipe(
    Effect.catchTags({
      ProfileNotFound: (missing) => NOT_IN_LIBRARY(missing.profile, []),
      ProfileNameMissing: () => NOT_IN_LIBRARY(input.profile ?? "", []),
      ProfileTooLong: () => NOT_IN_LIBRARY(input.profile ?? "", []),
      TooManyProfiles: (tooMany) =>
        refuse(
          `The user keeps ${tooMany.limit} profiles, the most: one must be deleted on Gousset's import screen first. Meanwhile, import a waiting file with the library profile's file as profile_json: confirm needs no saved profile.`,
          { action: "library", profile: input.profile ?? "fr-debit-credit" },
        ),
      QueryFailed: failure,
    }),
  );
}

/** update_profile and keep_profile: the user's copy, by its name, and what is done with it. */
function chooseVersion(input: ImportsInput, owner: string, keep: boolean) {
  const action = keep ? "keep_profile" : "update_profile";

  return Effect.gen(function* () {
    const service = yield* ImportProfiles;

    if (input.profile === undefined) {
      return yield* refuse(`${action} needs profile: the name of the user's copy.`, {
        action,
        profile: "Fortuneo: history of operations",
      });
    }

    const entries = yield* service.list(owner);
    const wanted = input.profile.trim().toLowerCase();

    const found = entries.find(
      (entry) => entry.source === "stored" && entry.name.trim().toLowerCase() === wanted,
    );

    if (found === undefined || found.source !== "stored" || found.library === null) {
      const copies = entries.flatMap((entry) =>
        entry.source === "stored" && entry.library !== null ? [entry.name] : [],
      );

      return yield* refuse(
        `The user has no copy of a library profile named ${clip(input.profile, 80)}. Their profiles taken from the library: ${copies.length === 0 ? "none" : clip(copies.join(", "), 1000)}.`,
        { action: "profiles" },
      );
    }

    const { newer } = found.library;

    if (newer === null) {
      return `${clip(found.name, 100)} has no newer version in Gousset's library to take or to keep its own over: nothing was done.`;
    }

    if (keep) {
      yield* service.keepOwn(owner, found.id);

      return `Kept ${clip(found.name, 100)} as the user changed it: Gousset no longer says the library's version ${newer} is newer (a later version is said again).`;
    }

    yield* service.takeNewer(owner, found.id);

    return `${clip(found.name, 100)} now reads as the library's version ${newer}: the user's changes to it are replaced. Imports made with it keep what they read.`;
  }).pipe(
    Effect.catchTags({
      ProfileNotFound: () =>
        refuse("This profile is no longer the user's.", { action: "profiles" }),
      QueryFailed: failure,
    }),
  );
}

/** The profile `confirm` reads with: one the user has, by its name, or one written for it. */
function confirmedProfile(
  input: ImportsInput,
  owner: string,
): Effect.Effect<
  { readonly definition: CsvDefinition; readonly choice: ProfileChoice | null },
  ToolRefusal,
  ImportProfiles
> {
  return Effect.gen(function* () {
    if (input.profile === undefined) {
      return { definition: yield* writtenProfile(input, "confirm"), choice: null };
    }

    if (input.profile_json !== undefined) {
      return yield* refuse("Give one profile: profile (a profile's name) or profile_json.", {
        action: "confirm",
        import: input.import ?? "<the waiting import's id>",
        profile: input.profile,
      });
    }

    const service = yield* ImportProfiles;
    const entries = yield* service.list(owner).pipe(Effect.catchTag("QueryFailed", failure));
    const wanted = input.profile.trim().toLowerCase();
    const found = entries.find((entry) => entry.name.trim().toLowerCase() === wanted);

    if (found === undefined || found.definition === null) {
      return yield* refuse(
        `The user has no profile named ${clip(input.profile, 80)} that still reads. Their profiles: ${clip(entries.map((entry) => entry.name).join(", "), 1000)}.`,
        { action: "profiles" },
      );
    }

    return {
      definition: found.definition,
      choice:
        found.source === "stored"
          ? { kind: "stored", id: found.id }
          : { kind: "library", key: found.key },
    };
  });
}

function confirm(input: ImportsInput, owner: string) {
  return Effect.gen(function* () {
    const importId = yield* waitingImport(input, "confirm");
    const { definition, choice } = yield* confirmedProfile(input, owner);

    yield* readsFile(yield* previewWith(owner, importId, definition), importId);

    const accountId =
      input.account === undefined
        ? null
        : yield* namedAccount(owner, input.account, { action: "confirm", import: importId });

    const imports = yield* Imports;

    const resumed = yield* imports.resume(owner, importId, {
      accountId,
      csvProfile: choice === null ? definition : null,
      profile: choice,
    });

    const settled = yield* settle(owner, resumed);

    return yield* settledText(owner, { started: resumed, sameFile: null }, settled, false);
  }).pipe(
    Effect.catchTags({
      ImportNotFound: (missing) => IMPORT_NOT_FOUND(missing.importId),
      ImportBusy: (busy) =>
        refuse(
          `This import is ${busy.status}: only one waiting for its columns or its account, or one that failed, is read again. Follow it with status.`,
          { action: "status", import: busy.importId },
        ),
      AccountNotFound: () =>
        refuse("This account is no longer the user's. List their accounts again and name one.", {
          action: "confirm",
          import: input.import ?? "",
          account: "Current account",
        }),
      ProfileNotFound: () =>
        refuse("This profile is no longer the user's.", { action: "profiles" }),
      ProfileUnreadable: () =>
        refuse("This profile no longer reads: write it again with profile_json.", TEST_EXAMPLE),
      ImportUnavailable: UNAVAILABLE,
      QueryFailed: failure,
    }),
  );
}

/** give_isins: the ISINs the user gives for the names a waiting import asks (#453). */
function giveIsins(input: ImportsInput, owner: string) {
  const example = {
    action: "give_isins",
    import: input.import ?? "<the id of the import waiting for ISINs>",
    isins: [{ name: "<a name the import asks>", isin: "XX0000000002" }],
  };

  const refuseWith = (message: string) =>
    Effect.fail(new ToolRefusal({ message, example: `imports ${JSON.stringify(example)}` }));

  const importId = input.import;
  const isins = input.isins ?? [];

  if (importId === undefined || isins.length === 0) {
    return refuseWith(
      "give_isins needs import (the id of the import waiting for ISINs) and isins: each name the import asks, with its ISIN.",
    );
  }

  return Effect.gen(function* () {
    const imports = yield* Imports;
    const answered = yield* imports.nameSecurities(owner, importId, isins);
    const settled = yield* settle(owner, answered);

    return yield* settledText(owner, { started: answered, sameFile: null }, settled, false);
  }).pipe(
    Effect.catchTags({
      ImportNotFound: (missing) => IMPORT_NOT_FOUND(missing.importId),
      ImportBusy: (busy) =>
        refuse(
          `This import took no ISIN: it is ${busy.status}, and may have changed meanwhile. Only an import waiting for the ISINs of its securities takes them. Read it again with status.`,
          { action: "status", import: busy.importId },
        ),
      SecurityNameNotAsked: (notAsked) =>
        refuseWith(
          `The import does not ask for ${clip(notAsked.name, 200)}. It asks for: ${clip(notAsked.asked.map((name) => `"${name}"`).join(", "), 1200)}. Give each name as written there.`,
        ),
      InvalidIsin: (invalid) =>
        refuseWith(
          `${clip(invalid.isin, 40)} is no ISIN: two letters, nine letters or digits, and a check digit that holds (ISO 6166). Ask the user for it again; never guess one.`,
        ),
      ProfileNotFound: () =>
        refuse(
          "The profile this import was read with is no longer the user's: confirm it again with a profile, then give the ISINs.",
          { action: "profiles", import: importId },
        ),
      ProfileUnreadable: () =>
        refuse(
          "The profile this import was read with no longer reads: confirm it again with a profile, then give the ISINs.",
          { action: "profiles", import: importId },
        ),
      ImportUnavailable: UNAVAILABLE,
      QueryFailed: failure,
    }),
  );
}

/** The imports family (docs/mcp.md, "Tools"): statements in, without duplicates, and undone. */
export const importsTool = defineTool<
  ImportsInput,
  typeof ImportsInput.Encoded,
  Imports | ImportProfiles
>({
  name: "imports",
  title: "Statement imports",
  description: DESCRIPTION,
  idempotent: false,
  input: ImportsInput,
  example: { action: "list" },
  access: {
    upload: "write",
    create_upload: "write",
    status: "read",
    list: "read",
    undo: "write",
    profiles: "read",
    test_profile: "read",
    save_profile: "write",
    confirm: "write",
    library: "read",
    take_profile: "write",
    update_profile: "write",
    keep_profile: "write",
    give_isins: "write",
    security_names: "read",
    change_isins: "write",
    forget_isin: "write",
  },
  help: {
    actions: {
      upload: {
        line: "imports one file, given in the call or through a file upload, and answers its summary (writes).",
        detail: [
          INTRO_HELP,
          "upload (writes): imports one file. Give file_name and exactly one of content (the file's text) or content_base64 (its bytes, for a file not in UTF-8); or file_upload alone, for a file sent to a file upload. The format is told from the file; name it with format when it is not. The account is recognised from the file (IBAN, number); name it with account, the user's name for it, when the file does not say it (QIF and CSV never do). It waits up to 15 seconds and answers the summary: lines read, added, already known (duplicates, never added twice) and held for review as near duplicates. A file imported before adds nothing again, and the answer says so.",
          FILE_UPLOAD_HELP,
          REFUSED_HELP,
          "An OFX, QFX, CAMT.053 or MT940 file names its account (an IBAN or a number): the account named with account keeps it once the import is done, so that the next file naming it needs no account. When another account has the IBAN already, the file is imported all the same, nothing is kept, and the answer says so. accounts show gives what an account is recognised by; accounts edit sets or clears it.",
          'More examples: {"action":"upload","file_name":"export.csv","content":"date;label;amount...","account":"Joint account"}',
          fieldsHelp([
            "file_name",
            "content",
            "content_base64",
            "file_upload",
            "format",
            "account",
          ]),
        ].join("\n\n"),
        example: {
          action: "upload",
          file_name: "october.ofx",
          content: "OFXHEADER:100...",
        },
      },
      create_upload: {
        line: "a file upload's id and address, for a file sent from a shell (writes).",
        detail: [
          "create_upload (writes): for a file you can reach from a shell, larger than a few tens of kilobytes: file_name and size (its exact size in bytes), and account or format when needed; see help.",
          FILE_UPLOAD_HELP,
          `For a file you can reach from a shell, larger than a few tens of kilobytes: its bytes then never pass through the conversation. Give file_name and size (its exact size in bytes), and account or format when needed. It answers a file upload's id and its address, secret and valid ${UPLOAD_MINUTES} minutes. Send the file from your shell, as it is: curl -sS -F 'file=@statement.ofx' <address>. Then call upload with file_upload. A proxy refusing so large a request: declare parts (2 to ${MAX_UPLOAD_PARTS}) and send each part in order, with its number (-F part=1). A file upload is imported once, by this connection only, then deleted; unused, it expires.`,
          fieldsHelp(["file_name", "size", "parts", "format", "account"]),
        ].join("\n\n"),
        example: { action: "create_upload", file_name: "2024-2026.ofx", size: 1_048_576 },
      },
      status: {
        line: "one import's state, step and counts, or whether a file upload arrived (reads).",
        detail: [
          "status (reads): one import's state, step and counts; or, with file_upload, whether the file upload is pending, uploaded or expired.",
          fieldsHelp(["import", "file_upload"]),
        ].join("\n\n"),
        example: { action: "status", import: "<the id that upload or list gave>" },
      },
      list: {
        line: "the imports, newest first, 50 a page (reads).",
        detail: [
          "list (reads): the imports, newest first, 50 a page.",
          INTRO_HELP,
          "The first page starts with what Gousset's import screen shows first: how far each account is imported (an account kept by its lines asks for its statements up to today, and is behind before that; a loan kept by its schedule and an account kept by hand ask for none), the files waiting for the user, and the files imported and their new lines by month, the day imported.",
          fieldsHelp(["before"]),
        ].join("\n\n"),
        example: { action: "list" },
      },
      undo: {
        line: "removes exactly the lines one import added (writes, destructive).",
        detail: [
          "undo (writes, destructive): removes exactly the lines one import added; lines of other imports it held count again.",
          "The ISINs given with an import for securities its file names without one stay: the result names them, and security_names, change_isins and forget_isin read, change and forget them.",
          'More examples: {"action":"undo","import":"<the id that upload or list gave>"}',
          fieldsHelp(["import"]),
        ].join("\n\n"),
        example: { action: "undo", import: "<the id that upload or list gave>" },
      },
      profiles: {
        line: "the CSV import profiles, and how each reads a file (reads).",
        detail: [
          "profiles (reads): the user's CSV import profiles, and how each reads a file. With import (a CSV import's id): those that read its file, and the one it used.",
          "With import (a CSV import's id): those that read its file, the one it used, and the library's profiles that would read it. Of a copy of a library profile it says its version, whether the user changed it and a newer version of the library's; a copy brought up to date by an import is said there until an import's answer or the import screen says it.",
          fieldsHelp(["import"]),
        ].join("\n\n"),
        example: { action: "profiles" },
      },
      test_profile: {
        line: "reads a waiting CSV import's file with a profile you write: its first row and lines as the profile reads them, or where it fails (reads).",
        detail: [
          "test_profile (reads): import (a CSV import waiting for its columns) and profile_json: the file's first row and lines as the profile reads them, or where it fails.",
          "import (a CSV import waiting for its columns) and profile_json. A CSV file no profile of the user's reads can also start from the library: library, then take_profile, or test_profile with its profile file.",
          fieldsHelp(["import", "profile_json"]),
        ].join("\n\n"),
        example: {
          action: "test_profile",
          import: "<the id of the CSV import waiting for its columns>",
          profile_json: STATEMENT_EXAMPLE,
        },
      },
      save_profile: {
        line: "keeps the profile test_profile read as the user's, recognising the next such file (writes).",
        detail: [
          "save_profile (writes): name, profile_json and import, once test_profile reads it: the user's profile, recognising the next such file.",
          "name, profile_json and import, once test_profile reads it; profile: the key of the library profile it started from, to keep the link.",
          fieldsHelp(["name", "import", "profile"]),
          "profile_json: as test_profile's (help about profile_json).",
        ].join("\n\n"),
      },
      confirm: {
        line: "imports the waiting file with a profile, once it reads it (writes).",
        detail: [
          "confirm (writes): imports the waiting file with profile (a name) or profile_json, once it reads it; account if it waits for one.",
          "A CSV file no profile reads waits for its columns: map them with test_profile, save_profile and confirm, or on Gousset's import screen.",
          "profile (a name, as profiles lists it) or profile_json; account if the file waits for one.",
          fieldsHelp(["import", "profile"]),
          "profile_json: as test_profile's (help about profile_json).",
        ].join("\n\n"),
        example: {
          action: "confirm",
          import: "<the id of the CSV import waiting for its columns>",
          profile: "<a profile's name, as profiles lists it>",
        },
      },
      library: {
        line: "Gousset's library of ready-made profiles (banks' styles, PayPal, brokers), none read until the user takes one: each one's key, version, checked on a real export or guessed (reads).",
        detail: [
          LIBRARY_LINE_HELP,
          "With profile (a key or name), that one with its profile file. Refused: a key or name the library does not have.",
          fieldsHelp(["profile"]),
        ].join("\n\n"),
        example: { action: "library" },
      },
      take_profile: {
        line: "copies a library profile, by its key or name in profile, into the user's profiles (writes).",
        detail: [
          LIBRARY_LINE_HELP,
          "A copy never changed takes the library's newer versions on its own. Refused: a key or name the library does not have.",
          fieldsHelp(["profile"]),
        ].join("\n\n"),
        example: { action: "take_profile", profile: "fr-debit-credit" },
      },
      update_profile: {
        line: "takes the library's newer version of a copy the user changed, in place of the changes (writes).",
        detail: [LIBRARY_LINE_HELP, fieldsHelp(["profile"])].join("\n\n"),
      },
      keep_profile: {
        line: "keeps the user's changes to a copy of a library profile, and stops saying its newer version (writes).",
        detail: [LIBRARY_LINE_HELP, fieldsHelp(["profile"])].join("\n\n"),
      },
      give_isins: {
        line: "gives the ISINs of the securities a waiting broker's file names without one (writes).",
        detail: [
          "give_isins (writes): import and isins, the ISINs the user gives for the securities a waiting broker's file names without one, as its answer writes the call.",
          "A broker's export may name its securities without their ISIN (Fortuneo's): the import waits, asking once for each name, and the waiting answer writes the call with every name. Ask the user which ISIN each is; never guess one. One or several at a time: each is kept for the user, so that the broker's next file naming it is read alone, and the import runs again once every name is answered, as do the other imports waiting on these names. Refused: an import that asks no ISIN, a name it did not ask (the refusal lists those it asks), an ISIN whose check digit does not hold.",
          fieldsHelp(["import", "isins"]),
        ].join("\n\n"),
        example: {
          action: "give_isins",
          import: "<the id of the import waiting for ISINs>",
          isins: [{ name: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC", isin: "XX0000000002" }],
        },
      },
      security_names: {
        line: "the ISINs the user gave for securities a broker's file names without one (reads).",
        detail: [
          ISIN_LINE_HELP,
          "Each name as compared (upper case, single spaces) with its ISIN: a file naming it is filed under that ISIN, unasked. 50 a page, in the names' order: after, as a page's call writes it, reads on. Also on Gousset's Settings, Investments.",
          fieldsHelp(["after"]),
        ].join("\n\n"),
        example: { action: "security_names" },
      },
      change_isins: {
        line: "gives names already answered another ISIN, as after a mistake (writes).",
        detail: [
          ISIN_LINE_HELP,
          "isins: each name as security_names lists it (any case or spacing) with its new ISIN, all or none. The next files naming it are filed under it. Operations already saved are not moved, and a later file that repeats them would add them again under the new ISIN: the result says how many are saved under the one replaced. To move them, undo the import that brought them, then import its file again (investments edit_operation moves one by hand, but a file repeating it would still add it again). Ask the user for the ISIN; never guess one. Refused: a name no ISIN was given for, an ISIN whose check digit does not hold.",
          fieldsHelp(["isins"]),
        ].join("\n\n"),
        example: {
          action: "change_isins",
          isins: [{ name: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC", isin: "XX0000000002" }],
        },
      },
      forget_isin: {
        line: "forgets the ISIN given for one name: the next file naming it asks again (writes).",
        detail: [
          ISIN_LINE_HELP,
          "name: as security_names lists it (any case or spacing). Operations already saved are not moved. Giving it another ISIN at the next question has change_isins' effect on a file repeating them. Refused: a name no ISIN was given for.",
          fieldsHelp(["name"]),
        ].join("\n\n"),
        example: {
          action: "forget_isin",
          name: "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC",
        },
      },
    },
    fields: FIELD_HELP,
  },
  run: (input, caller) => {
    const owner = caller.userId;

    switch (input.action) {
      case "upload": {
        return input.file_upload === undefined
          ? upload(input, owner)
          : uploadFile(input, caller, input.file_upload);
      }

      case "create_upload": {
        return createUpload(input, caller);
      }

      case "status": {
        const importId = input.import;

        if (input.file_upload !== undefined && importId !== undefined) {
          return refuse("status reads one thing: an import, or a file upload, not both.", {
            action: "status",
            import: importId,
          });
        }

        if (input.file_upload !== undefined) {
          return fileUploadStatus(owner, input.file_upload);
        }

        if (importId === undefined) {
          return needImport("status");
        }

        return Effect.gen(function* () {
          const imports = yield* Imports;

          return statusText(yield* imports.show(owner, importId));
        }).pipe(
          Effect.catchTags({
            ImportNotFound: () => IMPORT_NOT_FOUND(importId),
            QueryFailed: failure,
          }),
        );
      }

      case "list": {
        return Effect.gen(function* () {
          const imports = yield* Imports;
          const listed = listText(yield* imports.list(owner, input.before ?? null));

          if (input.before !== undefined) {
            return listed;
          }

          const history = historyText(yield* imports.history(owner));

          return history === "" ? listed : `${history}\n\n${listed}`;
        }).pipe(Effect.catchTag("QueryFailed", failure));
      }

      case "undo": {
        const importId = input.import;

        if (importId === undefined) {
          return needImport("undo");
        }

        return Effect.gen(function* () {
          const imports = yield* Imports;

          return undoText(yield* imports.undo(owner, importId));
        }).pipe(
          Effect.catchTags({
            ImportNotFound: () => IMPORT_NOT_FOUND(importId),
            ImportBusy: (busy) =>
              busy.status === "undone"
                ? refuse("This import was already undone: there is nothing to do.", {
                    action: "list",
                  })
                : refuse(
                    `This import is still running (${busy.status}): it can be undone once it ends. Wait a moment and follow it with status, then undo it.`,
                    { action: "status", import: importId },
                  ),
            QueryFailed: failure,
          }),
        );
      }

      case "profiles": {
        return profiles(input, owner);
      }

      case "test_profile": {
        return testProfile(input, owner);
      }

      case "save_profile": {
        return saveProfile(input, owner);
      }

      case "confirm": {
        return confirm(input, owner);
      }

      case "library": {
        return library(input, owner);
      }

      case "take_profile": {
        return takeProfile(input, owner);
      }

      case "update_profile": {
        return chooseVersion(input, owner, false);
      }

      case "keep_profile": {
        return chooseVersion(input, owner, true);
      }

      case "give_isins": {
        return giveIsins(input, owner);
      }

      case "security_names": {
        return listSecurityNames(owner, input.after);
      }

      case "change_isins": {
        return changeIsins(input, owner);
      }

      case "forget_isin": {
        return forgetSecurityIsin(input, owner);
      }
    }
  },
});
