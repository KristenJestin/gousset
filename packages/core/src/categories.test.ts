import { QueryFailed } from "@gousset/db/user-data";
import { Effect, Layer, Result } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vite-plus/test";

import { memoryId } from "./account-store-memory";
import {
  archiveCategory,
  categoryNamed,
  classifyLine,
  createCategory,
  editCategory,
  listCategories,
  markCategory,
  MAX_CATEGORIES,
  mergeCategory,
  restoreCategory,
  setMerchantDefaultCategory,
} from "./categories";
import { CategoryStore } from "./category-store";
import type { CategoryRecord, EntryKind } from "./category-store";
import { memoryCategory, memoryCategoryStore } from "./category-store-memory";
import type { CategoryOperation } from "./default-categories";
import type { MemoryCategoryRows, MemoryEntry, MemoryMerchant } from "./category-store-memory";

const TODAY = "2026-11-23";
const ADA = "ada";

/** Ada's rows: what the default set gives, in short, with each kind's fallback. */
function startingRows() {
  const housing = memoryCategory("expense", "Housing", { position: 0 });
  const rent = memoryCategory("expense", "Rent", { parentId: housing.id });
  const energy = memoryCategory("expense", "Energy", { parentId: housing.id, position: 1 });
  const groceries = memoryCategory("expense", "Groceries", { position: 1 });
  const bakery = memoryCategory("expense", "Bakery", { parentId: groceries.id });
  const other = memoryCategory("expense", "Other", { position: 2, fallback: true });
  const salary = memoryCategory("income", "Salary");
  const otherIncome = memoryCategory("income", "Other", { position: 1, fallback: true });

  const rows: MemoryCategoryRows = {
    categories: [housing, rent, energy, groceries, bakery, other, salary, otherIncome],
    entries: [],
    lines: [],
  };

  return { rows, housing, rent, energy, groceries, bakery, other, salary, otherIncome };
}

/** An entry of one payment line, in euros. */
function entryIn(
  rows: MemoryCategoryRows,
  category: CategoryRecord,
  happenedOn: string,
  minor: number,
): MemoryEntry {
  const lineId = memoryId();
  const kind: EntryKind = category.kind;

  const made: MemoryEntry = {
    id: memoryId(),
    kind,
    happenedOn,
    categoryId: category.id,
    classifiedBy: "default",
    parts: [{ lineId, role: "payment", amountMinor: minor, currency: "EUR" }],
  };

  rows.entries.push(made);
  rows.lines.push({ id: lineId, amountMinor: kind === "expense" ? -minor : minor });

  return made;
}

/** Runs `effect` today, on Ada's rows, which it changes in place; gives the rows as left. */
async function run<A, E>(rows: MemoryCategoryRows, effect: Effect.Effect<A, E, CategoryStore>) {
  const store = new Map([[ADA, rows]]);
  const layer = Layer.mergeAll(memoryCategoryStore(store), TestClock.layer());

  const result = await Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse(`${TODAY}T12:00:00Z`));

      return yield* Effect.result(effect);
    }).pipe(Effect.provide(layer)),
  );

  return { result, rows: store.get(ADA) ?? rows };
}

/** The error's tag and reason, or "succeeded". */
async function outcome<A, E extends { readonly _tag: string; readonly reason?: string }>(
  rows: MemoryCategoryRows,
  effect: Effect.Effect<A, E, CategoryStore>,
): Promise<string> {
  const { result } = await run(rows, effect);

  return Result.match(result, {
    onSuccess: () => "succeeded",
    onFailure: (error) =>
      error.reason === undefined ? error._tag : `${error._tag}:${error.reason}`,
  });
}

