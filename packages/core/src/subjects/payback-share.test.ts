import fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";

import type { SubjectCost } from "./counting";
import { leftToUserOf, paidBackSubjectsOf, paybackStateOf, shareLeft } from "./payback-share";
import type { PaybackAmount } from "./payback-share";

// A subject paid back by someone else (#217): what of each expense is still the user's cost, and
// where the subject stands. Every subject, amount and day here is invented.

describe("the share of an expense left to the user", () => {
  test("counts in full until something comes back", () => {
    expect(shareLeft(4000, 25_185, 0)).toBe(4000);
  });

  test("counts nothing once paid back in full, or beyond the cost", () => {
    expect(shareLeft(4000, 25_185, 25_185)).toBe(0);
    // A work trip of 251.85 paid back 914.50: what comes beyond is the subject's difference.
    expect(shareLeft(4000, 25_185, 91_450)).toBe(0);
  });

  test("spreads what came back over the expenses by their cost, half away from zero", () => {
    // 100.00 spent, 40.00 back: each expense keeps 60 %.
    expect(shareLeft(2500, 10_000, 4000)).toBe(1500);
    // 0.05 × 1/2 = 0.025, rounded to 0.03.
    expect(shareLeft(5, 2, 1)).toBe(3);
    expect(shareLeft(-5, 2, 1)).toBe(-3);
  });

  test("leaves an expense as it is when nothing was spent", () => {
    expect(shareLeft(0, 0, 3000)).toBe(0);
  });

  test("is exact past what a float holds", () => {
    expect(shareLeft(9_007_199_254_740, 9_007_199_254_741, 1)).toBe(9_007_199_254_739);
  });

  /** Nets of one subject's expenses, and what came back. */
  const subject = fc.record({
    nets: fc.array(fc.integer({ min: 0, max: 10_000_000 }), { minLength: 1, maxLength: 40 }),
    paidBack: fc.integer({ min: 0, max: 500_000_000 }),
  });

  test("is never negative nor above the net cost", () => {
    fc.assert(
      fc.property(subject, ({ nets, paidBack }) => {
        const spent = nets.reduce((sum, each) => sum + each, 0);

        for (const net of nets) {
          const left = shareLeft(net, spent, paidBack);

          expect(left).toBeGreaterThanOrEqual(0);
          expect(left).toBeLessThanOrEqual(net);
        }
      }),
    );
  });

  test("adds up to spent less what came back, within a minor unit per expense", () => {
    fc.assert(
      fc.property(subject, ({ nets, paidBack }) => {
        const spent = nets.reduce((sum, each) => sum + each, 0);
        const left = nets.reduce((sum, net) => sum + shareLeft(net, spent, paidBack), 0);

        expect(Math.abs(left - (spent - Math.min(paidBack, spent)))).toBeLessThanOrEqual(
          nets.length,
        );
      }),
    );
  });
});

describe("an expense's share among the user's subjects", () => {
  const nodes = [
    { id: "trip", parentId: null, name: "Work trip" },
    { id: "hotel", parentId: "trip", name: "Hotel" },
    { id: "holiday", parentId: null, name: "Shared holiday" },
    { id: "van", parentId: null, name: "Van" },
  ];

  const paidBack = [
    {
      subjectId: "trip",
      currency: "EUR",
      spentMinor: 10_000,
      paidBackMinor: 2500,
      poolMinor: 10_000,
    },
    {
      subjectId: "holiday",
      currency: "EUR",
      spentMinor: 10_000,
      paidBackMinor: 5000,
      poolMinor: 10_000,
    },
  ];

  const subjectsOf = new Map([
    ["night", ["hotel"]],
    ["both", ["hotel", "holiday"]],
    ["fuel", ["van"]],
  ]);

  const leftOf = leftToUserOf(nodes, paidBack, subjectsOf);

  test("a descendant's expense counts at its paid-back ancestor's share", () => {
    expect(leftOf("night", "EUR", 4000)).toBe(3000);
  });

  test("an expense on two takes the larger share paid back, never both", () => {
    expect(leftOf("both", "EUR", 4000)).toBe(2000);
  });

  test("an expense of no paid-back subject, or of another currency, counts in full", () => {
    expect(leftOf("fuel", "EUR", 4000)).toBe(4000);
    expect(leftOf("night", "USD", 4000)).toBe(4000);
    expect(leftOf("unknown", "EUR", 4000)).toBe(4000);
  });
});

type Costs = ReadonlyArray<SubjectCost>;

type Paybacks = ReadonlyArray<PaybackAmount>;

/** Each expense's subjects, by entry. */
const subjectsOf = (costs: Costs) => new Map(costs.map((each) => [each.entryId, each.subjectIds]));

