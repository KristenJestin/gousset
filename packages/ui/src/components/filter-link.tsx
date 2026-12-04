import { use } from "react";
import type { AnchorHTMLAttributes, ReactNode, Ref } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { FilterLinks } from "../lib/filter-links";
import type { FilterTarget } from "../lib/filter-links";

/**
 * The look of a link that lists the lines sharing what a line shows (#415): the name as it reads,
 * underlined when pointed at or focused, never coloured as a link. The app turns it into a router
 * link with `createLink`. It sits above the row it is in (`relative`, and reachable under a row's
 * `pointer-events-none`): a press on it never opens the row's line.
 *
 * Motion: none of its own; the underline comes at once.
 */
export function FilterAnchor({
  ref,
  ...props
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className"> & { ref?: Ref<HTMLAnchorElement> }) {
  return (
    <a
      ref={ref}
      {...props}
      data-slot="filter-link"
      className="pointer-events-auto relative min-w-0 truncate rounded-sm underline-offset-4 outline-none hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    />
  );
}

/**
 * A name a line shows (its merchant, category, account or subject), a link to the lines that share
 * it when the page gives links (`FilterLinks`), else the name alone. Each press adds that filter
 * to the ones set.
 */
export function FilterLink({ target, children }: { target: FilterTarget; children: ReactNode }) {
  const render = use(FilterLinks);
  const words = useUiMessages().operations;

  return render === undefined ? (
    children
  ) : (
    // A press on the link stays its own: it never reaches the row the link is in, which opens its
    // line. The box takes no room of its own.
    <span className="contents" onClick={(event) => event.stopPropagation()}>
      {render(target, children, words.filterBy(target.name))}
    </span>
  );
}