describe("two levels", () => {
  test("a third level is refused", async () => {
    const { rows, housing, rent, groceries, bakery } = startingRows();

    // Under a child.
    expect(
      await outcome(
        rows,
        createCategory(ADA, { kind: "expense", name: "Deposit", parentId: rent.id }),
      ),
    ).toBe("CategoryRefused:third_level");

    // A parent with children moved under another parent.
    expect(await outcome(rows, editCategory(ADA, groceries.id, { parentId: housing.id }))).toBe(
      "CategoryRefused:third_level",
    );

    // A category moved under a child.
    expect(await outcome(rows, editCategory(ADA, bakery.id, { parentId: rent.id }))).toBe(
      "CategoryRefused:third_level",
    );
  });

  test("a child goes under a top-level category of its kind, in use, last among its siblings", async () => {
    const { rows, housing, salary, bakery } = startingRows();

    const { result, rows: after } = await run(
      rows,
      createCategory(ADA, { kind: "expense", name: "  Water  ", parentId: housing.id }),
    );

    expect(Result.isSuccess(result)).toBe(true);

    const water = after.categories.find((each) => each.name === "Water");

    expect(water?.parentId).toBe(housing.id);
    expect(water?.position).toBe(2);

    expect(
      await outcome(
        rows,
        createCategory(ADA, { kind: "expense", name: "Bonus", parentId: salary.id }),
      ),
    ).toBe("CategoryRefused:parent_kind");

    // A child moved to the top, and back under a parent.
    const { rows: moved } = await run(rows, editCategory(ADA, bakery.id, { parentId: null }));

    expect(moved.categories.find((each) => each.id === bakery.id)?.parentId).toBeNull();
  });

  test("sibling names are unique in any case, across levels they may repeat", async () => {
    const { rows, housing, groceries } = startingRows();

    expect(
      await outcome(
        rows,
        createCategory(ADA, { kind: "expense", name: "rent", parentId: housing.id }),
      ),
    ).toBe("CategoryNameTaken");

    expect(
      await outcome(
        rows,
        createCategory(ADA, { kind: "expense", name: "Rent", parentId: groceries.id }),
      ),
    ).toBe("succeeded");

    // An income "Groceries" and an expense one may both exist.
    expect(await outcome(rows, createCategory(ADA, { kind: "income", name: "Groceries" }))).toBe(
      "succeeded",
    );
  });

  test("names are trimmed, 1 to 100 characters, without `>`", async () => {
    const { rows } = startingRows();

    for (const name of ["   ", "a".repeat(101), "Home > Garden"]) {
      expect(await outcome(rows, createCategory(ADA, { kind: "expense", name }))).toBe(
        "CategoryRefused:name",
      );
    }

    expect(
      await outcome(rows, createCategory(ADA, { kind: "expense", name: "a".repeat(100) })),
    ).toBe("succeeded");
  });

  test("a name the database finds taken at commit is a name taken", async () => {
    const { rows, housing } = startingRows();

    // The database's unique key refuses a row a concurrent change wrote first (23505).
    const racing = (code: string) =>
      Layer.effect(
        CategoryStore,
        Effect.gen(function* () {
          const store = yield* CategoryStore;

          return { ...store, change: () => Effect.fail(new QueryFailed({ code })) };
        }),
      ).pipe(Layer.provide(memoryCategoryStore(new Map([[ADA, rows]]))));

    const tagOf = <A, E extends { readonly _tag: string }>(
      code: string,
      effect: Effect.Effect<A, E, CategoryStore>,
    ) =>
      Effect.runPromise(
        effect.pipe(
          Effect.match({ onSuccess: () => "succeeded", onFailure: (error) => error._tag }),
          Effect.provide(racing(code)),
        ),
      );

    expect(await tagOf("23505", createCategory(ADA, { kind: "expense", name: "Water" }))).toBe(
      "CategoryNameTaken",
    );
    expect(await tagOf("23505", editCategory(ADA, housing.id, { name: "Home" }))).toBe(
      "CategoryNameTaken",
    );
    expect(await tagOf("40001", createCategory(ADA, { kind: "expense", name: "Water" }))).toBe(
      "QueryFailed",
    );
  });

  test("a user has 300 categories at most", async () => {
    const { rows } = startingRows();

    while (rows.categories.length < MAX_CATEGORIES) {
      rows.categories.push(memoryCategory("expense", `Made ${rows.categories.length}`));
    }

    expect(await outcome(rows, createCategory(ADA, { kind: "expense", name: "One more" }))).toBe(
      "CategoryRefused:too_many",
    );
  });

  test("a benchmark is automatic, fixed in whole minor units from 0, or none", async () => {
    const { rows, rent } = startingRows();

    expect(
      await outcome(rows, editCategory(ADA, rent.id, { benchmark: { mode: "fixed", minor: -1 } })),
    ).toBe("CategoryRefused:benchmark");

    const { rows: after } = await run(
      rows,
      editCategory(ADA, rent.id, { benchmark: { mode: "fixed", minor: 85_000 } }),
    );

    expect(after.categories.find((each) => each.id === rent.id)?.benchmark).toEqual({
      mode: "fixed",
      minor: 85_000,
    });
  });
});

describe("merging", () => {
  test("merging moves every expense", async () => {
    const { rows, bakery, groceries } = startingRows();

    const moved = [
      entryIn(rows, bakery, "2026-09-02", 420),
      entryIn(rows, bakery, "2026-10-12", 380),
      entryIn(rows, bakery, "2026-11-03", 510),
    ];

    const kept = entryIn(rows, groceries, "2026-10-01", 6250);
    const { result, rows: after } = await run(rows, mergeCategory(ADA, bakery.id, groceries.id));

    expect(Result.isSuccess(result)).toBe(true);
    expect(after.categories.some((each) => each.id === bakery.id)).toBe(false);

    for (const entry of [...moved, kept]) {
      expect(after.entries.find((each) => each.id === entry.id)?.categoryId).toBe(groceries.id);
    }

    expect(after.entries).toHaveLength(4);
  });

  test("a merged parent's children go under the target, merged into a child of the same name", async () => {
    const { rows, housing, rent, energy } = startingRows();
    const home = memoryCategory("expense", "Home", { position: 5 });
    const homeEnergy = memoryCategory("expense", "energy", { parentId: home.id });

    rows.categories.push(home, homeEnergy);

    const paid = entryIn(rows, energy, "2026-10-04", 7300);
    const inHousing = entryIn(rows, housing, "2026-10-05", 1000);
    const { result, rows: after } = await run(rows, mergeCategory(ADA, housing.id, home.id));

    expect(result).toMatchObject({ success: { childrenMoved: 1, childrenMerged: 1 } });
    expect(after.categories.find((each) => each.id === rent.id)?.parentId).toBe(home.id);
    expect(after.categories.some((each) => each.id === energy.id)).toBe(false);
    expect(after.entries.find((each) => each.id === paid.id)?.categoryId).toBe(homeEnergy.id);
    expect(after.entries.find((each) => each.id === inHousing.id)?.categoryId).toBe(home.id);
  });

  test("a parent is not merged into a child, nor a category into one of the other kind", async () => {
    const { rows, housing, bakery, salary } = startingRows();

    expect(await outcome(rows, mergeCategory(ADA, housing.id, bakery.id))).toBe(
      "CategoryRefused:third_level",
    );
    expect(await outcome(rows, mergeCategory(ADA, bakery.id, salary.id))).toBe(
      "CategoryRefused:parent_kind",
    );
    expect(await outcome(rows, mergeCategory(ADA, bakery.id, bakery.id))).toBe(
      "CategoryRefused:itself",
    );
  });
});

