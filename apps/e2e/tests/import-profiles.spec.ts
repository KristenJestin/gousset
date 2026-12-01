import { LIBRARY, ProfileTooLong, TooManyProfiles, profileLibraryOf } from "@gousset/core";
import type { ImportProfileEntry } from "@gousset/core";
import { importProfile } from "@gousset/db/schema/ledger";
import { encodeWindows1252 } from "@gousset/fixture";
import { eq } from "drizzle-orm";
import { Effect } from "effect";

import { addUser } from "../src/auth";
import { importsOn } from "../src/imports";
import { expect, test } from "../src/test";
import { openUserData } from "../src/user-data";

// Issue #19: a user's CSV profiles, kept, shared as files and chosen by the import's job, on the
// worker's database, through `@gousset/core` as the import screen and the job reach it; and #258,
// the library of profiles none reads until the user takes it, and its newer versions. The accounts
// and profiles belong to a user of this file's own.

/** How a profile reads a file: `@gousset/import`'s `CsvProfile`, as core lists it. */
type CsvProfile = NonNullable<ImportProfileEntry["definition"]>;

let data: ReturnType<typeof openUserData>;
let imports: ReturnType<typeof importsOn>;
let owner = "";

test.beforeAll(async ({ app, user }) => {
  const importer = await addUser(app.baseURL, user, {
    name: "Charlie Example",
    email: `charlie.profiles.worker${app.slot}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-charlie-password-${app.slot}`,
  });

  data = openUserData(app.database);
  imports = importsOn(data);
  owner = await data.ownerOf(importer.email);
});

test.afterAll(async () => {
  await data.close();
});

/** A user of the test's own, for one that counts or orders every profile the user keeps. */
async function ownerOfItsOwn(
  baseURL: string,
  admin: Parameters<typeof addUser>[1],
  slot: number,
  name: string,
): Promise<string> {
  const added = await addUser(baseURL, admin, {
    name: `${name} Example`,
    email: `${name.toLowerCase()}.profiles.worker${String(slot)}.${crypto.randomUUID().slice(0, 8)}@example.com`,
    password: `e2e-${name.toLowerCase()}-password-${String(slot)}`,
  });

  return data.ownerOf(added.email);
}

/** How the invented pipe exports below read: ISO days, one signed amount, the label last. */
const pipeProfile: CsvProfile = {
  version: 1,
  separator: "|",
  encoding: "utf8",
  skipRows: 0,
  headerRow: true,
  dateFormat: "YYYY-MM-DD",
  decimalMark: ".",
  columns: {
    bookedOn: 1,
    valueOn: null,
    amount: { kind: "signed", column: 2 },
    label: 3,
    memo: null,
    bankId: null,
    currency: null,
  },
};

/** An invented export with the header `Day|Money|What`. */
const pipeExport = (fileName: string, day: string) => ({
  fileName,
  contents: `Day|Money|What\n${day}|-12.50|EXAMPLE BAKERY\n${day}|-30.00|EXAMPLE BOOKSHOP\n`,
});

/**
 * An invented French export whose days are all the 12th or before: detection cannot tell the day
 * from the month, and the import waits for the user unless a profile of his recognises it. Its
 * header may be the French style's Gousset shipped until 0.6, which its library keeps.
 */
const frenchExport = (fileName: string, header: string) => ({
  fileName,
  bytes: encodeWindows1252(
    [
      "Relevé de compte",
      "Compte courant",
      "Période du 01/12/2026 au 12/12/2026",
      header,
      '01/12/2026;01/12/2026;"CB MARCHÉ DES HALLES";18,40;',
      '03/12/2026;03/12/2026;"VIR SEPA DOMINIQUE EXEMPLE";;75,00',
      "",
    ].join("\r\n"),
  ),
});

const FRENCH_HEADER = "Date;Date de valeur;Libellé;Débit;Crédit";