/** An expense of July, in euros. */
const cost = (entryId: string, minor: number, subjectIds: ReadonlyArray<string>) => ({
  entryId,
  happenedOn: "2026-07-06",
  categoryId: "travel",
  currency: "EUR",
  minor,
  subjectIds,
});

/** A payback line in euros. */
const back = (subjectId: string, minor: number) => ({ subjectId, currency: "EUR", minor });

describe("nested subjects both paid back (#346)", () => {
  // Work and its child Lyon both have the option: Work's spent counts Lyon's expenses, so its paid
  // back counts Lyon's payback lines, and each euro counts once in the month.
  const nodes = [
    { id: "work", parentId: null, name: "Work" },
    { id: "lyon", parentId: "work", name: "Lyon" },
  ];

  const figuresOf = (costs: Costs, paybacks: Paybacks) =>
    paidBackSubjectsOf(nodes, ["work", "lyon"], costs, paybacks);

  /** Each expense's share left to the user, in their order. */
  const leftOf = (costs: Costs, paybacks: Paybacks) => {
    const left = leftToUserOf(nodes, figuresOf(costs, paybacks), subjectsOf(costs));

    return costs.map((each) => left(each.entryId, each.currency, each.minor));
  };

  /** Each subject's spent and paid back. */
  const spentAndBack = (costs: Costs, paybacks: Paybacks) =>
    figuresOf(costs, paybacks).map((one) => [one.subjectId, one.spentMinor, one.paidBackMinor]);

  test("a child paid back in full is paid back in its parent too", () => {
    const costs = [cost("hotel", 30_000, ["lyon"])];
    const paybacks = [back("lyon", 30_000)];

    expect(spentAndBack(costs, paybacks)).toEqual([
      ["work", 30_000, 30_000],
      ["lyon", 30_000, 30_000],
    ]);
    expect(leftOf(costs, paybacks)).toEqual([0]);
  });

  test("each paid back on its own subject leaves the user nothing", () => {
    const costs = [cost("train", 20_000, ["work"]), cost("hotel", 10_000, ["lyon"])];
    const paybacks = [back("work", 20_000), back("lyon", 10_000)];

    expect(spentAndBack(costs, paybacks)).toEqual([
      ["work", 30_000, 30_000],
      ["lyon", 10_000, 10_000],
    ]);
    expect(leftOf(costs, paybacks)).toEqual([0, 0]);
  });

  test("a child's payback lowers its own expenses, never its parent's other ones", () => {
    // Lyon is paid back in full; Work's own 200.00 is still all the user's: 200.00 waits.
    const costs = [cost("train", 20_000, ["work"]), cost("hotel", 10_000, ["lyon"])];
    const paybacks = [back("lyon", 10_000)];

    expect(leftOf(costs, paybacks)).toEqual([20_000, 0]);
  });

  test("what came back to a child beyond its cost lowers its parent's other expenses", () => {
    // Lyon cost 100.00 and got 150.00 back: Work spent 300.00, got 150.00, 150.00 is the user's.
    const costs = [cost("train", 20_000, ["work"]), cost("hotel", 10_000, ["lyon"])];
    const paybacks = [back("lyon", 15_000)];

    expect(spentAndBack(costs, paybacks)).toEqual([
      ["work", 30_000, 15_000],
      ["lyon", 10_000, 15_000],
    ]);
    expect(leftOf(costs, paybacks)).toEqual([15_000, 0]);
  });

  test("an expense on a child and on its parent counts once, the child's share first", () => {
    const costs = [cost("hotel", 10_000, ["lyon", "work"]), cost("train", 20_000, ["work"])];
    const paybacks = [back("lyon", 10_000), back("work", 5000)];

    expect(spentAndBack(costs, paybacks)).toEqual([
      ["work", 30_000, 15_000],
      ["lyon", 10_000, 10_000],
    ]);
    expect(leftOf(costs, paybacks)).toEqual([0, 15_000]);
  });

  /** A subject of a forest: its parent among those before it, unless at the top. */
  const place = fc.record({ parent: fc.nat(), top: fc.boolean(), option: fc.boolean() });

  /** Up to 8 subjects, some with the option, expenses on one or two, and payback lines. */
  const forest = fc.array(place, { minLength: 1, maxLength: 8 }).chain((places) => {
    const at = fc.nat({ max: places.length - 1 });
    const net = fc.integer({ min: 0, max: 1_000_000 });
    const subjects = fc.uniqueArray(at, { minLength: 1, maxLength: 2 });
    const category = fc.constantFrom("travel", "meals", "lodging");
    const minor = fc.integer({ min: 1, max: 1_000_000 });

    return fc.record({
      places: fc.constant(places),
      expenses: fc.array(fc.record({ net, subjects, category }), { maxLength: 30 }),
      paybacks: fc.array(fc.record({ subject: at, minor }), { maxLength: 10 }),
    });
  });

  test("whatever the tree and the paybacks, the month counts no more than the user bore", () => {
    fc.assert(
      fc.property(forest, ({ places, expenses, paybacks }) => {
        const tree = places.map((each, index) => ({
          id: `s${index}`,
          parentId: index === 0 || each.top ? null : `s${each.parent % index}`,
          name: `Subject ${index}`,
        }));

        const withOption = tree.flatMap((node, index) =>
          places[index]?.option === true ? [node.id] : [],
        );

        const costs = expenses.map((each, index) => ({
          ...cost(`e${index}`, each.net, []),
          categoryId: each.category,
          subjectIds: each.subjects.map((at) => `s${at}`),
        }));

        const lines = paybacks.flatMap((each) =>
          withOption.includes(`s${each.subject}`) ? [back(`s${each.subject}`, each.minor)] : [],
        );

        const figures = paidBackSubjectsOf(tree, withOption, costs, lines);
        const left = leftToUserOf(tree, figures, subjectsOf(costs));
        const counted = costs.reduce((sum, one) => sum + left(one.entryId, "EUR", one.minor), 0);
        const parentOf = new Map(tree.map((node) => [node.id, node.parentId]));

        /** The highest subject with the option among `id` and its ancestors, null for none. */
        const topOf = (id: string) => {
          let top: string | null = null;

          for (let at: string | null = id; at !== null; at = parentOf.get(at) ?? null) {
            top = withOption.includes(at) ? at : top;
          }

          return top;
        };

        // What the user bore, from the expenses and the lines alone, never from the figures under
        // test: under each highest subject with the option, what its tree's expenses cost less what
        // came back to its tree's subjects, never below nothing; any other expense, in full.
        const tops = new Set(
          costs.flatMap((each) => each.subjectIds.flatMap((id) => topOf(id) ?? [])),
        );

        const inTree = (each: SubjectCost) => each.subjectIds.some((id) => topOf(id) !== null);
        const outside = costs.reduce((sum, one) => sum + (inTree(one) ? 0 : one.minor), 0);

        const costsUnder = (top: string) =>
          costs.filter((one) => one.subjectIds.some((id) => topOf(id) === top));

        const linesUnder = (top: string) => lines.filter((one) => topOf(one.subjectId) === top);

        const bore = [...tops].reduce((sum, top) => {
          const spent = costsUnder(top).reduce((all, one) => all + one.minor, 0);
          const returned = linesUnder(top).reduce((all, one) => all + one.minor, 0);

          return sum + Math.max(0, spent - returned);
        }, outside);

        // Each share is rounded to a minor unit, half away from zero.
        expect(counted).toBeLessThanOrEqual(bore + costs.length);

        // The categories and the benchmarks, which read each expense's share, add up to the
        // month's total to the minor unit.
        const byCategory = new Map<string, number>();

        for (const each of costs) {
          const known = byCategory.get(each.categoryId) ?? 0;

          byCategory.set(each.categoryId, known + left(each.entryId, "EUR", each.minor));
        }

        expect([...byCategory.values()].reduce((sum, each) => sum + each, 0)).toBe(counted);
      }),
      {
        // The issue's second case, always tried: Work 200.00 paid back 200.00 on it, its child
        // Lyon 100.00 paid back 100.00 on it; the user bore nothing.
        examples: [
          [
            {
              places: [
                { parent: 0, top: true, option: true },
                { parent: 0, top: false, option: true },
              ],
              expenses: [
                { net: 20_000, subjects: [0], category: "travel" },
                { net: 10_000, subjects: [1], category: "lodging" },
              ],
              paybacks: [
                { subject: 0, minor: 20_000 },
                { subject: 1, minor: 10_000 },
              ],
            },
          ],
        ],
      },
    );
  });
});

const state = (spentMinor: number, paidBackMinor: number, asked = false, settled = false) =>
  paybackStateOf({
    spentMinor,
    paidBackMinor,
    askedOn: asked ? "2026-10-02" : null,
    settledOn: settled ? "2026-11-02" : null,
  });

describe("where a paid-back subject stands", () => {
  test("paid back when settled by hand, or when what came back reaches what was spent", () => {
    expect(state(10_000, 0, false, true)).toBe("paid_back");
    expect(state(10_000, 10_000)).toBe("paid_back");
    expect(state(25_185, 91_450)).toBe("paid_back");
  });

  test("partly when something came back, less than spent", () => {
    expect(state(10_000, 4000, true)).toBe("partly");
  });

  test("to ask when something came back before anything was spent", () => {
    // Neither reached what was spent (nothing) nor less than it: the doc's "otherwise".
    expect(state(0, 4000)).toBe("to_ask");
  });

  test("asked, then to ask, while nothing came back", () => {
    expect(state(10_000, 0, true)).toBe("asked");
    expect(state(10_000, 0)).toBe("to_ask");
    expect(state(0, 0)).toBe("to_ask");
  });
});
