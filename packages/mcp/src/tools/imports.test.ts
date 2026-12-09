import {
  DataExport,
  EmptyFile,
  Expenses,
  FileTooLarge,
  FileUploadExpired,
  FileUploadIncomplete,
  FileUploadNotFound,
  HandPrices,
  IMPORTS_LISTED,
  ImportBusy,
  ImportNotFound,
  ImportProfiles,
  ImportUnavailable,
  Imports,
  Institutions,
  InvalidIsin,
  Investments,
  Merchants,
  ProfileNameMissing,
  ProfileNotFound,
  MonthFacts,
  PlannedFacts,
  ReceiptStorage,
  RuleJobs,
  SecurityNameNotAnswered,
  SecurityNameNotAsked,
  Subscriptions,
  TooManyFileUploads,
  Transfers,
  UnknownFormat,
  parseIsin,
  securityNameKey,
  memoryAccountStore,
  memoryCategoryStore,
  memoryLineStore,
} from "@gousset/core";
import type {
  Answers,
  CsvPreview,
  FileUploadRequest,
  FileUploadStatus,
  ImportAccount,
  ImportHistory,
  ImportProfileEntry,
  ImportSummary,
  LibraryEntry,
  LibraryNotices,
  ProfileDraft,
  ProfilesForImport,
  SecurityNameAnswer,
  Started,
  Undone,
  Upload,
  UploadChoices,
} from "@gousset/core";
import { UserData } from "@gousset/db/user-data";
import { CsvDefinition } from "@gousset/import";
import { Effect, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { goussetServer } from "../gousset";
import type { GoussetServices } from "../gousset";
import { ERROR_LIMIT, RESULT_LIMIT } from "../results";
import { PROFILE_EXAMPLE, STATEMENT_EXAMPLE } from "./imports";
import { callText, connectInProcess } from "../test-client";
import type { CallArguments } from "../test-client";
import type { Caller, Runner } from "../tool";

const ORIGIN = "https://gousset.example.com";
const GRANT = "grant-1";

const writer: Caller = {
  userId: "ada",
  canWrite: true,
  currency: "EUR",
  grantId: GRANT,
  origin: ORIGIN,
};

const reader: Caller = {
  userId: "ada",
  canWrite: false,
  currency: "EUR",
  grantId: GRANT,
  origin: ORIGIN,
};

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const CURRENT: ImportAccount = {
  id: idOf(900),
  name: "Current account",
  currency: "EUR",
  institution: "Banque Exemple",
};

const SAVINGS: ImportAccount = {
  id: idOf(901),
  name: "Savings",
  currency: "EUR",
  institution: "Banque Exemple",
};

/** A done import of the example statement, with what a test changes. */
function summary(changes: Partial<ImportSummary> = {}): ImportSummary {
  return {
    id: idOf(1),
    fileName: "october.xml",
    format: "camt053",
    status: "done",
    waitingFor: null,
    securityNamesAsked: [],
    account: { id: CURRENT.id, name: CURRENT.name },
    periodFrom: "2026-10-01",
    periodTo: "2026-10-31",
    linesRead: 6,
    linesAdded: 6,
    linesDuplicate: 0,
    linesHeld: 0,
    reads: "statement",
    profile: null,
    balanceIgnored: false,
    errorCode: null,
    ibanHeldBy: null,
    jobId: "job-1",
    createdAt: "2026-11-20T10:00:00.000Z",
    finishedAt: "2026-11-20T10:00:02.000Z",
    undoneAt: null,
    ...changes,
  };
}

type Fake = {
  /** The user's imports, newest first. */
  readonly imports: Array<ImportSummary>;
  readonly accounts: ReadonlyArray<ImportAccount>;
  /** What each upload was started with. */
  readonly uploads: Array<Upload>;
  /** The import an upload starts, as `start` answers it. */
  started: ImportSummary;
  /** What `show` answers for it afterwards; it stays as started when null. */
  settled: ImportSummary | null;
  sameFile: Started["sameFile"];
  startFailure: EmptyFile | FileTooLarge | UnknownFormat | null;
  undoCounts: Omit<Undone, "undone">;
  /** The user's profiles, as `ImportProfiles.list` gives them. */
  profiles: ReadonlyArray<ImportProfileEntry>;
  /** The library's profiles, as `ImportProfiles.library` gives them (#258). */
  library: ReadonlyArray<LibraryEntry>;
  /** What `ImportProfiles.notices` says. */
  notices: LibraryNotices;
  /** Each library key taken, and each copy whose newer version was taken (false) or kept over. */
  taken: Array<string>;
  /** The copies brought up to date that an answer said, and so forgot. */
  acknowledged: Array<string>;
  versionChoices: Array<{ id: string; keep: boolean }>;
  /** What `ImportProfiles.forImport` answers, by import id. */
  profilesFor: { [importId: string]: ProfilesForImport };
  /** What each file upload was made with. */
  readonly fileUploads: Array<FileUploadRequest>;
  createFailure: TooManyFileUploads | FileTooLarge | null;
  /** What each file upload's import was started with: its id, its grant and the choices. */
  readonly uploadStarts: Array<{ id: string; grantId: string; choices: UploadChoices }>;
  uploadFailure:
    | FileUploadNotFound
    | FileUploadExpired
    | FileUploadIncomplete
    | ImportUnavailable
    | null;
  /** What `uploadStatus` answers, by file upload id. */
  uploadStatuses: { [id: string]: FileUploadStatus };
  /** What `csvPreview` answers for any import of the list, and each profile it was asked to read. */
  preview: CsvPreview | null;
  readWith: Array<CsvDefinition>;
  /** Each profile `ImportProfiles.save` kept. */
  saved: Array<ProfileDraft>;
  /** Each import `resume` ran again, with its answers. */
  resumed: Array<{ importId: string; answers: Answers }>;
  /** Each import given ISINs (#453), with them. */
  named: Array<{ importId: string; answers: ReadonlyArray<SecurityNameAnswer> }>;
  /** The ISINs the user gave, by the security's name as compared (#472). */
  securityNames: Array<SecurityNameAnswer>;
  /** The operations saved under an ISIN that a change counts, by that ISIN (#472). */
  repeatable: { [isin: string]: number };
  /** What `history` answers beside the waiting files, which are the list's (#510). */
  history: Omit<ImportHistory, "waiting">;
};

function fake(changes: Partial<Fake> = {}): Fake {
  return {
    imports: [],
    accounts: [CURRENT, SAVINGS],
    uploads: [],
    started: summary(),
    settled: null,
    sameFile: null,
    startFailure: null,
    undoCounts: {
      linesRemoved: 6,
      linesGivenBack: 0,
      transfersRemoved: 0,
      laterOverlapping: 0,
      months: ["2026-10"],
      answersKept: [],
    },
    profiles: [],
    library: [],
    notices: { updated: [], newer: [] },
    taken: [],
    acknowledged: [],
    versionChoices: [],
    profilesFor: {},
    fileUploads: [],
    createFailure: null,
    uploadStarts: [],
    uploadFailure: null,
    uploadStatuses: {},
    preview: null,
    readWith: [],
    saved: [],
    resumed: [],
    named: [],
    securityNames: [],
    repeatable: {},
    history: { today: "2026-12-07", months: [], accounts: [], closed: [] },
    ...changes,
  };
}

/** The file upload the fake makes. */
const UPLOAD_ID = idOf(500);

/** The token its address ends with. */
const TOKEN =
  "YWRh.019a4f2e-7c1d-7a3b-9e4f-0123456789ab.secret-of-the-example-upload-address-000000";

/** `ImportProfiles` over the fake's lists: no database, no file read. */
function profilesOf(state: Fake) {
  return Layer.mock(ImportProfiles, {
    list: () => Effect.succeed(state.profiles),
    library: () => Effect.succeed(state.library),
    notices: () => Effect.succeed(state.notices),
    acknowledge: (_owner, profileIds) => {
      state.acknowledged.push(...profileIds);

      return Effect.void;
    },
    exportFile: (_owner, choice) => {
      const found = state.library.find(
        (each) => choice.kind === "library" && each.key === choice.key,
      );

      return found === undefined
        ? Effect.fail(new ProfileNotFound({ profile: choice.kind === "library" ? choice.key : "" }))
        : Effect.succeed({
            fileName: `${found.key}.gousset-profile.json`,
            content: `${JSON.stringify(found.definition, null, 2)}\n`,
          });
    },
    take: (_owner, key) => {
      const found = state.library.find((each) => each.key === key);

      if (found === undefined) {
        return Effect.fail(new ProfileNotFound({ profile: key }));
      }

      state.taken.push(key);

      return Effect.succeed({
        source: "stored",
        id: idOf(710),
        name: found.name,
        institution: null,
        kind: found.kind,
        header: found.header,
        definition: found.definition,
        library: {
          key,
          name: found.name,
          version: found.version,
          changed: false,
          newer: null,
          updatedFrom: null,
        },
      });
    },
    takeNewer: (_owner, profileId) => {
      state.versionChoices.push({ id: profileId, keep: false });

      const found = state.profiles.find(
        (each) => each.source === "stored" && each.id === profileId,
      );

      return found === undefined
        ? Effect.fail(new ProfileNotFound({ profile: profileId }))
        : Effect.succeed(found);
    },
    keepOwn: (_owner, profileId) => {
      state.versionChoices.push({ id: profileId, keep: true });

      const found = state.profiles.find(
        (each) => each.source === "stored" && each.id === profileId,
      );

      return found === undefined
        ? Effect.fail(new ProfileNotFound({ profile: profileId }))
        : Effect.succeed(found);
    },
    save: (_owner, draft) => {
      if (draft.name.trim() === "") {
        return Effect.fail(new ProfileNameMissing());
      }

      state.saved.push(draft);

      const origin =
        draft.fromLibrary === null
          ? undefined
          : state.library.find((each) => each.key === draft.fromLibrary);

      if (draft.fromLibrary !== null && origin === undefined) {
        return Effect.fail(new ProfileNotFound({ profile: draft.fromLibrary }));
      }

      return Effect.succeed({
        source: "stored",
        id: idOf(700),
        name: draft.name,
        institution: null,
        kind: "reads" in draft.definition ? "operations" : "statement",
        header: draft.header,
        definition: draft.definition,
        library:
          origin === undefined
            ? null
            : {
                key: origin.key,
                name: origin.name,
                version: origin.version,
                changed: true,
                newer: null,
                updatedFrom: null,
              },
      });
    },
    forImport: (_owner, importId) => {
      const found = state.profilesFor[importId];

      return found === undefined
        ? Effect.fail(new ImportNotFound({ importId }))
        : Effect.succeed(found);
    },
  });
}

/** `Imports` over the fake's in-memory list: no database. */
function importsOf(state: Fake) {
  const find = (importId: string) => {
    const found = state.imports.find((each) => each.id === importId);

    return found === undefined
      ? Effect.fail(new ImportNotFound({ importId }))
      : Effect.succeed(found);
  };

  return Layer.succeed(Imports, {
    start: (_owner, upload) => {
      state.uploads.push(upload);

      if (state.startFailure !== null) {
        return Effect.fail(state.startFailure);
      }

      state.imports.unshift(state.settled ?? state.started);

      return Effect.succeed({ started: state.started, sameFile: state.sameFile });
    },
    show: (_owner, importId) => find(importId),
    list: (_owner, before) => {
      const start = before === null ? 0 : state.imports.findIndex((each) => each.id === before) + 1;

      const page = state.imports.slice(start, start + IMPORTS_LISTED);
      const more = state.imports.length > start + IMPORTS_LISTED;

      return Effect.succeed({ imports: page, next: more ? (page.at(-1)?.id ?? null) : null });
    },
    history: () =>
      Effect.succeed({
        ...state.history,
        waiting: state.imports.filter((each) => each.status !== "done" && each.status !== "undone"),
      }),
    month: (_owner, month) =>
      Effect.succeed({
        imports: state.imports.filter((each) => each.createdAt.startsWith(month)),
        next: null,
      }),
    undo: (_owner, importId) =>
      Effect.flatMap(find(importId), (found) =>
        found.status === "done" || found.status === "waiting" || found.status === "failed"
          ? Effect.succeed({ undone: { ...found, status: "undone" as const }, ...state.undoCounts })
          : Effect.fail(new ImportBusy({ importId, status: found.status })),
      ),
    resume: (_owner, importId, answers) => {
      state.resumed.push({ importId, answers });

      return Effect.as(find(importId), state.settled ?? state.started);
    },
    nameSecurities: (_owner, importId, answers) =>
      Effect.flatMap(
        find(importId),
        (found): Effect.Effect<ImportSummary, ImportBusy | SecurityNameNotAsked | InvalidIsin> => {
          if (found.waitingFor !== "securities") {
            return Effect.fail(new ImportBusy({ importId, status: found.status }));
          }

          const asked = new Set(found.securityNamesAsked.map(securityNameKey));
          const notAsked = answers.find((answer) => !asked.has(securityNameKey(answer.name)));

          if (notAsked !== undefined) {
            return Effect.fail(
              new SecurityNameNotAsked({
                name: notAsked.name,
                asked: [...found.securityNamesAsked],
              }),
            );
          }

          const invalid = answers.find((answer) => Result.isFailure(parseIsin(answer.isin)));

          if (invalid !== undefined) {
            return Effect.fail(new InvalidIsin({ isin: invalid.isin }));
          }

          state.named.push({ importId, answers });

          return Effect.succeed(state.settled ?? state.started);
        },
      ),
    securityNames: (_owner, after) =>
      Effect.succeed(
        state.securityNames.filter((each) => after === undefined || each.name > after),
      ),
    changeSecurityNames: (_owner, answers) => {
      const kept: Array<SecurityNameAnswer> = [];

      for (const answer of answers) {
        const name = securityNameKey(answer.name);
        const isin = parseIsin(answer.isin);

        if (!state.securityNames.some((each) => each.name === name)) {
          return Effect.fail(new SecurityNameNotAnswered({ name: answer.name }));
        }

        if (Result.isFailure(isin)) {
          return Effect.fail(new InvalidIsin({ isin: answer.isin }));
        }

        kept.push({ name, isin: isin.success });
      }

      const repeatable = state.securityNames.flatMap((each) => {
        const operations = state.repeatable[each.isin];

        return operations !== undefined &&
          kept.some((change) => change.name === each.name && change.isin !== each.isin)
          ? [{ isin: each.isin, operations }]
          : [];
      });

      state.securityNames = state.securityNames.map(
        (each) => kept.find((change) => change.name === each.name) ?? each,
      );

      return Effect.succeed({ changed: kept, repeatable });
    },
    forgetSecurityName: (_owner, name) => {
      const found = state.securityNames.find((each) => each.name === securityNameKey(name));

      if (found === undefined) {
        return Effect.fail(new SecurityNameNotAnswered({ name }));
      }

      state.securityNames = state.securityNames.filter((each) => each !== found);

      return Effect.succeed(found);
    },
    createUpload: (_owner, request) => {
      state.fileUploads.push(request);

      return state.createFailure === null
        ? Effect.succeed({
            id: UPLOAD_ID,
            token: TOKEN,
            fileName: request.fileName,
            size: request.size,
            parts: request.parts,
            expiresAt: "2026-11-24T10:15:00.000Z",
          })
        : Effect.fail(state.createFailure);
    },
    // The upload route's: never called by the tool.
    uploadAddress: () => Effect.fail(new FileUploadNotFound()),
    receivePart: () => Effect.fail(new FileUploadNotFound()),
    uploadStatus: (_owner, id) => {
      const found = state.uploadStatuses[id];

      return found === undefined ? Effect.fail(new FileUploadNotFound()) : Effect.succeed(found);
    },
    startUpload: (_owner, id, grantId, choices) => {
      state.uploadStarts.push({ id, grantId, choices });

      if (state.uploadFailure !== null) {
        return Effect.fail(state.uploadFailure);
      }

      state.imports.unshift(state.settled ?? state.started);

      return Effect.succeed({ started: state.started, sameFile: state.sameFile });
    },
    accounts: () => Effect.succeed(state.accounts),
    csvQuestions: (_owner, importId) => Effect.fail(new ImportNotFound({ importId })),
    csvPreview: (_owner, importId, profile) => {
      state.readWith.push(profile);

      return state.preview === null
        ? Effect.fail(new ImportNotFound({ importId }))
        : Effect.as(find(importId), state.preview);
    },
  });
}

/** The app's runtime for these tests: the made-up ledger, no accounts, and the fake imports. */
function runnerOf(state: Fake): Runner<GoussetServices> {
  return (effect) =>
    Effect.runPromiseExit(
      Effect.provide(
        effect,
        Layer.mergeAll(
          memoryAccountStore(),
          memoryLineStore(),
          memoryCategoryStore(),
          importsOf(state),
          profilesOf(state),
          Layer.mock(DataExport, {}),
          Layer.mock(Merchants, {}),
          Layer.mock(Transfers, {}),
          Layer.mock(Expenses, {}),
          Layer.mock(UserData, {}),
          Layer.mock(RuleJobs, {}),
          Layer.mock(ReceiptStorage, {}),
          Layer.mock(Subscriptions, {}),
          Layer.mock(MonthFacts, {}),
          Layer.mock(PlannedFacts, {}),
          Layer.mock(Investments, {}),
          Layer.mock(HandPrices, {}),
          Layer.mock(Institutions, {}),
        ),
      ),
    );
}

/** The same, on a test clock moved 40 seconds on: an upload that waits gives up meanwhile. */
function runnerWithTime(state: Fake): Runner<GoussetServices> {
  return (effect) =>
    Effect.runPromiseExit(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(effect);

        for (let second = 0; second < 40; second += 1) {
          yield* TestClock.adjust("1 second");
        }

        return yield* Fiber.join(fiber);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            memoryAccountStore(),
            memoryLineStore(),
            memoryCategoryStore(),
            importsOf(state),
            profilesOf(state),
            Layer.mock(DataExport, {}),
            Layer.mock(Merchants, {}),
            Layer.mock(Transfers, {}),
            Layer.mock(Expenses, {}),
            Layer.mock(UserData, {}),
            Layer.mock(RuleJobs, {}),
            Layer.mock(ReceiptStorage, {}),
            Layer.mock(Subscriptions, {}),
            Layer.mock(MonthFacts, {}),
            Layer.mock(PlannedFacts, {}),
            Layer.mock(Investments, {}),
            Layer.mock(HandPrices, {}),
            Layer.mock(Institutions, {}),
            TestClock.layer(),
          ),
        ),
      ),
    );
}

