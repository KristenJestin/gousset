import { countedIn, subtreeOf } from "./counting";
import type { SubjectCost, SubjectNode } from "./counting";

// A subject paid back by someone else (#217; docs/data-model.md, v0.5, "Paid back"): the pure rule
// of what each of its expenses is still the user's cost, which the month, the benchmarks and the
// categories' averages all count by, and where the subject stands. Every euro counts once: until
// something comes back an expense counts in full; a payback covers the subject as a whole, so it is
// spread over its expenses by their cost, in the month each happened, as a refund (#27) lowers its
// own expense's cost there. What comes back beyond the cost is no income: it lowers no expense
// below nothing, and is only the subject's difference, on its page. That rule is `paidBackPart`.
//
// Subjects with the option may nest (#346): a subject's paid back counts the payback lines of its
// subtree, as its spent counts its subtree's expenses. An expense counts once, at the nearest
// subject with the option first, then what that one left is spread again over its parent with the
// option, and so on up: what came back to a child beyond its cost lowers its parent's other
// expenses, and over a tree the month counts what its highest subject with the option left.

/** Where a paid-back subject stands. */
export type PaybackState = "paid_back" | "partly" | "asked" | "to_ask";

/** A subject with the option, in one currency: what it cost all time, and what came back. */
export type PaidBackSubject = {
  readonly subjectId: string;
  readonly currency: string;
  /** Its subtree's expenses' net cost, by the counting rule (`./counting`), all time to today. */
  readonly spentMinor: number;
  /** The sum of its payback lines and of its descendants'. */
  readonly paidBackMinor: number;
  /**
   * What its subtree's expenses come to once each subject with the option below it took its share
   * (`spentMinor` when none does): what it leaves to the user is spread over that.
   */
  readonly poolMinor: number;
};

/** A payback line as the figures read it: the subject it pays back, its account's currency. */
export type PaybackAmount = {
  readonly subjectId: string;
  readonly currency: string;
  /** Positive. */
  readonly minor: number;
};

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

/** `minor` × `part` / `whole`, rounded to a minor unit, half away from zero, in `bigint`. */
function scaled(minor: number, part: number, whole: number): number {
  const divisor = BigInt(whole);
  const product = BigInt(minor) * BigInt(part);
  const quotient = product / divisor;
  const rest = product % divisor;
  const away = TWO * (rest < ZERO ? -rest : rest) >= divisor;

  return Number(away ? quotient + (product < ZERO ? -ONE : ONE) : quotient);
}

/**
 * How much of what was spent the payback covers: what came back, never more than what was spent.
 * The one place that says what comes back beyond the cost does.
 */
const paidBackPart = (spentMinor: number, paidBackMinor: number) =>
  Math.max(0, Math.min(paidBackMinor, spentMinor));

/**
 * What of an expense's net cost `netMinor` is left to the user, its subject having cost
 * `spentMinor` and been paid back `paidBackMinor`: net × (spent − min(paid back, spent)) / spent,
 * rounded to a minor unit, half away from zero, computed in `bigint`. The net itself when nothing
 * was spent.
 */
export function shareLeft(netMinor: number, spentMinor: number, paidBackMinor: number): number {
  if (spentMinor <= 0) {
    return netMinor;
  }

  return scaled(netMinor, spentMinor - paidBackPart(spentMinor, paidBackMinor), spentMinor);
}

/**
 * What of `minor` the subject `figures` leaves to the user, `minor` being what an expense came to
 * once the subjects with the option below it took their share: minor × left / pool, where left is
 * spent − min(paid back, spent), never above the pool. As `shareLeft` when none is below it.
 */
function leftBy(minor: number, figures: PaidBackSubject): number {
  const { spentMinor, paidBackMinor, poolMinor } = figures;

  if (spentMinor <= 0 || poolMinor <= 0) {
    return minor;
  }

  const left = spentMinor - paidBackPart(spentMinor, paidBackMinor);

  return scaled(minor, Math.min(left, poolMinor), poolMinor);
}

/** The figures of the subjects with the option, by subject and currency (`keyOf`). */
type FiguresByKey = ReadonlyMap<string, PaidBackSubject>;

const keyOf = (subjectId: string, currency: string) => JSON.stringify([subjectId, currency]);

/** Each subject's ancestors with the option, itself first when it has it, the nearest first. */
function chainsOf(
  nodes: ReadonlyArray<SubjectNode>,
  withOption: ReadonlySet<string>,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]));

  return new Map(
    nodes.map((node) => {
      const chain: Array<string> = [];
      const walked = new Set<string>();
      let at: string | null = node.id;

      // A cycle the database let through (none: every move refuses one) cannot loop the walk.
      while (at !== null && !walked.has(at)) {
        walked.add(at);

        if (withOption.has(at)) {
          chain.push(at);
        }

        at = parents.get(at) ?? null;
      }

      return [node.id, chain];
    }),
  );
}

/**
 * What of an expense of `netMinor` on the subjects `subjectIds` is left to the user once each
 * subject with the option above them took its share, the nearest first: through those below `below`
 * alone when it is given (the subjects outside its subtree left out). On several subjects, the
 * smallest, never more than the net.
 */