describe("archiving", () => {
  test("archiving keeps the history", async () => {
    const { rows, housing, rent, energy } = startingRows();
    const paid = entryIn(rows, rent, "2026-10-01", 85_000);
    const { rows: after } = await run(rows, archiveCategory(ADA, housing.id));

    // The parent and its children are archived; the entry keeps its category.
    for (const id of [housing.id, rent.id, energy.id]) {
      expect(after.categories.find((each) => each.id === id)?.archivedAt).toBe(
        "2026-11-23T12:00:00.000Z",
      );
    }

    expect(after.entries.find((each) => each.id === paid.id)?.categoryId).toBe(rent.id);

    // Listed only when asked, with its entries.
    const { result: listed } = await run(after, listCategories(ADA));
    const { result: all } = await run(after, listCategories(ADA, { archived: true }));

    expect(listed).toMatchObject({
      success: { expense: [{ name: "Groceries" }, { name: "Other" }] },
    });
    expect(all).toMatchObject({
      success: {
        expense: [{ name: "Housing", children: [{ name: "Rent", entries: 1 }, {}] }, {}, {}],
      },
    });

    // An archived category can no longer be chosen.
    expect(
      await outcome(
        after,
        createCategory(ADA, { kind: "expense", name: "Water", parentId: housing.id }),
      ),
    ).toBe("CategoryRefused:archived");

    // Restored, it comes back with the children archived with it.
    const { rows: restored } = await run(after, restoreCategory(ADA, housing.id));

    expect(restored.categories.filter((each) => each.archivedAt !== null)).toEqual([]);
  });

  test("a child is not restored while its parent stays archived", async () => {
    const { rows, housing, rent } = startingRows();
    const { rows: after } = await run(rows, archiveCategory(ADA, housing.id));

    expect(await outcome(after, restoreCategory(ADA, rent.id))).toBe(
      "CategoryRefused:parent_archived",
    );
  });
});

describe("the fallback", () => {
  test("the fallback can't be archived or merged away", async () => {
    const { rows, other, groceries } = startingRows();

    expect(await outcome(rows, archiveCategory(ADA, other.id))).toBe("CategoryRefused:fallback");
    expect(await outcome(rows, mergeCategory(ADA, other.id, groceries.id))).toBe(
      "CategoryRefused:fallback",
    );

    // Something may be merged into it.
    expect(await outcome(rows, mergeCategory(ADA, groceries.id, other.id))).toBe("succeeded");
  });

  test("the fallback may be renamed and put under a parent; that parent is then not archived", async () => {
    const { rows, other, housing } = startingRows();

    const { rows: after } = await run(
      rows,
      editCategory(ADA, other.id, { name: "Unsorted", parentId: housing.id }),
    );

    expect(after.categories.find((each) => each.id === other.id)).toMatchObject({
      name: "Unsorted",
      parentId: housing.id,
      fallback: true,
    });

    expect(await outcome(after, archiveCategory(ADA, housing.id))).toBe("CategoryRefused:fallback");
  });

  test("a parent is not merged when its child the fallback would be merged away", async () => {
    const { rows, other, housing, groceries } = startingRows();
    const { rows: moved } = await run(rows, editCategory(ADA, other.id, { parentId: housing.id }));

    const { rows: twin } = await run(
      moved,
      createCategory(ADA, { kind: "expense", name: "Other", parentId: groceries.id }),
    );

    const { result, rows: after } = await run(twin, mergeCategory(ADA, housing.id, groceries.id));

    expect(result).toMatchObject({
      failure: { reason: "fallback", fallback: "Other" },
    });
    expect(after.categories.find((each) => each.id === other.id)?.fallback).toBe(true);

    // Merged the other way, the fallback's parent keeps it: the twin goes into the fallback.
    const { result: kept, rows: left } = await run(
      twin,
      mergeCategory(ADA, groceries.id, housing.id),
    );

    expect(kept).toMatchObject({ success: { childrenMerged: 1 } });
    expect(left.categories.find((each) => each.id === other.id)?.fallback).toBe(true);
  });

  test("a refusal for the fallback names it as the user called it", async () => {
    const { rows, other, groceries } = startingRows();
    const { rows: renamed } = await run(rows, editCategory(ADA, other.id, { name: "Unsorted" }));
    const { result } = await run(renamed, mergeCategory(ADA, other.id, groceries.id));

    expect(result).toMatchObject({ failure: { reason: "fallback", fallback: "Unsorted" } });
  });
});