const saved = (entry: ImportProfileEntry) => {
  if (entry.source !== "stored") {
    throw new Error("A saved profile is the user's own.");
  }

  return entry;
};

test("a profile saved from a preview reads the next file with its header, and the import says so", async () => {
  const accountId = await imports.createAccount(owner, "Pipe account");

  const profile = saved(
    await imports.withProfiles((profiles) =>
      profiles.save(owner, {
        name: "  Pipe export  ",
        institution: "Example Credit Union",
        definition: pipeProfile,
        header: "day;money;what",
        fromLibrary: null,
      }),
    ),
  );

  expect(profile.name).toBe("Pipe export");

  const done = await imports.importFile(owner, accountId, pipeExport("pipe.csv", "2026-12-04"));

  expect(done).toMatchObject({ status: "done", linesRead: 2, linesAdded: 2 });
  expect(await imports.profileOf(owner, done.id)).toEqual({
    profileId: profile.id,
    shippedProfile: null,
  });

  const fit = await imports.withProfiles((profiles) => profiles.forImport(owner, done.id));

  expect(fit.used).toMatchObject({ source: "stored", id: profile.id });
  expect(fit.fitting).toContainEqual({
    profile: expect.objectContaining({ id: profile.id }),
    by: "header",
  });
});

test("no library profile reads a file until taken; taken, it reads it, the user's own first when it has the header", async ({
  app,
  user,
}) => {
  const own = await ownerOfItsOwn(app.baseURL, user, app.slot, "Gael");
  const accountId = await imports.createAccount(own, "French account");
  const waiting = await imports.importFile(own, accountId, frenchExport("a.csv", FRENCH_HEADER));

  // Gousset ships no profile: the French style is the library's, and reads nothing on its own.
  expect(waiting).toMatchObject({ status: "waiting", waitingFor: "profile" });

  const fit = await imports.withProfiles((profiles) => profiles.forImport(own, waiting.id));

  expect(fit.fitting).toEqual([]);
  expect(fit.library).toContainEqual({
    profile: expect.objectContaining({ source: "library", key: "fr-debit-credit", copies: 0 }),
    by: "header",
  });

  const taken = saved(
    await imports.withProfiles((profiles) => profiles.take(own, "fr-debit-credit")),
  );

  expect(taken).toMatchObject({
    name: "French style: debit and credit columns",
    header: "date;date de valeur;libellé;débit;crédit",
    library: { key: "fr-debit-credit", version: 1, changed: false, newer: null },
  });

  const read = await imports.importFile(own, accountId, frenchExport("b.csv", FRENCH_HEADER));

  expect(read).toMatchObject({ status: "done", linesAdded: 2 });
  expect(await imports.profileOf(own, read.id)).toEqual({
    profileId: taken.id,
    shippedProfile: null,
  });

  // A profile of the user's own with the same header, saved since, comes first.
  const mine = saved(
    await imports.withProfiles((profiles) =>
      profiles.save(own, {
        name: "My French bank",
        institution: null,
        definition: frenchDefinition(),
        header: taken.header,
        fromLibrary: null,
      }),
    ),
  );

  const again = await imports.importFile(own, accountId, frenchExport("c.csv", FRENCH_HEADER));

  expect(again).toMatchObject({ status: "done", linesDuplicate: 2 });
  expect(await imports.profileOf(own, again.id)).toEqual({
    profileId: mine.id,
    shippedProfile: null,
  });
});

/**
 * The library with its French style at version 2, its header another: what a later update would
 * bring. A copy keeps its own header, the one of the files the user took it for.
 */
const LIBRARY_2 = LIBRARY.map((each) =>
  each.key === "fr-debit-credit"
    ? {
        ...each,
        version: 2,
        header: "date;date de valeur;libellé;débit;crédit;solde",
        profile: { ...each.profile, description: "Checked: an invented export, for a test." },
      }
    : each,
);

