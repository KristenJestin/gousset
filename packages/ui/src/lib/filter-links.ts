import { createContext } from "react";
import type { ReactNode } from "react";

/** What a line shows that can be clicked to list the lines that share it (#415). */
export type FilterTarget = {
  readonly kind: "merchant" | "category" | "account" | "subject";
  /** The merchant's, category's, account's or subject's id, which the address holds. */
  readonly id: string;
  /** Its name as the line shows it ("Riverside Bakery", "Groceries › Bakery"). */
  readonly name: string;
};

/**
 * How a `FilterTarget` becomes a link: the page gives a router link to the operations with that
 * filter added to the ones already set, the components of `packages/ui` stay out of the router.
 * `title` says what the link does, worded in the page's language, for the link's description.
 */
export type RenderFilterLink = (
  target: FilterTarget,
  children: ReactNode,
  title: string,
) => ReactNode;

/** Where the page gives its links; without one, a name is plain text, as in a story or a preview. */
export const FilterLinks = createContext<RenderFilterLink | undefined>(undefined);