describe("listing", () => {
  test("each category with its entries and the average of the six full months before this one", async () => {
    const { rows, bakery, groceries } = startingRows();

    entryIn(rows, bakery, "2026-04-30", 9999); // Before the six months.
    entryIn(rows, bakery, "2026-05-31", 600);
    entryIn(rows, bakery, "2026-10-31", 600);
    entryIn(rows, bakery, "2026-11-02", 9999); // This month.

    const refunded = entryIn(rows, groceries, "2026-08-10", 1200);

    rows.entries[rows.entries.indexOf(refunded)] = {
      ...refunded,
      parts: [
        ...refunded.parts,
        { lineId: memoryId(), role: "refund", amountMinor: 600, currency: "EUR" },
      ],
    };

    const { result } = await run(rows, listCategories(ADA));

    expect(result).toMatchObject({
      success: {
        averageFrom: "2026-05-01",
        averageTo: "2026-10-31",
        expense: [
          {},
          {
            name: "Groceries",
            entries: 1,
            average: [{ currency: "EUR", minor: 100 }],
            averageWithChildren: [{ currency: "EUR", minor: 300 }],
            children: [{ name: "Bakery", entries: 4, average: [{ currency: "EUR", minor: 200 }] }],
          },
          { name: "Other", fallback: true },
        ],
      },
    });
  });

  test("a new user's average counts only the months from their first entry on, as their benchmark", async () => {
    const { rows, groceries, salary } = startingRows();

    entryIn(rows, salary, "2026-09-28", 250_000); // Their data starts in September.
    entryIn(rows, groceries, "2026-10-03", 30_000);

    const { result } = await run(rows, listCategories(ADA));

    expect(result).toMatchObject({
      success: {
        expense: [{}, { name: "Groceries", average: [{ currency: "EUR", minor: 15_000 }] }, {}],
      },
    });
  });

  test("money coming back that may be a refund counts in no average until the user answers", async () => {
    const { rows, other, otherIncome, salary } = startingRows();

    entryIn(rows, other, "2026-10-03", 9000);
    entryIn(rows, salary, "2026-10-05", 250_000);

    const back = entryIn(rows, otherIncome, "2026-10-04", 3000);
    const [part] = back.parts;

    const waiting = rows.lines.map((each) =>
      each.id === part?.lineId ? { ...each, maybeRefund: true } : each,
    );

    const { result: before } = await run({ ...rows, lines: waiting }, listCategories(ADA));

    // Its entry is still one of Other's: only its money waits for the answer.
    expect(before).toMatchObject({
      success: {
        expense: [
          {},
          {},
          { name: "Other", entries: 1, average: [{ currency: "EUR", minor: 9000 }] },
        ],
        income: [
          { name: "Salary", average: [{ currency: "EUR", minor: 250_000 }] },
          { name: "Other", entries: 1, average: [] },
        ],
      },
    });

    // Answered "not a refund", it is an income like another.
    const { result: after } = await run(rows, listCategories(ADA));

    expect(after).toMatchObject({
      success: {
        income: [{}, { name: "Other", entries: 1, average: [{ currency: "EUR", minor: 3000 }] }],
      },
    });
  });

  // Issue #508: a credit on a benefit account is restricted money, never received, as the month
  // reads it; what the card pays still counts in its expense category, as the month's rows show it.
  test("a credit on a benefit account counts in no income average; what the card pays still does", async () => {
    const { rows, other, salary } = startingRows();

    entryIn(rows, salary, "2026-10-05", 250_000);

    const credit = entryIn(rows, salary, "2026-10-02", 22_000);
    const meal = entryIn(rows, other, "2026-10-06", 6000);
    const onCard = new Set([...credit.parts, ...meal.parts].map((each) => each.lineId));

    const lines = rows.lines.map((each) =>
      onCard.has(each.id) ? { ...each, onBenefit: true } : each,
    );

    const { result } = await run({ ...rows, lines }, listCategories(ADA));

    expect(result).toMatchObject({
      success: {
        expense: [{}, {}, { name: "Other", average: [{ currency: "EUR", minor: 6000 }] }],
        income: [{ name: "Salary", average: [{ currency: "EUR", minor: 250_000 }] }, {}],
      },
    });
  });
});

describe("naming", () => {
  test("a category is found by its name or its path, in any case", async () => {
    const { rows, rent, other, otherIncome } = startingRows();

    expect(await run(rows, categoryNamed(ADA, "rent"))).toMatchObject({
      result: { success: { id: rent.id } },
    });
    expect(await run(rows, categoryNamed(ADA, "Housing > RENT"))).toMatchObject({
      result: { success: { id: rent.id } },
    });
    expect(await run(rows, categoryNamed(ADA, "Other", "income"))).toMatchObject({
      result: { success: { id: otherIncome.id } },
    });

    expect(await outcome(rows, categoryNamed(ADA, "other"))).toBe("CategoryNameAmbiguous");
    expect(await outcome(rows, categoryNamed(ADA, "Rnet"))).toBe("CategoryNameUnknown");

    const { result: ambiguous } = await run(rows, categoryNamed(ADA, "other"));

    expect(ambiguous).toMatchObject({
      failure: {
        matches: [
          { path: "Other", kind: "expense" },
          { path: "Other", kind: "income" },
        ],
      },
    });

    const { result: unknown } = await run(rows, categoryNamed(ADA, "Rnet", "expense"));

    expect(unknown).toMatchObject({
      failure: { categories: expect.arrayContaining(["Housing > Rent", other.name]) },
    });
  });

  test("a name alone names the top-level category of that name, else its one child", async () => {
    const { rows } = startingRows();
    const travel = memoryCategory("expense", "Travel", { position: 3 });
    const leisure = memoryCategory("expense", "Leisure", { position: 4 });
    const leisureTravel = memoryCategory("expense", "Travel", { parentId: leisure.id });

    rows.categories.push(travel, leisure, leisureTravel);

    expect(await run(rows, categoryNamed(ADA, "travel", "expense"))).toMatchObject({
      result: { success: { id: travel.id } },
    });
    expect(await run(rows, categoryNamed(ADA, "Travel"))).toMatchObject({
      result: { success: { id: travel.id } },
    });
    expect(await run(rows, categoryNamed(ADA, "Leisure > Travel"))).toMatchObject({
      result: { success: { id: leisureTravel.id } },
    });
  });

  test("children of the same name under different parents are each named by their path", async () => {
    const { rows, housing, groceries } = startingRows();
    const housingFees = memoryCategory("expense", "Fees", { parentId: housing.id, position: 2 });
    const groceriesFees = memoryCategory("expense", "Fees", { parentId: groceries.id });

    rows.categories.push(housingFees, groceriesFees);

    const { result } = await run(rows, categoryNamed(ADA, "fees"));

    expect(result).toMatchObject({
      failure: {
        matches: [
          { path: "Groceries > Fees", kind: "expense" },
          { path: "Housing > Fees", kind: "expense" },
        ],
      },
    });
    expect(await run(rows, categoryNamed(ADA, "Groceries > Fees"))).toMatchObject({
      result: { success: { id: groceriesFees.id } },
    });
  });
});