/** The library's French style as it ships, version 1. */
function libraryFrench() {
  const found = LIBRARY.find((each) => each.key === "fr-debit-credit");

  if (found === undefined) {
    throw new Error("The library has no French style.");
  }

  return found.profile;
}

test("a copy never changed takes the library's newer version, said once; a changed one is told until the user chooses", async ({
  app,
  user,
}) => {
  const own = await ownerOfItsOwn(app.baseURL, user, app.slot, "Hana");

  const unchanged = saved(
    await imports.withProfiles((profiles) => profiles.take(own, "fr-debit-credit")),
  );

  const changed = async (name: string) =>
    saved(
      await imports.withProfiles((profiles) =>
        profiles.save(own, {
          name,
          institution: null,
          definition: { ...frenchDefinition(), skipRows: 2 },
          header: null,
          fromLibrary: "fr-debit-credit",
        }),
      ),
    );

  const kept = await changed("Changed, kept");
  const updated = await changed("Changed, then updated");

  // Saved from a preview of the user's own file, the definition untouched: a copy never changed,
  // which recognises the header of his file, not the library's.
  const ownHeader = saved(
    await imports.withProfiles((profiles) =>
      profiles.save(own, {
        name: "Own header",
        institution: null,
        definition: libraryFrench(),
        header: "date;valeur;libellé;débit;crédit",
        fromLibrary: "fr-debit-credit",
      }),
    ),
  );

  expect(ownHeader.library).toMatchObject({ version: 1, changed: false });

  expect(kept.library).toMatchObject({ version: 1, changed: true, newer: null });

  // The update brings the library's version 2. A read writes nothing: it says what will be taken.
  const later = importsOn(data, profileLibraryOf(LIBRARY_2));
  const read = await later.withProfiles((profiles) => profiles.list(own));

  const pending = read.find((entry) => entry.source === "stored" && entry.id === unchanged.id);

  expect(pending).toMatchObject({
    library: { version: 1, changed: false, newer: 2, updatedFrom: null },
  });

  // A write (an import's job, or the import screen showing what to say) brings it up to date.
  await later.withProfiles((profiles) => profiles.refresh(own));

  const listed = await later.withProfiles((profiles) => profiles.list(own));
  const byId = (id: string) => listed.find((entry) => entry.source === "stored" && entry.id === id);

  expect(byId(unchanged.id)).toMatchObject({
    definition: expect.objectContaining({
      description: "Checked: an invented export, for a test.",
    }),
    header: "date;date de valeur;libellé;débit;crédit",
    library: { version: 2, changed: false, newer: null, updatedFrom: 1 },
  });
  expect(byId(ownHeader.id)).toMatchObject({
    header: "date;valeur;libellé;débit;crédit",
    library: { version: 2, changed: false, newer: null, updatedFrom: 1 },
  });
  expect(byId(kept.id)).toMatchObject({
    definition: expect.objectContaining({ skipRows: 2 }),
    library: { version: 1, changed: true, newer: 2 },
  });

  const notices = await later.withProfiles((profiles) => profiles.notices(own));

  const newer = notices.newer.map((each) => each.id).toSorted();

  expect(notices.updated).toEqual([
    { id: unchanged.id, name: unchanged.name, from: 1, to: 2 },
    { id: ownHeader.id, name: "Own header", from: 1, to: 2 },
  ]);
  expect(newer).toEqual([kept.id, updated.id].toSorted());

  // A read forgets nothing; said by a write, it is not said again.
  const unread = await later.withProfiles((profiles) => profiles.notices(own));

  expect(unread.updated).toHaveLength(2);

  await later.withProfiles((profiles) => profiles.acknowledge(own, [unchanged.id, ownHeader.id]));

  const again = await later.withProfiles((profiles) => profiles.notices(own));

  expect(again.updated).toEqual([]);

  await later.withProfiles((profiles) => profiles.keepOwn(own, kept.id));

  const took = await later.withProfiles((profiles) => profiles.takeNewer(own, updated.id));

  expect(took).toMatchObject({
    definition: expect.objectContaining({ skipRows: 3 }),
    library: { version: 2, changed: false, newer: null },
  });

  const after = await later.withProfiles((profiles) => profiles.notices(own));

  expect(after).toEqual({ updated: [], newer: [] });

  const keptAfter = await later.withProfiles((profiles) =>
    profiles.show(own, { kind: "stored", id: kept.id }),
  );

  expect(keptAfter).toMatchObject({
    definition: expect.objectContaining({ skipRows: 2 }),
    library: { version: 1, changed: true, newer: null },
  });
});

