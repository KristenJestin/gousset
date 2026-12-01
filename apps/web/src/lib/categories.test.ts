import type { CategoryNode, CategoryTree } from "@gousset/core";
import { describe, expect, test } from "vite-plus/test";

import { categoryPath, choicesOf, marksOf, parentsOf, rowsOf } from "./categories";

/** A made-up category; children are given their parent's id. */
function node(
  id: string,
  edit: Partial<CategoryNode> = {},
  children: ReadonlyArray<CategoryNode> = [],
): CategoryNode {
  return {
    id,
    kind: "expense",
    name: id,
    icon: null,
    color: null,
    shownColor: null,
    position: 0,
    parentId: null,
    archivedAt: null,
    fallback: false,
    operation: null,
    benchmark: { mode: "automatic" },
    entries: 0,
    average: [],
    averageWithChildren: [],
    ...edit,
    children: children.map((child) => ({ ...child, parentId: id })),
  };
}

const ARCHIVED = "2026-11-01T10:00:00.000Z";

const TREE: CategoryTree = {
  expense: [
    node("Housing", { icon: "housing", color: "blue", shownColor: "blue" }, [
      node("Rent", { icon: "rent", shownColor: "blue" }),
      node("Old flat", { archivedAt: ARCHIVED }),
    ]),
    node("Hobbies", { archivedAt: ARCHIVED }, [node("Kites", { archivedAt: ARCHIVED })]),
    node("Other", { fallback: true }),
  ],
  income: [node("Salary", { kind: "income" }, [node("Pay", { kind: "income" })])],
  averageFrom: "2026-05-01",
  averageTo: "2026-10-31",
};

const names = (rows: ReturnType<typeof rowsOf>) =>
  rows.map((row) => `${row.child ? "  " : ""}${row.name}`);

describe("rowsOf", () => {
  test("a kind's categories in use, each parent then its children", () => {
    expect(names(rowsOf(TREE, "expense"))).toEqual(["Housing", "  Rent", "Other"]);
    expect(names(rowsOf(TREE, "income"))).toEqual(["Salary", "  Pay"]);
  });

  test("the archived ones: a parent with its children, a child alone by its path", () => {
    expect(names(rowsOf(TREE, "archived"))).toEqual(["Housing › Old flat", "Hobbies", "  Kites"]);
  });
});

describe("marksOf", () => {
  test("each operation's category of a kind, in use; none where an archived one holds it", () => {
    const tree: CategoryTree = {
      ...TREE,
      expense: [
        node("Housing", { operation: "interest" }, [node("Loans", { operation: "loan" })]),
        node("Old", { archivedAt: ARCHIVED, operation: "fee" }),
      ],
    };

    expect(marksOf(tree, "expense")).toEqual({ loan: "Loans", fee: null, interest: "Housing" });
    expect(marksOf(tree, "income")).toEqual({ loan: null, fee: null, interest: null });
  });
});

describe("choicesOf", () => {
  test("a kind's categories in use, but the one left out", () => {
    expect(choicesOf(TREE, "expense", "Rent")).toEqual([
      { id: "Housing", name: "Housing", icon: "housing", color: "blue", children: [] },
      { id: "Other", name: "Other", icon: null, color: null, children: [] },
    ]);
    expect(choicesOf(TREE, "income")).toEqual([
      {
        id: "Salary",
        name: "Salary",
        icon: null,
        color: null,
        children: [{ id: "Pay", name: "Pay", icon: null, color: null }],
      },
    ]);
  });

  test("each with its icon and the colour it is shown in: a child's parent's (#205)", () => {
    expect(choicesOf(TREE, "expense")[0]?.children).toEqual([
      { id: "Rent", name: "Rent", icon: "rent", color: "blue" },
    ]);
  });
});

describe("parentsOf", () => {
  test("the top-level categories in use a category may go under, never itself", () => {
    expect(parentsOf(TREE, "expense", "Housing")).toEqual([
      { id: "Other", name: "Other", color: null },
    ]);
    expect(parentsOf(TREE, "expense", "Other")).toEqual([
      { id: "Housing", name: "Housing", color: "blue" },
    ]);
  });
});

describe("categoryPath", () => {
  test("a child after its parent, a top-level category alone", () => {
    expect(categoryPath({ name: "Rent", parentName: "Housing" })).toBe("Housing › Rent");
    expect(categoryPath({ name: "Other", parentName: null })).toBe("Other");
  });
});