describe("classifying a line", () => {
  test("the line's one entry takes the category, as the user's choice", async () => {
    const { rows, bakery, other, salary } = startingRows();
    const paid = entryIn(rows, other, "2026-11-02", 420);
    const lineId = paid.parts[0]?.lineId ?? "";

    const { result, rows: after } = await run(
      rows,
      classifyLine(ADA, lineId, { categoryId: bakery.id }),
    );

    expect(result).toMatchObject({
      success: {
        id: bakery.id,
        name: "Bakery",
        parentName: "Groceries",
        kind: "expense",
        icon: null,
        color: null,
      },
    });
    expect(after.entries.find((each) => each.id === paid.id)).toMatchObject({
      categoryId: bakery.id,
      classifiedBy: "user",
    });

    // Money out is an expense: an income category is refused.
    expect(await outcome(after, classifyLine(ADA, lineId, { categoryId: salary.id }))).toBe(
      "CategoryKindMismatch",
    );
  });

  test("with no category named, the line goes to its kind's fallback, as the user's choice", async () => {
    const { rows, bakery, other } = startingRows();
    const paid = entryIn(rows, bakery, "2026-11-03", 380);
    const lineId = paid.parts[0]?.lineId ?? "";

    const { result, rows: after } = await run(
      rows,
      classifyLine(ADA, lineId, { fallbackOf: "expense" }),
    );

    expect(result).toMatchObject({ success: { id: other.id, kind: "expense" } });
    expect(after.entries.find((each) => each.id === paid.id)).toMatchObject({
      categoryId: other.id,
      classifiedBy: "user",
    });

    // Money out is no income.
    expect(await outcome(after, classifyLine(ADA, lineId, { fallbackOf: "income" }))).toBe(
      "CategoryKindMismatch",
    );
  });

  test("a line with no entry, or of another user, is not classified", async () => {
    const { rows, bakery } = startingRows();
    const held = memoryId();

    rows.lines.push({ id: held, amountMinor: -100 });

    expect(await outcome(rows, classifyLine(ADA, held, { categoryId: bakery.id }))).toBe(
      "LineNotClassifiable:no_entry",
    );
    expect(await outcome(rows, classifyLine(ADA, memoryId(), { categoryId: bakery.id }))).toBe(
      "LineNotFound",
    );
  });

  test("a line that pays back a subject is classified by it: refused, saying why", async () => {
    const { rows, bakery } = startingRows();
    const payback = memoryId();

    rows.lines.push({ id: payback, amountMinor: 91_450, paidBack: true });

    expect(await outcome(rows, classifyLine(ADA, payback, { categoryId: bakery.id }))).toBe(
      "LineNotClassifiable:payback",
    );
  });

  test("a side of a transfer is no expense nor income: it is not classified", async () => {
    const { rows, bakery } = startingRows();
    const side = memoryId();

    rows.lines.push({ id: side, amountMinor: -25_000, paired: true });

    expect(await outcome(rows, classifyLine(ADA, side, { categoryId: bakery.id }))).toBe(
      "LineNotClassifiable:transfer",
    );
  });
});

/** A merchant of Ada's, with its default category, if any. */
function merchantIn(rows: MemoryCategoryRows, defaultCategory?: CategoryRecord): MemoryMerchant {
  const made: MemoryMerchant = { id: memoryId(), defaultCategoryId: defaultCategory?.id ?? null };

  rows.merchants = [...(rows.merchants ?? []), made];

  return made;
}

const defaultOf = (rows: MemoryCategoryRows, merchant: MemoryMerchant) =>
  rows.merchants?.find((each) => each.id === merchant.id)?.defaultCategoryId;

/** The entry as `after` holds it. */
const categoryOf = (after: MemoryCategoryRows, made: MemoryEntry) =>
  after.entries.find((each) => each.id === made.id);