function leftOfExpense(
  subjectIds: ReadonlyArray<string>,
  currency: string,
  netMinor: number,
  chains: ReadonlyMap<string, ReadonlyArray<string>>,
  figures: FiguresByKey,
  below: string | null,
): number {
  return subjectIds.reduce((least, id) => {
    const chain = chains.get(id) ?? [];
    const end = below === null ? chain.length : chain.indexOf(below);

    if (end < 0) {
      return least;
    }

    const left = chain.slice(0, end).reduce((minor, each) => {
      const known = figures.get(keyOf(each, currency));

      return known === undefined ? minor : leftBy(minor, known);
    }, netMinor);

    return Math.min(least, left);
  }, netMinor);
}

/**
 * The subjects with the option (`withOption`), each per currency its expenses or its payback lines
 * hold: what its subtree cost (`costs`, read for every subject with the option, by the counting
 * rule), what came back to it and to its descendants (`paybacks`), and what its subtree's expenses
 * come to once the subjects with the option below it took their share. In `withOption`'s order.
 */
export function paidBackSubjectsOf(
  nodes: ReadonlyArray<SubjectNode>,
  withOption: ReadonlyArray<string>,
  costs: ReadonlyArray<SubjectCost>,
  paybacks: ReadonlyArray<PaybackAmount>,
): ReadonlyArray<PaidBackSubject> {
  const chains = chainsOf(nodes, new Set(withOption));
  const figures = new Map<string, PaidBackSubject>();
  const depthOf = (id: string) => chains.get(id)?.length ?? 0;

  // The deepest first: a subject's pool reads the figures of those with the option below it.
  for (const id of withOption.toSorted((a, b) => depthOf(b) - depthOf(a))) {
    const subtree = subtreeOf(nodes, id);
    const sums = new Map<string, Omit<PaidBackSubject, "subjectId" | "currency">>();
    const nothing = { spentMinor: 0, paidBackMinor: 0, poolMinor: 0 };
    const sumOf = (currency: string) => sums.get(currency) ?? nothing;

    for (const cost of countedIn(costs, subtree)) {
      const known = sumOf(cost.currency);
      const kept = leftOfExpense(cost.subjectIds, cost.currency, cost.minor, chains, figures, id);

      sums.set(cost.currency, {
        ...known,
        spentMinor: known.spentMinor + cost.minor,
        poolMinor: known.poolMinor + kept,
      });
    }

    for (const line of paybacks) {
      if (subtree.has(line.subjectId)) {
        const known = sumOf(line.currency);

        sums.set(line.currency, { ...known, paidBackMinor: known.paidBackMinor + line.minor });
      }
    }

    for (const [currency, sum] of sums) {
      figures.set(keyOf(id, currency), { subjectId: id, currency, ...sum });
    }
  }

  return [...figures.values()].toSorted(
    (a, b) => withOption.indexOf(a.subjectId) - withOption.indexOf(b.subjectId),
  );
}

/**
 * What of each expense is left to the user, by `paidBack` (the subjects with the option and their
 * figures, per currency): an expense attached to such a subject or to one of its descendants
 * (`subjectsOf`, by entry) counts at the share its nearest subject with the option leaves, then at
 * the share its parent with the option leaves of that, and so on up (#346); on several subjects, at
 * the smallest share left (the larger paid back), never both. Any other counts in full.
 */
export function leftToUserOf(
  nodes: ReadonlyArray<SubjectNode>,
  paidBack: ReadonlyArray<PaidBackSubject>,
  subjectsOf: ReadonlyMap<string, ReadonlyArray<string>>,
): (entryId: string, currency: string, netMinor: number) => number {
  if (paidBack.length === 0) {
    return (_entryId, _currency, netMinor) => netMinor;
  }

  const chains = chainsOf(nodes, new Set(paidBack.map((each) => each.subjectId)));
  const figures = new Map(paidBack.map((each) => [keyOf(each.subjectId, each.currency), each]));

  return (entryId, currency, netMinor) =>
    leftOfExpense(subjectsOf.get(entryId) ?? [], currency, netMinor, chains, figures, null);
}

/**
 * Where a paid-back subject stands: `paid_back` when settled by hand, or when something was spent
 * and what came back reaches it; `partly` when something came back, less than spent; `asked` when
 * nothing came back and the user asked; `to_ask` otherwise.
 */
export function paybackStateOf(figures: {
  readonly spentMinor: number;
  readonly paidBackMinor: number;
  readonly askedOn: string | null;
  readonly settledOn: string | null;
}): PaybackState {
  const { spentMinor, paidBackMinor } = figures;

  if (figures.settledOn !== null || (spentMinor > 0 && paidBackMinor >= spentMinor)) {
    return "paid_back";
  }

  if (paidBackMinor > 0 && paidBackMinor < spentMinor) {
    return "partly";
  }

  if (paidBackMinor === 0 && figures.askedOn !== null) {
    return "asked";
  }

  return "to_ask";
}