test("a file no profile knows is read as detection proposes, with no profile recorded", async () => {
  const accountId = await imports.createAccount(owner, "Detected account");

  const done = await imports.importFile(owner, accountId, {
    fileName: "detected.csv",
    contents: "Booking date;Label;Amount\n2026-12-14;EXAMPLE GROCER;-12,40\n",
  });

  expect(done).toMatchObject({ status: "done", linesAdded: 1 });
  expect(await imports.profileOf(owner, done.id)).toEqual({
    profileId: null,
    shippedProfile: null,
  });
});

test("resuming a waiting import with a library key or a stored id reads it with that profile", async () => {
  const accountId = await imports.createAccount(owner, "Resumed account");
  const header = "Date;Valeur;Libellé;Débit;Crédit";

  const waitingFor = async (fileName: string) => {
    const { started } = await imports.keep(owner, accountId, frenchExport(fileName, header));

    await imports.run(owner, started.id);

    const waiting = await imports.show(owner, started.id);

    expect(waiting).toMatchObject({ status: "waiting", waitingFor: "profile" });

    return waiting.id;
  };

  const first = await waitingFor("first.csv");

  // The key of a profile shipped until 0.6, as a waiting import of then names it: the library's.
  await imports.resumeWith(owner, first, {
    accountId: null,
    csvProfile: null,
    profile: { kind: "library", key: "fr-debit-credit" },
  });
  await imports.run(owner, first);

  expect(await imports.show(owner, first)).toMatchObject({ status: "done", linesAdded: 2 });
  expect(await imports.profileOf(owner, first)).toEqual({
    profileId: null,
    shippedProfile: "fr-debit-credit",
  });

  const own = saved(
    await imports.withProfiles((profiles) =>
      profiles.importFile(owner, {
        name: "Shared French profile",
        institution: null,
        content: JSON.stringify(frenchDefinition()),
      }),
    ),
  );

  const second = await waitingFor("second.csv");

  await imports.resumeWith(owner, second, {
    accountId: null,
    csvProfile: null,
    profile: { kind: "stored", id: own.id },
  });
  await imports.run(owner, second);

  expect(await imports.show(owner, second)).toMatchObject({ status: "done", linesDuplicate: 2 });
  expect(await imports.profileOf(owner, second)).toEqual({
    profileId: own.id,
    shippedProfile: null,
  });

  // A profile with no header fits the file by a test read of its top.
  const fit = await imports.withProfiles((profiles) => profiles.forImport(owner, second));

  expect(fit.fitting).toContainEqual({
    profile: expect.objectContaining({ id: own.id }),
    by: "test-read",
  });

  await imports.withProfiles((profiles) => profiles.remove(owner, own.id));
});