describe("a merchant's default category", () => {
  test("is set to a category in use, of either kind, and cleared", async () => {
    const { rows, bakery, salary } = startingRows();
    const shop = merchantIn(rows);

    const { result, rows: set } = await run(
      rows,
      setMerchantDefaultCategory(ADA, shop.id, bakery.id),
    );

    expect(result).toMatchObject({
      success: {
        id: bakery.id,
        name: "Bakery",
        parentName: "Groceries",
        kind: "expense",
        icon: null,
        color: null,
      },
    });
    expect(defaultOf(set, shop)).toBe(bakery.id);

    // An employer's default may be an income category.
    const { rows: income } = await run(set, setMerchantDefaultCategory(ADA, shop.id, salary.id));

    expect(defaultOf(income, shop)).toBe(salary.id);

    const { result: cleared, rows: after } = await run(
      income,
      setMerchantDefaultCategory(ADA, shop.id, null),
    );

    expect(cleared).toMatchObject({ success: null });
    expect(defaultOf(after, shop)).toBeNull();
  });

  test("an archived or unknown category, or an unknown merchant, is refused", async () => {
    const { rows, groceries, bakery } = startingRows();
    const shop = merchantIn(rows);
    const { rows: archived } = await run(rows, archiveCategory(ADA, groceries.id));

    expect(await outcome(archived, setMerchantDefaultCategory(ADA, shop.id, bakery.id))).toBe(
      "CategoryRefused:archived",
    );
    expect(await outcome(archived, setMerchantDefaultCategory(ADA, shop.id, memoryId()))).toBe(
      "CategoryNotFound",
    );
    expect(await outcome(archived, setMerchantDefaultCategory(ADA, memoryId(), null))).toBe(
      "MerchantNotFound",
    );
    expect(defaultOf(archived, shop)).toBeNull();
  });

  test("archiving its category keeps it", async () => {
    const { rows, groceries, bakery } = startingRows();
    const shop = merchantIn(rows, bakery);
    const { rows: after } = await run(rows, archiveCategory(ADA, groceries.id));

    expect(defaultOf(after, shop)).toBe(bakery.id);
  });

  test("merging its category moves it to the target, as the entries go", async () => {
    const { rows, housing, groceries, bakery } = startingRows();
    const baker = merchantIn(rows, bakery);
    const grocer = merchantIn(rows, groceries);
    const untouched = merchantIn(rows, housing);
    const { rows: merged } = await run(rows, mergeCategory(ADA, bakery.id, groceries.id));

    expect(defaultOf(merged, baker)).toBe(groceries.id);
    expect(defaultOf(merged, grocer)).toBe(groceries.id);
    expect(defaultOf(merged, untouched)).toBe(housing.id);
  });

  test("a child merged into the target's child of its name takes its defaults there", async () => {
    const { rows, housing, groceries, bakery } = startingRows();
    const homeBakery = memoryCategory("expense", "Bakery", { parentId: housing.id, position: 2 });

    rows.categories.push(homeBakery);
    const baker = merchantIn(rows, bakery);
    const grocer = merchantIn(rows, groceries);
    const { rows: merged } = await run(rows, mergeCategory(ADA, groceries.id, housing.id));

    expect(defaultOf(merged, baker)).toBe(homeBakery.id);
    expect(defaultOf(merged, grocer)).toBe(housing.id);
  });

  test("set or changed, it moves its entries still classified by default, of its kind; cleared, back to the fallback", async () => {
    const { rows, other, bakery, rent, salary, otherIncome } = startingRows();
    const guessed = entryIn(rows, other, "2026-11-02", 420);
    const chosen = { ...entryIn(rows, rent, "2026-11-03", 380), classifiedBy: "user" as const };
    const income = entryIn(rows, otherIncome, "2026-11-04", 1500);
    const elsewhere = entryIn(rows, other, "2026-11-05", 990);

    rows.entries = rows.entries.map((each) => (each.id === chosen.id ? chosen : each));

    const shop: MemoryMerchant = {
      id: memoryId(),
      defaultCategoryId: null,
      lineIds: [guessed, chosen, income].flatMap((each) => each.parts.map((part) => part.lineId)),
    };

    rows.merchants = [shop];

    const { rows: set } = await run(rows, setMerchantDefaultCategory(ADA, shop.id, bakery.id));

    // Still a guess: the review lists it, a rule may overwrite it.
    expect(categoryOf(set, guessed)).toMatchObject({
      categoryId: bakery.id,
      classifiedBy: "default",
    });
    expect(categoryOf(set, chosen)).toMatchObject({ categoryId: rent.id, classifiedBy: "user" });
    expect(categoryOf(set, income)?.categoryId).toBe(otherIncome.id);
    expect(categoryOf(set, elsewhere)?.categoryId).toBe(other.id);

    const { rows: changed } = await run(set, setMerchantDefaultCategory(ADA, shop.id, salary.id));

    expect(categoryOf(changed, guessed)?.categoryId).toBe(other.id);
    expect(categoryOf(changed, income)?.categoryId).toBe(salary.id);

    const { rows: cleared } = await run(changed, setMerchantDefaultCategory(ADA, shop.id, null));

    expect(categoryOf(cleared, income)?.categoryId).toBe(otherIncome.id);
    expect(categoryOf(cleared, chosen)?.categoryId).toBe(rent.id);
  });

  test("a deleted category clears it, as its key does", async () => {
    const { rows, energy, rent } = startingRows();
    const cleared = merchantIn(rows, energy);
    const kept = merchantIn(rows, rent);

    const { rows: after } = await run(
      rows,
      Effect.gen(function* () {
        const store = yield* CategoryStore;

        return yield* store.change(ADA, () => Result.succeed([{ step: "delete", id: energy.id }]));
      }),
    );

    expect(defaultOf(after, cleared)).toBeNull();
    expect(defaultOf(after, kept)).toBe(rent.id);
  });
});