async function imports(
  state: Fake,
  args: CallArguments,
  caller: Caller = writer,
  run: Runner<GoussetServices> = runnerOf(state),
) {
  const client = await connectInProcess(goussetServer, { run }, caller, "2025-11-25");

  return callText(client, "imports", args);
}

const CAMT = '<?xml version="1.0"?><Document>made up</Document>';

const upload = (changes: { [key: string]: string } = {}) => ({
  action: "upload",
  file_name: "october.xml",
  content: CAMT,
  ...changes,
});

/** The valid call a refusal writes, read back: its action is one of the tool's. */
function exampleOf(text: string) {
  const written = /A valid call: imports (\{.*\})$/.exec(text)?.[1];

  expect(written, text).toBeDefined();

  return Schema.decodeUnknownSync(Example)(JSON.parse(written ?? "{}"));
}

const Example = Schema.Struct({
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
  ]),
  profile_json: Schema.optional(Schema.String),
  profile: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  account: Schema.optional(Schema.String),
  format: Schema.optional(Schema.String),
  import: Schema.optional(Schema.String),
  file_upload: Schema.optional(Schema.String),
  file_name: Schema.optional(Schema.String),
  size: Schema.optional(Schema.Number),
});

describe("imports upload", () => {
  test("answers the summary once the import is done", async () => {
    const state = fake({ started: summary({ status: "queued", linesRead: 0, linesAdded: 0 }) });

    state.settled = summary();

    const { text, isError } = await imports(state, upload());

    expect(isError).toBe(false);
    expect(text).toContain("Imported october.xml into Current account, 2026-10-01 to 2026-10-31.");
    expect(text).toContain(
      "6 lines read: 6 added, 0 already known (duplicates), 0 held for review as near duplicates.",
    );
    expect(text).toContain(`Import id: ${idOf(1)}`);
    expect(state.uploads).toHaveLength(1);
    expect(new TextDecoder().decode(state.uploads[0]?.content)).toBe(CAMT);
    expect(state.uploads[0]?.format).toBeNull();
    expect(state.uploads[0]?.accountId).toBeNull();
  });

  test("says when the file's balance looked empty and was ignored", async () => {
    const ignored = await imports(fake({ started: summary({ balanceIgnored: true }) }), upload());

    expect(ignored.isError).toBe(false);
    expect(ignored.text).toContain(
      "The file's balance looks empty and was ignored: it says 0, while the account's lines make it something else that day. The account is not checked against it.",
    );

    const kept = await imports(fake(), upload());

    expect(kept.text).not.toContain("looks empty");
  });

  test("says when another account has the file's IBAN, and how to move it (#458)", async () => {
    const held = await imports(fake({ started: summary({ ibanHeldBy: "Savings" }) }), upload());

    expect(held.isError).toBe(false);
    expect(held.text).toContain(
      'Current account did not keep the file\'s IBAN: Savings has it, and the next file naming it goes there. If it is Current account\'s, clear it first: accounts {"action":"edit","name":"Savings","iban":""}',
    );

    const kept = await imports(fake(), upload());

    expect(kept.text).not.toContain("IBAN:");
  });

  test("says first that the same file was already imported, and that nothing is added twice", async () => {
    const state = fake({
      started: summary({ id: idOf(2), linesAdded: 0, linesDuplicate: 6 }),
      sameFile: { fileName: "october.xml", importedAt: "2026-11-20T10:00:00.000Z" },
    });

    const { text } = await imports(state, upload());

    expect(text).toMatch(
      /^This same file was already imported, as october\.xml on 2026-11-20: nothing is added twice\./,
    );
    expect(text).toContain("6 lines read: 0 added, 6 already known (duplicates)");
  });

  test("an import waiting for its account says which account argument to pass", async () => {
    const state = fake({
      started: summary({ status: "waiting", waitingFor: "account", account: null, format: "qif" }),
    });

    const { text, isError } = await imports(state, upload({ file_name: "october.qif" }));

    expect(isError).toBe(false);
    expect(text).toContain("waits for its account");
    expect(text).toContain("The user's accounts: Current account, Savings.");
    expect(text).toContain('"account":"Current account"');
    expect(text).toContain("import screen");
  });

  test("an import waiting for its CSV columns sends the user to the import screen", async () => {
    const state = fake({
      started: summary({ status: "waiting", waitingFor: "profile", format: "csv" }),
    });

    const { text } = await imports(state, upload({ file_name: "export.csv", account: "savings" }));

    expect(text).toContain("CSV columns to be confirmed");
    expect(text).toContain("Gousset's import screen");
    expect(text).toContain('"action":"status"');
  });

  test("a failed import says why in words, with what to do", async () => {
    const state = fake({
      started: summary({ status: "failed", errorCode: "CURRENCY_MISMATCH", linesAdded: 0 }),
    });

    const { text } = await imports(state, upload());

    expect(text).toContain("failed");
    expect(text).toContain("currency is not its account's");
  });

  test("a broker's operations are counted as operations, with the profile that read them", async () => {
    const state = fake({
      started: summary({
        fileName: "fortuneo.csv",
        format: "csv",
        reads: "operations",
        profile: "Fortuneo: history of operations",
        linesRead: 6,
        linesAdded: 4,
        linesDuplicate: 2,
      }),
    });

    const { text, isError } = await imports(state, upload());

    expect(isError).toBe(false);
    expect(text).toContain("Read as a broker's operations with Fortuneo: history of operations.");
    expect(text).toContain("6 operations read: 4 added, 2 already known (duplicates).");
    expect(text).not.toContain("held for review");
  });

  test("a broker's file on another account than an investment one says where it goes", async () => {
    const state = fake({
      started: summary({ status: "failed", errorCode: "NOT_AN_INVESTMENT_ACCOUNT", linesAdded: 0 }),
    });

    const { text } = await imports(state, upload());

    expect(text).toContain("go only into an investment account kept by its lines");
  });

  test("an import still running after the wait says how to follow it", async () => {
    const state = fake({ started: summary({ status: "reading", linesRead: 0 }) });
    const { text, isError } = await imports(state, upload(), writer, runnerWithTime(state));

    expect(isError).toBe(false);
    expect(text).toContain("still running");
    expect(text).toContain(`imports {"action":"status","import":"${idOf(1)}"}`);
  });

  test("matches the account by its name, in any case", async () => {
    const state = fake();

    await imports(state, upload({ account: "  SAVINGS " }));

    expect(state.uploads[0]?.accountId).toBe(SAVINGS.id);
  });

  test("refuses an account name that matches none, naming the accounts there are", async () => {
    const state = fake();
    const { text, isError } = await imports(state, upload({ account: "Joint" }));

    expect(isError).toBe(true);
    expect(text).toContain("No account is named Joint.");
    expect(text).toContain("The user's accounts: Current account, Savings.");
    expect(exampleOf(text).account).toBe("Current account");
    expect(state.uploads).toHaveLength(0);
  });

  test("refuses an account name that matches several", async () => {
    const state = fake({
      accounts: [CURRENT, { ...CURRENT, id: idOf(902), name: "current account" }],
    });

    const { text, isError } = await imports(state, upload({ account: "Current Account" }));

    expect(isError).toBe(true);
    expect(text).toContain("Several accounts are named Current Account");
    expect(text).toContain("Current account, current account");
    expect(state.uploads).toHaveLength(0);
  });

  test("takes the file as base64 too", async () => {
    const state = fake();
    const base64 = btoa(CAMT);

    const { isError } = await imports(state, {
      action: "upload",
      file_name: "october.xml",
      content_base64: base64,
    });

    expect(isError).toBe(false);
    expect(new TextDecoder().decode(state.uploads[0]?.content)).toBe(CAMT);
  });

  test("refuses content and content_base64 both, or neither", async () => {
    const state = fake();
    const both = await imports(state, upload({ content_base64: btoa(CAMT) }));
    const neither = await imports(state, { action: "upload", file_name: "october.xml" });

    expect(both.isError).toBe(true);
    expect(both.text).toContain("not both");
    expect(neither.isError).toBe(true);
    expect(neither.text).toContain("content_base64");
    expect(exampleOf(neither.text).action).toBe("upload");
    expect(state.uploads).toHaveLength(0);
  });

  test("a request too large never reaches the tool: the SDK refuses it unread", async () => {
    const state = fake();
    const huge = "A".repeat(5 * 1024 * 1024);

    await expect(
      imports(state, { action: "upload", file_name: "big.csv", content: huge }),
    ).rejects.toThrow("Payload Too Large");
    expect(state.uploads).toHaveLength(0);
  });
});