/** The French style's definition, as shipped until 0.6. */
function frenchDefinition(): CsvProfile {
  return {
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
}

test("a profile is listed, renamed, exported, imported back and deleted", async () => {
  const profile = saved(
    await imports.withProfiles((profiles) =>
      profiles.save(owner, {
        name: "To share",
        institution: "Example Savings Bank",
        definition: pipeProfile,
        header: null,
        fromLibrary: null,
      }),
    ),
  );

  const renamed = await imports.withProfiles((profiles) =>
    profiles.rename(owner, profile.id, "Shared pipe export"),
  );

  expect(renamed.name).toBe("Shared pipe export");

  const file = await imports.withProfiles((profiles) =>
    profiles.exportFile(owner, { kind: "stored", id: profile.id }),
  );

  expect(file.fileName).toBe("shared-pipe-export.gousset-profile.json");
  expect(JSON.parse(file.content)).toEqual(pipeProfile);

  const copy = saved(
    await imports.withProfiles((profiles) =>
      profiles.importFile(owner, { name: "A copy", institution: null, content: file.content }),
    ),
  );

  expect(copy).toMatchObject({ definition: pipeProfile, header: null, institution: null });

  const listed = await imports.withProfiles((profiles) => profiles.list(owner));
  const names = listed.map((entry) => `${entry.source} ${entry.name}`);

  expect(names).toEqual(expect.arrayContaining(["stored A copy", "stored Shared pipe export"]));
  // The user's only: the library's are listed apart, and none is shipped.
  expect(listed.every((entry) => entry.source === "stored")).toBe(true);

  const refusedFile = await imports.withProfiles((profiles) =>
    Effect.flip(
      profiles.importFile(owner, {
        name: "Wrong",
        institution: null,
        content: JSON.stringify({ ...pipeProfile, separator: "#" }),
      }),
    ),
  );

  expect(refusedFile._tag).toBe("InvalidProfileFile");

  const refusedName = await imports.withProfiles((profiles) =>
    Effect.flip(profiles.rename(owner, copy.id, "   ")),
  );

  expect(refusedName._tag).toBe("ProfileNameMissing");

  for (const id of [profile.id, copy.id]) {
    await imports.withProfiles((profiles) => profiles.remove(owner, id));
  }

  const gone = await imports.withProfiles((profiles) =>
    Effect.flip(profiles.show(owner, { kind: "stored", id: profile.id })),
  );

  expect(gone._tag).toBe("ProfileNotFound");
});

test("the profiles that read an import come in the order the job tries them, the first the one it used", async ({
  app,
  user,
}) => {
  const own = await ownerOfItsOwn(app.baseURL, user, app.slot, "Erin");
  const accountId = await imports.createAccount(own, "Ordered account");

  const save = async (name: string, header: string | null) =>
    saved(
      await imports.withProfiles((profiles) =>
        profiles.save(own, {
          name,
          institution: null,
          definition: pipeProfile,
          header,
          fromLibrary: null,
        }),
      ),
    );

  const older = await save("Alpha older", "day;money;what");
  await save("Middle without header", null);
  const newer = await save("Zulu newer", "day;money;what");

  // The older one was saved a year before: the most recently updated is tried first.
  await data.asUser(own, (transaction) =>
    transaction
      .update(importProfile)
      .set({ updatedAt: new Date("2025-12-01T00:00:00Z") })
      .where(eq(importProfile.id, older.id)),
  );

  const done = await imports.importFile(own, accountId, pipeExport("ordered.csv", "2026-12-07"));

  expect(await imports.profileOf(own, done.id)).toEqual({
    profileId: newer.id,
    shippedProfile: null,
  });

  const fit = await imports.withProfiles((profiles) => profiles.forImport(own, done.id));

  expect(fit.fitting.map(({ profile, by }) => `${profile.name} ${by}`)).toEqual([
    "Zulu newer header",
    "Alpha older header",
    "Middle without header test-read",
  ]);
});

test("a user keeps fifty profiles at most: one more is refused, saved or imported", async ({
  app,
  user,
}) => {
  const own = await ownerOfItsOwn(app.baseURL, user, app.slot, "Frankie");

  await data.asUser(own, (transaction) =>
    transaction.insert(importProfile).values(
      Array.from({ length: 50 }, (_, n) => ({
        userId: own,
        name: `Kept profile ${String(n + 1)}`,
        definition: pipeProfile,
      })),
    ),
  );

  const draft = {
    name: "One more",
    institution: null,
    definition: pipeProfile,
    header: null,
    fromLibrary: null,
  };

  const refusedSave = await imports.withProfiles((profiles) =>
    Effect.flip(profiles.save(own, draft)),
  );

  expect(refusedSave).toEqual(new TooManyProfiles({ limit: 50 }));

  const refusedImport = await imports.withProfiles((profiles) =>
    Effect.flip(
      profiles.importFile(own, {
        name: "One more",
        institution: null,
        content: JSON.stringify(pipeProfile),
      }),
    ),
  );

  expect(refusedImport).toEqual(new TooManyProfiles({ limit: 50 }));

  const [first] = await imports.withProfiles((profiles) => profiles.list(own));

  if (first?.source !== "stored") {
    throw new Error("The user's profiles come first.");
  }

  await imports.withProfiles((profiles) => profiles.remove(own, first.id));

  expect(await imports.withProfiles((profiles) => profiles.save(own, draft))).toMatchObject({
    name: "One more",
  });
});

test("a profile's name, institution, header and shared file are refused past their length", async () => {
  const draft = {
    name: "Long",
    institution: null,
    definition: pipeProfile,
    header: null,
    fromLibrary: null,
  };

  const refused = await imports.withProfiles((profiles) =>
    Effect.all([
      Effect.flip(profiles.save(owner, { ...draft, name: "n".repeat(101) })),
      Effect.flip(profiles.save(owner, { ...draft, institution: "i".repeat(101) })),
      Effect.flip(profiles.save(owner, { ...draft, header: "h".repeat(10_001) })),
      Effect.flip(
        profiles.importFile(owner, {
          name: "Long file",
          institution: null,
          content: `${JSON.stringify(pipeProfile)}${" ".repeat(64 * 1024)}`,
        }),
      ),
    ]),
  );

  expect(refused).toEqual([
    new ProfileTooLong({ field: "name", limit: 100 }),
    new ProfileTooLong({ field: "institution", limit: 100 }),
    new ProfileTooLong({ field: "header", limit: 10_000 }),
    new ProfileTooLong({ field: "file", limit: 65_536 }),
  ]);

  const kept = saved(
    await imports.withProfiles((profiles) =>
      profiles.save(owner, { ...draft, name: "n".repeat(100) }),
    ),
  );

  const renamed = await imports.withProfiles((profiles) =>
    Effect.flip(profiles.rename(owner, kept.id, "r".repeat(101))),
  );

  expect(renamed).toEqual(new ProfileTooLong({ field: "name", limit: 100 }));

  await imports.withProfiles((profiles) => profiles.remove(owner, kept.id));
});

test("a stored definition that no longer reads is listed as such, and refused to resume with", async () => {
  const [broken] = await data.asUser(owner, (transaction) =>
    transaction
      .insert(importProfile)
      .values({ userId: owner, name: "Broken export", definition: { version: 1 } })
      .returning({ id: importProfile.id }),
  );

  if (broken === undefined) {
    throw new Error("The broken profile was not inserted.");
  }

  const listed = await imports.withProfiles((profiles) => profiles.list(owner));

  expect(listed).toContainEqual(
    expect.objectContaining({ source: "stored", id: broken.id, definition: null }),
  );

  const accountId = await imports.createAccount(owner, "Broken profile account");

  const { started } = await imports.keep(
    owner,
    accountId,
    frenchExport("third.csv", "Date;Valeur;Libellé;Débit;Crédit"),
  );

  await imports.run(owner, started.id);

  const refused = await imports.withImports((service) =>
    Effect.flip(
      service.resume(owner, started.id, {
        accountId: null,
        csvProfile: null,
        profile: { kind: "stored", id: broken.id },
      }),
    ),
  );

  expect(refused._tag).toBe("ProfileUnreadable");

  await imports.withProfiles((profiles) => profiles.remove(owner, broken.id));
});