describe("a category's look (#205)", () => {
  test("an icon and a colour are chosen when it is made or edited, and cleared with null", async () => {
    const { rows, housing } = startingRows();

    const { rows: made } = await run(
      rows,
      createCategory(ADA, { kind: "expense", name: "Pets", icon: "pets", color: "teal" }),
    );

    const pets = made.categories.find((each) => each.name === "Pets");

    expect({ icon: pets?.icon, color: pets?.color }).toEqual({ icon: "pets", color: "teal" });

    const { rows: edited } = await run(
      made,
      editCategory(ADA, housing.id, { icon: "rent", color: "indigo" }),
    );

    const shown = edited.categories.find((each) => each.id === housing.id);

    expect({ icon: shown?.icon, color: shown?.color }).toEqual({ icon: "rent", color: "indigo" });

    // Left out, they stay; null clears them.
    const { rows: renamed } = await run(edited, editCategory(ADA, housing.id, { name: "Home" }));

    expect(renamed.categories.find((each) => each.id === housing.id)?.color).toBe("indigo");

    const { rows: cleared } = await run(
      renamed,
      editCategory(ADA, housing.id, { icon: null, color: null }),
    );

    const plain = cleared.categories.find((each) => each.id === housing.id);

    expect({ icon: plain?.icon, color: plain?.color }).toEqual({ icon: null, color: null });
  });

  test("an icon or a colour that is none of the lists' is refused", async () => {
    const { rows, housing } = startingRows();

    expect(
      await outcome(rows, createCategory(ADA, { kind: "expense", name: "Pets", icon: "dog" })),
    ).toBe("CategoryRefused:icon");

    expect(
      await outcome(rows, createCategory(ADA, { kind: "expense", name: "Pets", color: "#ff0000" })),
    ).toBe("CategoryRefused:color");

    expect(await outcome(rows, editCategory(ADA, housing.id, { color: "Blue" }))).toBe(
      "CategoryRefused:color",
    );
  });

  test("a child takes its parent's colour unless it has its own", async () => {
    const { rows, housing, rent, energy } = startingRows();

    const { rows: blue } = await run(rows, editCategory(ADA, housing.id, { color: "blue" }));
    const { rows: amber } = await run(blue, editCategory(ADA, energy.id, { color: "amber" }));
    const { result } = await run(amber, listCategories(ADA));
    const tree = Result.isSuccess(result) ? result.success : undefined;
    const home = tree?.expense.find((each) => each.id === housing.id);
    const childOf = (id: string) => home?.children.find((each) => each.id === id);

    expect({ own: home?.color, shown: home?.shownColor }).toEqual({ own: "blue", shown: "blue" });
    expect({ own: childOf(rent.id)?.color, shown: childOf(rent.id)?.shownColor }).toEqual({
      own: null,
      shown: "blue",
    });
    expect({ own: childOf(energy.id)?.color, shown: childOf(energy.id)?.shownColor }).toEqual({
      own: "amber",
      shown: "amber",
    });
  });

  test("a line's category shows its icon and its colour, its parent's for a child", async () => {
    const { rows, housing, rent } = startingRows();
    const paid = entryIn(rows, rent, "2026-11-02", 80_000);
    const lineId = paid.parts[0]?.lineId ?? "";

    const { rows: blue } = await run(rows, editCategory(ADA, housing.id, { color: "blue" }));
    const { rows: drawn } = await run(blue, editCategory(ADA, rent.id, { icon: "rent" }));
    const { result } = await run(drawn, classifyLine(ADA, lineId, { categoryId: rent.id }));

    expect(result).toMatchObject({
      success: { name: "Rent", parentName: "Housing", icon: "rent", color: "blue" },
    });
  });
});

/** An entry of one payment line of `operation` (its label's prefix), as `entryIn` makes one. */
function operationEntry(
  rows: MemoryCategoryRows,
  category: CategoryRecord,
  operation: CategoryOperation | null,
  change: Partial<MemoryEntry> = {},
): MemoryEntry {
  const made = entryIn(rows, category, "2026-10-05", 61_250);
  const marked: MemoryEntry = { ...made, operation, ...change };

  rows.entries.splice(rows.entries.indexOf(made), 1, marked);

  return marked;
}

/** Where each entry is now, by id: its category's name. */
function placesOf(rows: MemoryCategoryRows, entries: ReadonlyArray<MemoryEntry>) {
  const nameOf = new Map(rows.categories.map((each) => [each.id, each.name]));
  const placeOf = new Map(rows.entries.map((each) => [each.id, each.categoryId]));

  return entries.map((each) => nameOf.get(placeOf.get(each.id) ?? ""));
}

const markOf = (rows: MemoryCategoryRows, category: CategoryRecord) =>
  rows.categories.find((each) => each.id === category.id)?.operation;