describe("imports with a read-only connection", () => {
  test("refuses upload and undo with the scope message, and still lists and shows", async () => {
    const state = fake({ imports: [summary()] });
    const uploaded = await imports(state, upload(), reader);
    const undone = await imports(state, { action: "undo", import: idOf(1) }, reader);
    const listed = await imports(state, { action: "list" }, reader);
    const shown = await imports(state, { action: "status", import: idOf(1) }, reader);

    for (const refused of [uploaded, undone]) {
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("allowed to read only");
      expect(refused.text).toContain("Read and write");
    }

    expect(state.uploads).toHaveLength(0);
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain("october.xml");
    expect(shown.isError).toBe(false);
    expect(shown.text).toContain("october.xml (camt053): done: all 3 steps");
  });
});

describe("imports file uploads", () => {
  const ADDRESS = `${ORIGIN}/api/import-uploads/${TOKEN}`;

  test("create_upload answers the address, the curl command to run and the call that imports", async () => {
    const state = fake();

    const { text, isError } = await imports(state, {
      action: "create_upload",
      file_name: "2024-2026.ofx",
      size: 1_048_576,
      account: "savings",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("File upload made for 2024-2026.ofx: 1048576 bytes, in one part");
    expect(text).toContain("until 2026-11-24T10:15:00.000Z (15 minutes)");
    expect(text).toContain(`curl -sS -F 'file=@2024-2026.ofx' ${ADDRESS}`);
    expect(text).toContain(`imports {"action":"upload","file_upload":"${UPLOAD_ID}"}`);
    expect(text.length).toBeLessThan(RESULT_LIMIT);
    // Made for the caller's grant, with the account matched by name.
    expect(state.fileUploads).toEqual([
      {
        grantId: GRANT,
        fileName: "2024-2026.ofx",
        size: 1_048_576,
        parts: 1,
        accountId: SAVINGS.id,
        format: null,
      },
    ]);
  });

  test("create_upload in parts gives one command per part, numbered, and how to split the file", async () => {
    const state = fake();

    const { text } = await imports(state, {
      action: "create_upload",
      file_name: "my statement.ofx",
      size: 3_000_000,
      parts: 3,
    });

    expect(text).toContain("in 3 parts");
    expect(text).toContain("split -n 3 -d -a 2 'my statement.ofx' 'my statement.ofx.part'");

    for (const [part, file] of [
      [1, "part00"],
      [2, "part01"],
      [3, "part02"],
    ] as const) {
      expect(text).toContain(
        `curl -sS -F part=${part} -F 'file=@my statement.ofx.${file}' ${ADDRESS}`,
      );
    }

    expect(state.fileUploads[0]?.parts).toBe(3);
  });

  test("a name with a quote stays one word of the command", async () => {
    const { text } = await imports(fake(), {
      action: "create_upload",
      file_name: "Kim's statement.ofx",
      size: 10,
    });

    expect(text).toContain(String.raw`-F 'file=@Kim'\''s statement.ofx'`);
  });

  test("upload with file_upload imports it for the caller's grant and answers the summary", async () => {
    const state = fake({ started: summary({ status: "queued", linesRead: 0, linesAdded: 0 }) });

    state.settled = summary();

    const { text, isError } = await imports(state, {
      action: "upload",
      file_upload: UPLOAD_ID,
      format: "camt053",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("Imported october.xml into Current account");
    expect(state.uploadStarts).toEqual([
      { id: UPLOAD_ID, grantId: GRANT, choices: { format: "camt053", accountId: null } },
    ]);
    // Nothing passed through the call itself.
    expect(state.uploads).toHaveLength(0);
  });

  test("an import of a file upload that waits for its account says to send it again", async () => {
    const state = fake({
      started: summary({ status: "waiting", waitingFor: "account", account: null, format: "qif" }),
    });

    const { text } = await imports(state, { action: "upload", file_upload: UPLOAD_ID });

    expect(text).toContain("waits for its account");
    expect(text).toContain("new file upload naming the account");
    expect(text).not.toContain('"content"');
  });

  test("refuses a file upload together with content", async () => {
    const state = fake();

    const { text, isError } = await imports(state, {
      action: "upload",
      file_upload: UPLOAD_ID,
      content: CAMT,
    });

    expect(isError).toBe(true);
    expect(text).toContain("not both");
    expect(state.uploadStarts).toHaveLength(0);
  });

  test("status says whether a file upload is pending, uploaded or expired", async () => {
    const status = (changes: Partial<FileUploadStatus>): FileUploadStatus => ({
      id: UPLOAD_ID,
      fileName: "2024-2026.ofx",
      size: 1000,
      parts: 3,
      partsReceived: 1,
      bytesReceived: 400,
      state: "pending",
      expiresAt: "2026-11-24T10:15:00.000Z",
      ...changes,
    });

    const ask = async (changes: Partial<FileUploadStatus>) =>
      (
        await imports(fake({ uploadStatuses: { [UPLOAD_ID]: status(changes) } }), {
          action: "status",
          file_upload: UPLOAD_ID,
        })
      ).text;

    const pending = await ask({});

    expect(pending).toContain(
      "2024-2026.ofx: pending, 1 of 3 part(s) received (400 of 1000 bytes)",
    );
    expect(pending).toContain("Send part 2 next");

    const uploaded = await ask({ state: "uploaded", partsReceived: 3, bytesReceived: 1000 });

    expect(uploaded).toContain("2024-2026.ofx: uploaded, whole (1000 bytes)");
    expect(uploaded).toContain(`imports {"action":"upload","file_upload":"${UPLOAD_ID}"}`);

    const expired = await ask({ state: "expired" });

    expect(expired).toContain("2024-2026.ofx: expired at 2026-11-24T10:15:00.000Z");
    expect(expired).toContain('"action":"create_upload"');
  });

  test("a read-only connection makes no file upload and imports none, and is told how to write", async () => {
    const state = fake();

    const made = await imports(
      state,
      { action: "create_upload", file_name: "a.ofx", size: 10 },
      reader,
    );

    const imported = await imports(state, { action: "upload", file_upload: UPLOAD_ID }, reader);

    for (const refused of [made, imported]) {
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain("allowed to read only");
      expect(refused.text).toContain("Read and write");
    }

    expect(state.fileUploads).toHaveLength(0);
    expect(state.uploadStarts).toHaveLength(0);
  });

  test("the description says when to make a file upload, and gives the command", async () => {
    const client = await connectInProcess(
      goussetServer,
      { run: runnerOf(fake()) },
      reader,
      "2025-11-25",
    );

    const tool = (await client.listTools()).tools.find((each) => each.name === "imports");

    expect(tool?.description).toContain("create_upload (writes)");

    // Moved to its help (#453, #544): the command, and what a proxy refusing a large request needs.
    const help = await imports(fake(), { action: "help", about: "create_upload" }, reader);

    expect(help.text).toContain("curl -sS -F 'file=@statement.ofx' <address>");
    expect(help.text).toContain("declare parts");
    expect(help.text).toContain(
      '{"action":"create_upload","file_name":"2024-2026.ofx","size":1048576}',
    );
    expect(help.text).toContain("curl -sS -F 'file=@2024-2026.ofx' <the address it gave>");

    // What the description keeps: the way through a file upload in a line, and the refusals.
    const kept = tool?.description ?? "";

    expect(kept).toContain("Refused");
    expect(kept).toContain("Writes need a connection allowed to read and write.");
    expect(tool?.annotations?.destructiveHint).toBe(true);
    expect(tool?.annotations?.readOnlyHint).toBe(false);
  });
});

describe("the imports tool's size (#544)", () => {
  // The detail is in the help, so the tool lists in what a call needs (docs/mcp.md, §6).
  test("lists under 4,000 characters, its description under 2,000", async () => {
    const client = await connectInProcess(
      goussetServer,
      { run: runnerOf(fake()) },
      reader,
      "2025-11-25",
    );

    const tool = (await client.listTools()).tools.find((each) => each.name === "imports");

    expect(JSON.stringify(tool).length).toBeLessThan(4000);
    expect(tool?.description?.length ?? 0).toBeLessThan(2000);
  });
});

describe("imports waiting for ISINs (#453)", () => {
  const NAME = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";

  const waiting = summary({
    fileName: "HistoriqueOperationsBourse.csv",
    format: "csv",
    status: "waiting",
    waitingFor: "securities",
    securityNamesAsked: [NAME],
    reads: "operations",
    linesRead: 0,
    linesAdded: 0,
  });

  test("an upload waiting for ISINs names each security and writes the call that gives them", async () => {
    const { text, isError } = await imports(
      fake({ started: waiting }),
      upload({ file_name: "HistoriqueOperationsBourse.csv", account: "savings" }),
    );

    expect(isError).toBe(false);
    expect(text).toContain(`"${NAME}"`);
    expect(text).toContain("never guess one");
    expect(text).toContain(
      `imports {"action":"give_isins","import":"${idOf(1)}","isins":[{"name":"${NAME}","isin":"<its ISIN>"}]}`,
    );
  });

  test("status of an import waiting for ISINs says so, and the call", async () => {
    const { text } = await imports(fake({ imports: [waiting] }), {
      action: "status",
      import: idOf(1),
    });

    expect(text).toContain("waiting: for the ISINs of securities its file names without one");
    expect(text).toContain('"action":"give_isins"');
  });

  test("give_isins gives them, and answers the import read with them", async () => {
    const done = summary({
      fileName: "HistoriqueOperationsBourse.csv",
      format: "csv",
      reads: "operations",
      linesRead: 2,
      linesAdded: 2,
    });

    const state = fake({ imports: [waiting], started: waiting, settled: done });
    const isins = [{ name: NAME, isin: "XX0000000002" }];

    const { text, isError } = await imports(state, {
      action: "give_isins",
      import: idOf(1),
      isins,
    });

    expect(isError).toBe(false);
    expect(state.named).toEqual([{ importId: idOf(1), answers: isins }]);
    expect(text).toContain("2 operations read: 2 added");
  });

  test("give_isins refuses a name not asked, listing those asked, and an ISIN that is none", async () => {
    const state = fake({ imports: [waiting] });

    const other = await imports(state, {
      action: "give_isins",
      import: idOf(1),
      isins: [{ name: "OTHER FUND", isin: "XX0000000002" }],
    });

    expect(other.isError).toBe(true);
    expect(other.text).toContain(`It asks for: "${NAME}"`);

    const wrong = await imports(state, {
      action: "give_isins",
      import: idOf(1),
      isins: [{ name: NAME, isin: "XX0000000003" }],
    });

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("XX0000000003 is no ISIN");
    expect(state.named).toEqual([]);
  });

  test("give_isins on an import that took none says it may have changed meanwhile, and to read it", async () => {
    // What a lost race answers: the import still says it waits, no longer for ISINs.
    const state = fake({
      imports: [{ ...waiting, waitingFor: "account", securityNamesAsked: [] }],
    });

    const { text, isError } = await imports(state, {
      action: "give_isins",
      import: idOf(1),
      isins: [{ name: NAME, isin: "XX0000000002" }],
    });

    expect(isError).toBe(true);
    expect(text).toContain("it is waiting, and may have changed meanwhile");
    expect(text).toContain("Read it again");
    expect(text).toContain(`imports {"action":"status","import":"${idOf(1)}"}`);
    expect(state.named).toEqual([]);
  });

  test("give_isins needs a connection allowed to write", async () => {
    const state = fake({ imports: [waiting] });

    const { isError } = await imports(
      state,
      { action: "give_isins", import: idOf(1), isins: [{ name: NAME, isin: "XX0000000002" }] },
      reader,
    );

    expect(isError).toBe(true);
    expect(state.named).toEqual([]);
  });
});

/** A name as long as a result writes it, in the names' order. */
const longName = (index: number) => `FUND ${String(index).padStart(3, "0")} ${"X".repeat(190)}`;

describe("imports ISINs given for security names (#472)", () => {
  const NAME = "EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC";
  const given = () => fake({ securityNames: [{ name: NAME, isin: "XX0000000010" }] });

  test("security_names lists each name with its ISIN, and how to change or forget one", async () => {
    const { text, isError } = await imports(given(), { action: "security_names" }, reader);

    expect(isError).toBe(false);
    expect(text).toContain(`- "${NAME}": XX0000000010`);
    expect(text).toContain('"action":"change_isins"');
    expect(text).toContain('"action":"forget_isin"');
  });

  test("security_names lists 50 names a page, writing the call that reads on", async () => {
    const state = fake({
      securityNames: Array.from({ length: 120 }, (_, index) => ({
        name: longName(index),
        isin: "XX0000000002",
      })),
    });

    const first = await imports(state, { action: "security_names" }, reader);

    expect(first.text.length).toBeLessThan(20_000);
    expect(first.text).toContain(`"${longName(0).slice(0, 100)}`);
    expect(first.text).toContain(longName(49).slice(0, 100));
    expect(first.text).not.toContain(longName(50).slice(0, 100));
    expect(first.text).toContain(
      `More names: imports ${JSON.stringify({ action: "security_names", after: longName(49) })}`,
    );

    const last = await imports(state, { action: "security_names", after: longName(99) }, reader);

    expect(last.text).toContain(longName(100).slice(0, 100));
    expect(last.text).toContain(longName(119).slice(0, 100));
    expect(last.text).not.toContain("More names");
  });

  test("security_names says when no ISIN was given", async () => {
    const { text } = await imports(fake(), { action: "security_names" });

    expect(text).toContain("No ISIN given for a security's name");
  });

  test("change_isins changes it, and says that saved operations are not moved", async () => {
    const state = given();

    const { text, isError } = await imports(state, {
      action: "change_isins",
      isins: [{ name: NAME.toLowerCase(), isin: "XX0000000002" }],
    });

    expect(isError).toBe(false);
    expect(state.securityNames).toEqual([{ name: NAME, isin: "XX0000000002" }]);
    expect(text).toContain(`"${NAME}": XX0000000002`);
    expect(text).toContain("Operations already saved are not moved");
    // None saved under the old one: no warning.
    expect(text).not.toContain("added again");
  });

  test("change_isins says how many saved operations a file repeating them would add again", async () => {
    const { text } = await imports(
      { ...given(), repeatable: { XX0000000010: 2 } },
      { action: "change_isins", isins: [{ name: NAME, isin: "XX0000000002" }] },
    );

    expect(text).toContain(
      "2 operations saved under XX0000000010 would be added again by a file repeating them; undo their import and import it again to move them.",
    );

    const one = await imports(
      { ...given(), repeatable: { XX0000000010: 1 } },
      { action: "change_isins", isins: [{ name: NAME, isin: "XX0000000002" }] },
    );

    expect(one.text).toContain(
      "1 operation saved under XX0000000010 would be added again by a file repeating it; undo its import and import it again to move it.",
    );
  });

  test("forget_isin forgets it: the next file naming it asks again", async () => {
    const state = given();
    const { text, isError } = await imports(state, { action: "forget_isin", name: NAME });

    expect(isError).toBe(false);
    expect(state.securityNames).toEqual([]);
    expect(text).toContain("asks for its ISIN again");
    expect(text).toContain("Operations already saved are not moved");
  });

  test("change_isins and forget_isin refuse a name never given, and an ISIN that is none", async () => {
    const state = given();

    const unknown = await imports(state, { action: "forget_isin", name: "OTHER FUND" });

    const other = await imports(state, {
      action: "change_isins",
      isins: [{ name: "OTHER FUND", isin: "XX0000000002" }],
    });

    const wrong = await imports(state, {
      action: "change_isins",
      isins: [{ name: NAME, isin: "XX0000000003" }],
    });

    const none = await imports(state, { action: "change_isins" });
    const noName = await imports(state, { action: "forget_isin" });

    for (const refused of [unknown, other, wrong, none, noName]) {
      expect(refused.isError, refused.text).toBe(true);
      expect(refused.text).toContain("A valid call: imports ");
    }

    expect(unknown.text).toContain('No ISIN was given for "OTHER FUND"');
    expect(other.text).toContain('No ISIN was given for "OTHER FUND"');
    expect(wrong.text).toContain("XX0000000003 is no ISIN");
    expect(state.securityNames).toEqual([{ name: NAME, isin: "XX0000000010" }]);
  });

  test("change_isins and forget_isin need a connection allowed to write", async () => {
    const state = given();

    const changed = await imports(
      state,
      { action: "change_isins", isins: [{ name: NAME, isin: "XX0000000002" }] },
      reader,
    );

    const forgotten = await imports(state, { action: "forget_isin", name: NAME }, reader);

    expect([changed.isError, forgotten.isError]).toEqual([true, true]);
    expect(state.securityNames).toEqual([{ name: NAME, isin: "XX0000000010" }]);
  });

  test("their help says what they do", async () => {
    for (const about of ["security_names", "change_isins", "forget_isin"]) {
      const { text, isError } = await imports(fake(), { action: "help", about }, reader);

      expect(isError, text).toBe(false);
      expect(text).toContain(about);
    }
  });

  test("an undone import says the ISINs given with it stay, and where to change them", async () => {
    const state = fake({
      imports: [summary()],
      undoCounts: {
        linesRemoved: 2,
        linesGivenBack: 0,
        transfersRemoved: 0,
        laterOverlapping: 0,
        months: ["2026-10"],
        answersKept: [{ name: NAME, isin: "XX0000000010" }],
      },
    });

    const { text } = await imports(state, { action: "undo", import: idOf(1) });

    expect(text).toContain(`The ISINs given with it stay: "${NAME}": XX0000000010.`);
    expect(text).toContain('imports {"action":"change_isins"');
    expect(text).toContain('imports {"action":"forget_isin"');
    expect(text).toContain("Settings, Investments");
  });
});

describe("imports status", () => {
  test("says the import's step, counts, account and period", async () => {
    const state = fake({
      imports: [summary({ status: "saving", linesAdded: 0 }), summary({ id: idOf(2) })],
    });

    const { text } = await imports(state, { action: "status", import: idOf(1) });

    expect(text).toContain("october.xml (camt053): running: step save (3 of 3).");
    expect(text).toContain("Account: Current account. Period: 2026-10-01 to 2026-10-31.");
    expect(text).toContain("6 lines read: 0 added");
    expect(text).not.toContain("looks empty");
  });

  test("says when the file's balance looked empty and was ignored", async () => {
    const state = fake({ imports: [summary({ balanceIgnored: true })] });
    const { text } = await imports(state, { action: "status", import: idOf(1) });

    expect(text).toContain("The file's balance looks empty and was ignored");
  });

  test("refuses an import the user does not have, pointing to list", async () => {
    const { text, isError } = await imports(fake(), { action: "status", import: idOf(7) });

    expect(isError).toBe(true);
    expect(text).toContain("no import with the id");
    expect(exampleOf(text).action).toBe("list");
  });
});

describe("imports list", () => {
  test("starts with how far each account is imported, the files waiting and the months imported", async () => {
    const state = fake({
      imports: [
        summary({ id: idOf(3), fileName: "card.qif", status: "waiting", waitingFor: "account" }),
        summary({ id: idOf(2), fileName: "december.xml", linesAdded: 3, linesDuplicate: 41 }),
        summary(),
      ],
      history: {
        today: "2026-12-07",
        months: [
          { month: "2026-12", files: 1, linesAdded: 3 },
          { month: "2026-11", files: 6, linesAdded: 58 },
        ],
        accounts: [
          {
            id: SAVINGS.id,
            name: SAVINGS.name,
            kind: "savings",
            asks: "statements",
            importedTo: "2026-11-30",
            behind: true,
          },
          {
            id: CURRENT.id,
            name: CURRENT.name,
            kind: "current",
            asks: "statements",
            importedTo: "2026-12-07",
            behind: false,
          },
          {
            id: idOf(90),
            name: "Mortgage",
            kind: "loan",
            asks: "schedule",
            importedTo: null,
            behind: false,
          },
        ],
        closed: [{ name: "Old savings", closedOn: "2026-12-05" }],
      },
    });

    const first = await imports(state, { action: "list" });

    expect(first.isError).toBe(false);
    expect(first.text).toContain(
      `Accounts, how far each is imported, those behind first:\n- ${SAVINGS.name}: imported to 2026-11-30, behind.\n- ${CURRENT.name}: imported to 2026-12-07.\n- Mortgage: kept by its schedule, asks for no statement.\nOld savings, closed 2026-12-05, asks for nothing more.`,
    );
    expect(first.text).toContain("Waiting for the user: 1 file: card.qif.");
    expect(first.text).toContain(
      "Imported by month: 2026-12: 1 file, 3 new lines; 2026-11: 6 files, 58 new lines.",
    );
    expect(first.text).toContain("Imports, newest first:");

    const older = await imports(state, { action: "list", before: idOf(2) });

    expect(older.text).not.toContain("Accounts, how far");
  });

  test("fifty long imports stay under the limit and write the call for the older ones", async () => {
    const many = Array.from({ length: IMPORTS_LISTED + 1 }, (_, n) =>
      summary({
        id: idOf(n + 1),
        fileName: `${"statement-of-a-very-long-name-".repeat(10)}${n}.xml`,
        account: { id: CURRENT.id, name: "An account with a long name ".repeat(8) },
        linesRead: 12_345,
        linesAdded: 12_000,
        linesDuplicate: 300,
        linesHeld: 45,
      }),
    );

    const state = fake({ imports: many });
    const first = await imports(state, { action: "list" });
    const last = many[IMPORTS_LISTED - 1]?.id ?? "";

    expect(first.isError).toBe(false);
    expect(first.text.length).toBeLessThan(RESULT_LIMIT);
    expect(first.text).not.toContain("Part 1 of");
    expect(first.text.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(50);
    expect(first.text).toContain(`Older imports: imports {"action":"list","before":"${last}"}`);

    const older = await imports(state, { action: "list", before: last });

    expect(older.text).toContain(`Id: ${idOf(IMPORTS_LISTED + 1)}`);
    expect(older.text).toContain("These are all of them.");
  });
});

describe("imports undo", () => {
  test("says what was removed, what counts again, the transfers undone and the later imports that overlap", async () => {
    const state = fake({
      imports: [summary()],
      undoCounts: {
        linesRemoved: 6,
        linesGivenBack: 2,
        transfersRemoved: 1,
        laterOverlapping: 1,
        months: ["2026-10"],
        answersKept: [],
      },
    });

    const { text, isError } = await imports(state, { action: "undo", import: idOf(1) });

    expect(isError).toBe(false);
    expect(text).toContain(
      "Undid the import of october.xml (Current account, 2026-10-01 to 2026-10-31): 6 lines removed.",
    );
    expect(text).toContain("2 lines of other imports count again");
    expect(text).toContain("1 transfers its lines were a side of are undone with them");
    expect(text).toContain("1 later imports of this account overlap its period");
    expect(text).toContain("Importing its file again brings them back.");
  });

  test("says nothing of overlap when no later import overlaps", async () => {
    const state = fake({ imports: [summary()] });
    const { text } = await imports(state, { action: "undo", import: idOf(1) });

    expect(text).toContain("6 lines removed.");
    expect(text).not.toContain("overlap");
    expect(text).not.toContain("count again");
    expect(text).not.toContain("transfers");
  });

  test("refuses an import still running, and one already undone", async () => {
    const state = fake({
      imports: [summary({ status: "reading" }), summary({ id: idOf(2), status: "undone" })],
    });

    const running = await imports(state, { action: "undo", import: idOf(1) });
    const undone = await imports(state, { action: "undo", import: idOf(2) });

    expect(running.isError).toBe(true);
    expect(running.text).toContain("still running");
    expect(exampleOf(running.text).action).toBe("status");
    expect(undone.isError).toBe(true);
    expect(undone.text).toContain("already undone");
  });
});

describe("imports refusals", () => {
  const megabytes = 1024 * 1024;

  const longNames = Array.from({ length: 200 }, (_, n) => ({
    ...CURRENT,
    id: idOf(1000 + n),
    name: `A savings account with a long name ${n}`,
  }));

  const cases: ReadonlyArray<[string, Partial<Fake>, { [key: string]: string | number }, string]> =
    [
      ["empty file", { startFailure: new EmptyFile() }, upload(), "empty"],
      [
        "file too large",
        { startFailure: new FileTooLarge({ bytes: 12 * megabytes, limit: 10 * megabytes }) },
        upload(),
        "10 MB at most",
      ],
      ["unknown format", { startFailure: new UnknownFormat() }, upload(), "Name it with format"],
      ["no file name", {}, { action: "upload", content: CAMT }, "file_name"],
      [
        "unknown account among many",
        { accounts: longNames },
        upload({ account: "Joint" }),
        "Joint",
      ],
      ["bad base64", {}, { action: "upload", file_name: "a.ofx", content_base64: "%%%" }, "base64"],
      ["status without an import", {}, { action: "status" }, "needs import"],
      ["undo of an unknown import", {}, { action: "undo", import: "nope" }, "no import"],
      [
        "profiles of an unknown import",
        {},
        { action: "profiles", import: "nope" },
        "no CSV import",
      ],
      [
        "too many file uploads waiting",
        { createFailure: new TooManyFileUploads({ limit: 5 }) },
        { action: "create_upload", file_name: "a.ofx", size: 100 },
        "5 file uploads waiting already",
      ],
      [
        "a file upload too large",
        { createFailure: new FileTooLarge({ bytes: 12 * megabytes, limit: 10 * megabytes }) },
        { action: "create_upload", file_name: "a.ofx", size: 12 * megabytes },
        "10 MB at most",
      ],
      ["a file upload without a size", {}, { action: "create_upload", file_name: "a.ofx" }, "size"],
      [
        "a file upload used already",
        { uploadFailure: new FileUploadNotFound() },
        { action: "upload", file_upload: UPLOAD_ID },
        "imported already",
      ],
      [
        "a file upload expired",
        { uploadFailure: new FileUploadExpired({ expiresAt: "2026-11-24T10:15:00.000Z" }) },
        { action: "upload", file_upload: UPLOAD_ID },
        "expired at 2026-11-24T10:15:00.000Z",
      ],
      [
        "a file upload not received whole",
        {
          uploadFailure: new FileUploadIncomplete({
            partsReceived: 1,
            parts: 3,
            bytesReceived: 400,
            size: 1000,
          }),
        },
        { action: "upload", file_upload: UPLOAD_ID },
        "1 of 3 part(s), 400 of 1000 bytes",
      ],
      [
        "status of an unknown file upload",
        {},
        { action: "status", file_upload: "nope" },
        "no file upload",
      ],
      [
        "a file upload whose import the queue did not take",
        { uploadFailure: new ImportUnavailable() },
        { action: "upload", file_upload: UPLOAD_ID },
        "the file upload is used",
      ],
    ];

  for (const [name, changes, args, says] of cases) {
    test(`${name}: under ${ERROR_LIMIT} characters, with a valid call`, async () => {
      const { text, isError } = await imports(fake(changes), args);

      expect(isError, name).toBe(true);
      expect(text, name).toContain(says);
      expect(text.length, name).toBeLessThan(ERROR_LIMIT);
      expectValidExample(text);
    });
  }
});

function expectValidExample(text: string) {
  expect(exampleOf(text).action).toMatch(/^(upload|create_upload|status|list|undo|profiles)$/);
}

type CsvProfile = NonNullable<ImportProfileEntry["definition"]>;

const DEBIT_CREDIT: CsvProfile = {
  version: 1,
  separator: ";",
  encoding: "windows-1252",
  skipRows: 3,
  headerRow: true,
  dateFormat: "DD/MM/YYYY",
  decimalMark: ",",
  columns: {
    bookedOn: 1,
    valueOn: 2,
    amount: { kind: "debit-credit", debit: 4, credit: 5 },
    label: 3,
    memo: null,
    bankId: null,
    currency: null,
  },
};

const RIVERSIDE: ImportProfileEntry = {
  source: "stored",
  id: idOf(500),
  name: "Riverside current account",
  institution: "Riverside Bank",
  kind: "statement",
  header: "date;date de valeur;libellé;débit;crédit",
  definition: DEBIT_CREDIT,
  library: null,
};

const BROKEN: ImportProfileEntry = {
  source: "stored",
  id: idOf(501),
  name: "Old card export",
  institution: null,
  kind: "statement",
  header: null,
  definition: null,
  library: null,
};

const US_DEFINITION: CsvProfile = {
  ...DEBIT_CREDIT,
  separator: ",",
  encoding: "utf8",
  skipRows: 0,
  dateFormat: "MM/DD/YYYY",
  decimalMark: ".",
  columns: { ...DEBIT_CREDIT.columns, valueOn: null, amount: { kind: "signed", column: 3 } },
};

/** A profile of the library (#258), as `ImportProfiles.library` lists it. */
const US_STYLE: LibraryEntry = {
  source: "library",
  key: "us-signed",
  name: "US style: one signed amount, month first",
  institution: null,
  kind: "statement",
  header: "date;description;amount;running bal.",
  definition: US_DEFINITION,
  version: 2,
  checked: false,
  description: "Guessed: a common style of US bank export, never checked on a real export.",
  copies: 0,
};

/** The user's copy of it, taken at version 1 and changed since. */
const US_COPY: ImportProfileEntry = {
  source: "stored",
  id: idOf(502),
  name: "My US bank",
  institution: null,
  kind: "statement",
  header: US_STYLE.header,
  definition: { ...US_DEFINITION, skipRows: 1 },
  library: {
    key: "us-signed",
    name: US_STYLE.name,
    version: 1,
    changed: true,
    newer: 2,
    updatedFrom: null,
  },
};

describe("imports profiles", () => {
  test("lists the user's profiles, by name, with what each reads, and points to the library", async () => {
    const state = fake({ profiles: [RIVERSIDE, BROKEN], library: [US_STYLE] });
    const { text, isError } = await imports(state, { action: "profiles" }, reader);

    expect(isError).toBe(false);
    expect(text).toContain(
      "- Riverside current account (Riverside Bank), the user's: separated by semicolons, encoded windows-1252, 3 lines skipped above a header row, dates DD/MM/YYYY, decimal comma, debit in column 4 and credit in column 5.",
    );
    expect(text).toContain("- Old card export, the user's: its definition can no longer be read");
    expect(text).not.toContain("US style");
    expect(text).toContain('imports {"action":"profiles","import":"<a CSV import\'s id>"}');
    expect(text).toContain(
      `Gousset's library has ready-made profiles, none read until taken: imports {"action":"library"}`,
    );
    expect(text).not.toContain(idOf(500));
  });

  test("says a copy of a library profile, its change and the library's newer version", async () => {
    const state = fake({
      profiles: [US_COPY],
      notices: {
        updated: [{ id: idOf(503), name: "PayPal activity", from: 1, to: 2 }],
        newer: [{ id: idOf(502), name: "My US bank", version: 1, newer: 2 }],
      },
    });

    const { text, isError } = await imports(state, { action: "profiles" }, reader);

    expect(isError).toBe(false);
    expect(text).toMatch(
      /^Brought up to date from Gousset's library, never changed by the user: PayPal activity, from version 1 to 2\./,
    );
    expect(text).toContain(
      "Gousset's library has a version 2 of My US bank, which the user changed after taking version 1.",
    );
    expect(text).toContain('imports {"action":"update_profile","profile":"My US bank"}');
    expect(text).toContain('imports {"action":"keep_profile","profile":"My US bank"}');
    expect(text).toContain(
      "- My US bank, the user's, from the library (us-signed, version 1, changed by the user; the library has a version 2):",
    );

    // A read says it, and forgets nothing: only a write does.
    expect(state.acknowledged).toEqual([]);
  });

  test("an import's answer says once the copies brought up to date, a write", async () => {
    const state = fake({
      notices: {
        updated: [{ id: idOf(503), name: "PayPal activity", from: 1, to: 2 }],
        newer: [],
      },
    });

    const { text, isError } = await imports(state, {
      action: "upload",
      file_name: "october.xml",
      content: "<Document/>",
    });

    expect(isError, text).toBe(false);
    expect(text).toMatch(
      /^Brought up to date from Gousset's library, never changed by the user: PayPal activity, from version 1 to 2\.\n\nImported october\.xml/,
    );
    expect(state.acknowledged).toEqual([idOf(503)]);
  });

  test("says a profile whose export reaches the day it is imported (#264)", async () => {
    const reaching: ImportProfileEntry = {
      ...RIVERSIDE,
      definition: { ...DEBIT_CREDIT, reachesImportDay: true },
    };

    const { text, isError } = await imports(
      fake({ profiles: [reaching] }),
      { action: "profiles" },
      reader,
    );

    expect(isError).toBe(false);
    expect(text).toContain(
      "debit in column 4 and credit in column 5, the export reaching the day it is imported.",
    );
  });

  test("says PayPal's activity is read by its columns' names, its completed rows only", async () => {
    const paypal: ImportProfileEntry = {
      source: "stored",
      id: idOf(504),
      name: "PayPal activity",
      institution: null,
      kind: "statement",
      header: "date;time;timezone;name",
      definition: { ...DEBIT_CREDIT, separator: ",", layout: "paypal-activity" },
      library: null,
    };

    const { text, isError } = await imports(
      fake({ profiles: [paypal] }),
      { action: "profiles" },
      reader,
    );

    expect(isError).toBe(false);
    expect(text).toContain(
      "- PayPal activity, the user's: PayPal's activity export, its columns found by their names in English or French, the completed rows that moved the balance in the account's currency, a payment in another currency by its conversion; days and amounts read as the file writes them.",
    );

    // Its user chooses the export's columns: a file is PayPal's by the names of those it always has.
    expect(text).not.toContain("A CSV file whose header row is a profile's is read with it");
    expect(text).toContain(
      "or, for PayPal activity and a profile that finds its columns by their names, whose header row names those columns among any others.",
    );

    const fitting = await imports(
      fake({
        profilesFor: {
          [idOf(5)]: {
            fileName: "Download.CSV",
            status: "done",
            used: paypal,
            fitting: [{ profile: paypal, by: "header" }],
            library: [],
          },
        },
      }),
      { action: "profiles", import: idOf(5) },
      reader,
    );

    expect(fitting.isError).toBe(false);
    expect(fitting.text).toContain(
      "- PayPal activity, the user's: the file's header row names PayPal's mandatory columns.",
    );
    expect(fitting.text).not.toContain("its header row is the file's");
  });

  test("with an import, says which profiles read its file, the library's that would, and the one it used", async () => {
    const state = fake({
      profilesFor: {
        [idOf(3)]: {
          fileName: "export.csv",
          status: "done",
          used: RIVERSIDE,
          fitting: [
            { profile: RIVERSIDE, by: "header" },
            { profile: { ...BROKEN, definition: DEBIT_CREDIT }, by: "test-read" },
          ],
          library: [{ profile: US_STYLE, by: "header" }],
        },
      },
    });

    const { text, isError } = await imports(state, { action: "profiles", import: idOf(3) }, reader);

    expect(isError).toBe(false);
    expect(text).toContain("Profiles that read export.csv:");
    expect(text).toContain(
      "- Riverside current account (Riverside Bank), the user's: its header row is the file's.",
    );
    expect(text).toContain(
      "- Old card export, the user's: a test read of the file's first lines succeeds.",
    );
    expect(text).toContain("Gousset's library has profiles that would read it:");
    expect(text).toContain(
      `- ${US_STYLE.name}, in Gousset's library, not the user's until taken: its header row is the file's. Take it: imports {"action":"take_profile","profile":"us-signed"}`,
    );
    expect(text).toContain("This import read its file with Riverside current account.");
  });

  test("with an import no profile reads, says the import screen proposes its columns, and the library", async () => {
    const state = fake({
      profilesFor: {
        [idOf(4)]: {
          fileName: "odd.csv",
          status: "waiting",
          used: null,
          fitting: [],
          library: [],
        },
      },
    });

    const { text, isError } = await imports(state, { action: "profiles", import: idOf(4) });

    expect(isError).toBe(false);
    expect(text).toContain("No profile of the user's reads odd.csv");
    expect(text).toContain("import screen");
    expect(text).toContain(
      'No profile of Gousset\'s library reads it either: imports {"action":"library"}',
    );
    expect(text).toContain("No profile has read it yet (it is waiting).");
  });

  test("with a done import that names no profile, says it may have used one deleted since", async () => {
    const state = fake({
      profilesFor: {
        [idOf(5)]: { fileName: "gone.csv", status: "done", used: null, fitting: [], library: [] },
      },
    });

    const { text, isError } = await imports(state, { action: "profiles", import: idOf(5) });

    expect(isError).toBe(false);
    expect(text).toContain(
      "This import names no profile Gousset still has: its columns were detected or confirmed on Gousset's import screen, or the profile it used was deleted since.",
    );
  });

  test("with an import read by a library profile not taken, says so", async () => {
    const state = fake({
      profilesFor: {
        [idOf(6)]: { fileName: "us.csv", status: "done", used: US_STYLE, fitting: [], library: [] },
      },
    });

    const { text } = await imports(state, { action: "profiles", import: idOf(6) });

    expect(text).toContain(
      `This import read its file with ${US_STYLE.name}, from Gousset's library, without taking it.`,
    );
  });
});

describe("imports library", () => {
  test("lists the library's profiles, each with its key, version, and checked or guessed", async () => {
    const state = fake({ library: [{ ...US_STYLE, copies: 2 }] });
    const { text, isError } = await imports(state, { action: "library" }, reader);

    expect(isError).toBe(false);
    expect(text).toContain(
      "- US style: one signed amount, month first (us-signed), version 2, guessed, an account's statement, 2 profiles of the user's a copy of it: Guessed: a common style of US bank export, never checked on a real export.",
    );
    expect(text).toContain('imports {"action":"take_profile","profile":"fr-debit-credit"}');
  });

  test("shows one by its key or name, with its profile file", async () => {
    const state = fake({ library: [US_STYLE] });

    for (const profile of ["us-signed", "us STYLE: one signed amount, month first"]) {
      const { text, isError } = await imports(state, { action: "library", profile }, reader);

      expect(isError, text).toBe(false);
      expect(text).toContain(
        "It recognises the files whose header row is: date;description;amount;running bal.",
      );
      expect(text).toContain('"dateFormat": "MM/DD/YYYY"');
      expect(text).toContain('imports {"action":"take_profile","profile":"us-signed"}');
    }

    const unknown = await imports(state, { action: "library", profile: "nope" }, reader);

    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain(
      "Gousset's library has no profile nope. Its profiles' keys: us-signed.",
    );
  });

  test("take_profile copies one into the user's profiles, needing a connection allowed to write", async () => {
    const state = fake({ library: [US_STYLE] });

    const refused = await imports(state, { action: "take_profile", profile: "us-signed" }, reader);

    expect(refused.isError).toBe(true);
    expect(state.taken).toEqual([]);

    const { text, isError } = await imports(state, {
      action: "take_profile",
      profile: "US style: one signed amount, month first",
    });

    expect(isError, text).toBe(false);
    expect(state.taken).toEqual(["us-signed"]);
    expect(text).toContain(
      "Took US style: one signed amount, month first from Gousset's library (version 2): it is now one of the user's profiles",
    );
  });

  test("update_profile and keep_profile choose a changed copy's version, refused on another profile", async () => {
    const state = fake({ profiles: [US_COPY, RIVERSIDE] });

    const updated = await imports(state, { action: "update_profile", profile: "my us bank" });
    const kept = await imports(state, { action: "keep_profile", profile: "My US bank" });

    const other = await imports(state, {
      action: "keep_profile",
      profile: "Riverside current account",
    });

    expect(updated.isError, updated.text).toBe(false);
    expect(updated.text).toContain("My US bank now reads as the library's version 2");
    expect(kept.isError, kept.text).toBe(false);
    expect(kept.text).toContain("Kept My US bank as the user changed it");
    expect(state.versionChoices).toEqual([
      { id: idOf(502), keep: false },
      { id: idOf(502), keep: true },
    ]);
    expect(other.isError).toBe(true);
    expect(other.text).toContain("The user has no copy of a library profile named Riverside");
  });

  test("a CSV waiting for its columns points to the library", async () => {
    const waitingCsv = summary({
      id: idOf(41),
      fileName: "releve.csv",
      format: "csv",
      status: "waiting",
      waitingFor: "profile",
      linesRead: 0,
      linesAdded: 0,
    });

    const { text, isError } = await imports(fake({ started: waitingCsv }), {
      action: "upload",
      file_name: "releve.csv",
      content: "Date;Libellé\n",
      account: "Current account",
    });

    expect(isError, text).toBe(false);
    expect(text).toContain("waits for its CSV columns to be confirmed");
    expect(text).toContain('imports {"action":"library"}');
    expect(text).toContain(`imports {"action":"profiles","import":"${idOf(41)}"}`);
  });

  test("a long list stays under the limit, in parts that write the next call", async () => {
    const many = Array.from({ length: 400 }, (_, n) => ({
      ...RIVERSIDE,
      id: idOf(1000 + n),
      name: `${"A profile with a very long name ".repeat(6)}${n}`,
      institution: "An institution with a long name ".repeat(4),
    }));

    const { text, isError } = await imports(fake({ profiles: many }), { action: "profiles" });

    expect(isError).toBe(false);
    expect(text.length).toBeLessThan(RESULT_LIMIT);
    expect(text).toContain('"cursor"');
  });
});

describe("imports profiles written by an agent", () => {
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(CsvDefinition));

  /** A broker's file waiting for its columns, in the user's PEA. */
  const waiting = summary({
    id: idOf(40),
    fileName: "harbour.csv",
    format: "csv",
    status: "waiting",
    waitingFor: "profile",
    account: { id: idOf(902), name: "Harbour PEA" },
    periodFrom: null,
    periodTo: null,
    linesRead: 0,
    linesAdded: 0,
  });

  const reading: CsvPreview = {
    rows: [
      ["Day", "What", "ISIN", "Name", "Units", "Price", "Cash"],
      ["01/12/2026", "Versement", "", "", "", "", "500,00"],
    ],
    header: "day;what;isin;name;units;price;cash",
    currency: "EUR",
    read: {
      lines: [
        { position: 1, bookedOn: "2026-12-01", label: "", amountMinor: 50_000, kind: "deposit" },
      ],
    },
  };

  const refusing: CsvPreview = {
    ...reading,
    read: {
      refused: { error: "InvalidField", line: 2, column: 2, field: "kind", text: "Versement" },
    },
  };

  const written = { import: idOf(40), profile_json: PROFILE_EXAMPLE };

  test("its examples are profiles Gousset reads: a broker's operations and a statement", () => {
    expect(decode(PROFILE_EXAMPLE)).toMatchObject({ version: 2, reads: "operations" });
    expect(decode(STATEMENT_EXAMPLE)).toMatchObject({ version: 1 });
  });

  test("test_profile reads the waiting file with the profile written, its first row numbered", async () => {
    const state = fake({ imports: [waiting], preview: reading });
    const { text, isError } = await imports(state, { action: "test_profile", ...written }, reader);

    expect(isError).toBe(false);
    expect(text).toContain('First row: 1 "Day", 2 "What", 3 "ISIN"');
    expect(text).toContain("- 2026-12-01, deposit, , 500.00 EUR");
    expect(state.readWith).toEqual([decode(PROFILE_EXAMPLE)]);
  });

  test("test_profile says where the profile fails, and refuses JSON that is no profile", async () => {
    const refused = await imports(fake({ imports: [waiting], preview: refusing }), {
      action: "test_profile",
      ...written,
    });

    const invalid = await imports(fake({ imports: [waiting], preview: reading }), {
      action: "test_profile",
      import: idOf(40),
      profile_json: '{"version":2,"reads":"operations"}',
    });

    expect(refused.isError).toBe(false);
    expect(refused.text).toContain(
      'The profile does not read this file: InvalidField at line 2, column 2, field kind, value "Versement".',
    );
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toContain("profile_json is no profile Gousset reads");
    expect(invalid.text.length).toBeLessThan(ERROR_LIMIT);
    expect(exampleOf(invalid.text).profile_json).toBe(PROFILE_EXAMPLE);
  });

  test("save_profile keeps it with the file's header once it reads the file, never before", async () => {
    const before = fake({ imports: [waiting], preview: refusing });

    const refused = await imports(before, {
      action: "save_profile",
      name: "Harbour broker",
      ...written,
    });

    const state = fake({ imports: [waiting], preview: reading });

    const { text, isError } = await imports(state, {
      action: "save_profile",
      name: "Harbour broker",
      ...written,
    });

    expect(refused.isError).toBe(true);
    expect(before.saved).toEqual([]);
    expect(isError).toBe(false);
    expect(state.saved).toEqual([
      {
        name: "Harbour broker",
        institution: null,
        definition: decode(PROFILE_EXAMPLE),
        header: reading.header,
        fromLibrary: null,
      },
    ]);
    expect(text).toContain("Saved Harbour broker as the user's profile, for a broker's operations");
    expect(text).toContain(
      `imports {"action":"confirm","import":"${idOf(40)}","profile":"Harbour broker"}`,
    );
  });

  test("save_profile and confirm need a connection allowed to write; test_profile reads", async () => {
    const state = fake({ imports: [waiting], preview: reading });

    const save = await imports(state, { action: "save_profile", name: "X", ...written }, reader);
    const confirmed = await imports(state, { action: "confirm", ...written }, reader);

    expect(save.isError).toBe(true);
    expect(confirmed.isError).toBe(true);
    expect(state.saved).toEqual([]);
    expect(state.resumed).toEqual([]);
  });

  test("confirm imports the waiting file with a saved profile by its name, or one written", async () => {
    const done = summary({
      id: idOf(40),
      fileName: "harbour.csv",
      format: "csv",
      reads: "operations",
      profile: "Harbour broker",
      account: { id: idOf(902), name: "Harbour PEA" },
      linesRead: 1,
      linesAdded: 1,
    });

    const stored: ImportProfileEntry = {
      source: "stored",
      id: idOf(700),
      name: "Harbour broker",
      institution: null,
      kind: "operations",
      header: reading.header,
      definition: decode(PROFILE_EXAMPLE),
      library: null,
    };

    const byName = fake({
      imports: [waiting],
      preview: reading,
      settled: done,
      profiles: [stored],
    });

    const named = await imports(byName, {
      action: "confirm",
      import: idOf(40),
      profile: "harbour BROKER",
    });

    const byJson = fake({ imports: [waiting], preview: reading, settled: done });
    const json = await imports(byJson, { action: "confirm", ...written });

    expect(named.isError, named.text).toBe(false);
    expect(named.text).toContain("Imported harbour.csv into Harbour PEA");
    expect(named.text).toContain("Read as a broker's operations with Harbour broker.");
    expect(byName.resumed).toEqual([
      {
        importId: idOf(40),
        answers: { accountId: null, csvProfile: null, profile: { kind: "stored", id: idOf(700) } },
      },
    ]);
    expect(json.isError, json.text).toBe(false);
    expect(byJson.resumed[0]?.answers).toEqual({
      accountId: null,
      csvProfile: decode(PROFILE_EXAMPLE),
      profile: null,
    });
  });

  test("confirm refuses a profile that does not read the file, and an unknown name", async () => {
    const unread = fake({ imports: [waiting], preview: refusing });
    const refused = await imports(unread, { action: "confirm", ...written });

    const unknown = await imports(fake({ imports: [waiting], preview: reading }), {
      action: "confirm",
      import: idOf(40),
      profile: "Nobody's",
    });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("InvalidField at line 2, column 2");
    expect(unread.resumed).toEqual([]);
    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("The user has no profile named Nobody's");
  });
});
