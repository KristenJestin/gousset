/**
 * The planned payments' query keys (#282), from one factory (docs/architecture.md, "Data loading
 * and skeletons"). Every key starts with `plannedKeys.all`: a change of one planned payment reads
 * the list, every page and the lines near an occurrence again.
 */
export const plannedKeys = {
  all: ["planned"] as const,
  list: () => [...plannedKeys.all, "list"] as const,
  /** A planned payment's page. */
  detail: (plannedId: string) => [...plannedKeys.all, "detail", plannedId] as const,
  /** The lines "Link a line" offers for an occurrence. */
  linkable: (plannedId: string, day: string) =>
    [...plannedKeys.all, "linkable", plannedId, day] as const,
  /** The next occurrences of a schedule being typed, by its fields. */
  preview: (fields: ReadonlyArray<string | number | null>) =>
    [...plannedKeys.all, "preview", ...fields] as const,
};