describe("the marks of operations (#197)", () => {
  test("marking a category takes the mark from its holder, and the operation's guesses follow", async () => {
    const { rows, housing, rent, other, otherIncome } = startingRows();
    const loans = memoryCategory("expense", "Loans", { parentId: housing.id, operation: "loan" });

    rows.categories.push(loans);

    const guessed = operationEntry(rows, other, "loan");
    const inLoans = operationEntry(rows, loans, "loan");
    const byRule = operationEntry(rows, other, "loan", { classifiedBy: "rule" });
    const byUser = operationEntry(rows, other, "loan", { classifiedBy: "user" });
    const fee = operationEntry(rows, other, "fee");
    const shop = operationEntry(rows, other, null);
    const income = operationEntry(rows, otherIncome, "loan");

    const { result, rows: after } = await run(rows, markCategory(ADA, rent.id, "loan"));

    expect(result).toMatchObject({
      success: { category: { id: rent.id, operation: "loan" }, from: { id: loans.id } },
    });
    expect(Result.isSuccess(result) ? result.success.followed : -1).toBe(2);
    expect(markOf(after, loans)).toBeNull();

    const places = placesOf(after, [guessed, inLoans, byRule, byUser, fee, shop, income]);

    expect(places).toEqual(["Rent", "Rent", "Other", "Other", "Other", "Other", "Other"]);
  });

  test("unmarking sends the operation's guesses it holds back to the fallback", async () => {
    const { rows, rent, energy, other } = startingRows();
    const marked = memoryCategory("expense", "Mortgage", { operation: "loan" });

    rows.categories.push(marked);

    const held = operationEntry(rows, marked, "loan");
    const elsewhere = operationEntry(rows, energy, "loan");
    const chosen = operationEntry(rows, marked, "loan", { classifiedBy: "user" });
    const shop = operationEntry(rows, marked, null);

    const { rows: after } = await run(rows, markCategory(ADA, marked.id, null));

    expect(markOf(after, marked)).toBeNull();
    expect(placesOf(after, [held, elsewhere, chosen, shop])).toEqual([
      other.name,
      energy.name,
      "Mortgage",
      "Mortgage",
    ]);

    // Unmarking a category with no mark changes nothing.
    const { result } = await run(after, markCategory(ADA, rent.id, null));

    expect(result).toMatchObject({ success: { from: null, replaced: null, followed: 0 } });
  });

  test("a category holds one mark: a new one replaces it, and the old one's guesses go back", async () => {
    const { rows, other } = startingRows();
    const bank = memoryCategory("expense", "Bank", { operation: "fee" });

    rows.categories.push(bank);

    const fee = operationEntry(rows, bank, "fee");
    const loan = operationEntry(rows, other, "loan");

    const { result, rows: after } = await run(rows, markCategory(ADA, bank.id, "loan"));

    expect(result).toMatchObject({ success: { replaced: "fee", from: null, followed: 2 } });
    expect(markOf(after, bank)).toBe("loan");
    expect(placesOf(after, [fee, loan])).toEqual(["Other", "Bank"]);
  });

  test("the loan's mark takes the lines that pay an instalment, whatever their label", async () => {
    const { rows, rent, other } = startingRows();
    const paying = operationEntry(rows, other, null, { instalment: true });
    const feeToo = operationEntry(rows, other, "fee", { instalment: true });

    const { rows: after } = await run(rows, markCategory(ADA, rent.id, "loan"));

    expect(placesOf(after, [paying, feeToo])).toEqual(["Rent", "Rent"]);

    const { rows: fees } = await run(after, markCategory(ADA, other.id, "fee"));

    // A fee's mark takes no instalment.
    expect(placesOf(fees, [paying, feeToo])).toEqual(["Rent", "Rent"]);
  });

  test("an archived category takes no mark, loses its own when archived, and gives it up", async () => {
    const { rows, rent, energy } = startingRows();

    const { rows: marked } = await run(rows, markCategory(ADA, rent.id, "loan"));
    const loan = operationEntry(marked, rent, "loan");
    const { rows: archived } = await run(marked, archiveCategory(ADA, rent.id));

    expect(markOf(archived, rent)).toBeNull();
    expect(placesOf(archived, [loan])).toEqual(["Rent"]);
    expect(await outcome(archived, markCategory(ADA, rent.id, "loan"))).toBe(
      "CategoryRefused:archived",
    );

    // A mark an archived category still holds, as an earlier release left it, moves all the same.
    const stale = {
      ...archived,
      categories: archived.categories.map((each) =>
        each.id === rent.id ? { ...each, operation: "fee" as const } : each,
      ),
    };

    const { result, rows: after } = await run(stale, markCategory(ADA, energy.id, "fee"));

    expect(result).toMatchObject({ success: { from: { id: rent.id } } });
    expect(markOf(after, rent)).toBeNull();
    expect(markOf(after, energy)).toBe("fee");
  });

  test("a merge gives the merged category's mark to the target, unless it holds one", async () => {
    const { rows, rent, energy, bakery } = startingRows();

    const { rows: marked } = await run(rows, markCategory(ADA, rent.id, "loan"));
    const { rows: merged } = await run(marked, mergeCategory(ADA, rent.id, energy.id));

    expect(markOf(merged, energy)).toBe("loan");

    const { rows: fee } = await run(merged, markCategory(ADA, bakery.id, "fee"));
    const { rows: kept } = await run(fee, mergeCategory(ADA, energy.id, bakery.id));

    expect(markOf(kept, bakery)).toBe("fee");
    expect(kept.categories.some((each) => each.operation === "loan")).toBe(false);
  });

  test("a merged child's mark never goes to an archived child of the target", async () => {
    const { rows, housing, groceries } = startingRows();
    const bank = memoryCategory("expense", "Bank", { parentId: housing.id, operation: "fee" });

    const shelved = memoryCategory("expense", "Bank", {
      parentId: groceries.id,
      archivedAt: "2026-11-01T10:00:00.000Z",
    });

    rows.categories.push(bank, shelved);

    const { rows: merged } = await run(rows, mergeCategory(ADA, housing.id, groceries.id));

    expect(markOf(merged, shelved)).toBeNull();
    expect(merged.categories.some((each) => each.operation === "fee")).toBe(false);
  });
});
