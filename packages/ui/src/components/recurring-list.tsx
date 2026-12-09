import { AnimatePresence, domAnimation, LazyMotion, m } from "motion/react";
import type { Variants } from "motion/react";
import { useId, useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { transition } from "../lib/motion";
import { Amount } from "./amount";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Chip } from "./chip";
import { IconButton } from "./icon-button";
import { Menu, MenuItem } from "./menu";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** What the user can say of a row, from its menu, in the page's words. */
export type RecurringAction = {
  label: string;
  /**
   * The answer takes the row out of its group (no subscription, no plan, taken back): it folds
   * away at once, and comes back when `onSelect` answers false (refused); answered true, it stays
   * away until new rows are given, the rows read again, and shows if they hold it. Else (a dialog
   * it opens) the row stays.
   */
  leaves: boolean;
  /** Runs it: true once done (and the rows read again), false when refused. */
  onSelect: () => Promise<boolean>;
};

/** A subscription or a plan, already worded by the page. */
export type RecurringRow = {
  /** Stable from one read to the next, and unique among every group's rows. */
  id: string;
  /** The merchant. */
  name: string;
  /** The merchant's face (#204), beside its name. */
  avatar?: AvatarFace;
  /** Under its name: "Monthly · next 5 Nov.", "3 of 4 paid · last one 5 Nov." */
  line: string;
  /** What one payment costs. */
  amount: Money;
  /** After its name: "Proposed", "Not a plan". */
  chip?: string;
  /** After its name, on the warning's fill (#515): "Stopped", "Up from €9.99". */
  warning?: string;
  /** Its menu, in order; none, no menu. */
  actions: ReadonlyArray<RecurringAction>;
};

/** One group of rows under its title: the subscriptions, or the plans. */
export type RecurringGroup = {
  id: string;
  title: string;
  /** What the group says with no row. */
  emptyText: string;
  rows: ReadonlyArray<RecurringRow>;
};

export type RecurringListProps = {
  groups: ReadonlyArray<RecurringGroup>;
};

// A row that comes into a group once the list is on screen (an answer moved it there, or undid
// one) fades in, 200 ms. One that leaves folds away as the operations' row just reviewed does
// (`operations-list.tsx`): its height to 0 with its opacity, in 200 ms, ease-out, the rows under it
// coming up. Motion's, cut under reduced motion (`lib/reduced-motion.ts`).
const rowMotion = {
  hidden: { opacity: 0 },
  shown: { opacity: 1 },
  gone: () => ({ height: 0, opacity: 0, transition: transition.base }),
} satisfies Variants;

/** A row taken out by an answer: the rows given at its click, and whether the answer is done. */
type Leaving = { readonly since: ReadonlyArray<RecurringGroup>; readonly settled: boolean };

/** Every row's id, of every group. */
function idsOf(groups: ReadonlyArray<RecurringGroup>): ReadonlySet<string> {
  return new Set(groups.flatMap((group) => group.rows.map((row) => row.id)));
}

/**
 * The month's subscriptions and instalment plans (#324), in groups: each row the merchant's face,
 * its name and a chip, a line the page writes, what one payment costs, and a menu of what the user
 * can say of it ("Not a subscription", "Paid in instalments…"). An answer that takes the row out
 * of its group folds it away at once; it comes back if the answer is refused. A subscription that
 * stopped or whose price rose says so on the warning's fill (#515).
 *
 * Motion: a row that leaves folds away (height and opacity, 200 ms, ease-out); one that comes
 * fades in (200 ms); the first paint does not move. The menu is `Menu`'s. Cut under reduced
 * motion.
 */
export function RecurringList({ groups }: RecurringListProps) {
  const [gone, setGone] = useState<ReadonlyMap<string, Leaving>>(new Map());
  // The rows of the first render are drawn as they are (no style attribute in the server's markup,
  // which the Content Security Policy forbids); only a row that comes after fades in.
  const [first] = useState(() => idsOf(groups));

  // A row answered stays hidden until the rows given are no longer those of its click, then is
  // forgotten: the rows read again say whether it is still there, under the same id or not (a
  // confirmed plan taken back is proposed again). Its answer's promise settles before they reach
  // this list, React Query handing them over a task later (`setTimeout`): forgotten then, it
  // came back whole for that task (#402).
  if ([...gone.values()].some((leaving) => leaving.settled && leaving.since !== groups)) {
    setGone(
      new Map([...gone].filter(([, leaving]) => !leaving.settled || leaving.since === groups)),
    );
  }

  async function run(row: RecurringRow, action: RecurringAction) {
    if (!action.leaves) {
      await action.onSelect();

      return;
    }

    const since = groups;

    setGone((before) => new Map([...before, [row.id, { since, settled: false }]]));

    // A failure is a refusal. The rows were read again by now: one still there comes back.
    const done = await action.onSelect().catch(() => false);

    setGone((before) =>
      done
        ? new Map([...before, [row.id, { since, settled: true }]])
        : new Map([...before].filter(([id]) => id !== row.id)),
    );
  }

  return (
    <LazyMotion features={domAnimation}>
      <div data-slot="recurring-list" className="flex flex-col gap-4">
        {groups.map((group) => (
          <Group
            key={group.id}
            group={group}
            rows={group.rows.filter((row) => !gone.has(row.id))}
            first={first}
            onAction={(row, action) => {
              void run(row, action);
            }}
          />
        ))}
      </div>
    </LazyMotion>
  );
}

function Group({
  group,
  rows,
  first,
  onAction,
}: {
  group: RecurringGroup;
  /** Its rows still shown. */
  rows: ReadonlyArray<RecurringRow>;
  /** The rows of the list's first render, which do not fade in. */
  first: ReadonlySet<string>;
  onAction: (row: RecurringRow, action: RecurringAction) => void;
}) {
  const heading = useId();

  return (
    <div className="flex flex-col gap-1">
      <h3 id={heading} className="text-xs font-medium text-muted-foreground uppercase">
        {group.title}
      </h3>
      <ul aria-labelledby={heading} className="flex flex-col divide-y">
        <AnimatePresence initial={false}>
          {rows.map((row) => (
            <m.li
              key={row.id}
              data-slot="subscription-row"
              variants={rowMotion}
              initial={first.has(row.id) ? undefined : "hidden"}
              animate={first.has(row.id) ? undefined : "shown"}
              exit="gone"
              transition={transition.base}
              // Hidden overflow: a row folding away takes its content with it.
              className="overflow-hidden"
            >
              <Row row={row} onAction={onAction} />
            </m.li>
          ))}
        </AnimatePresence>
      </ul>
      {rows.length === 0 ? (
        <p className="flex h-10 items-center text-sm text-muted-foreground">{group.emptyText}</p>
      ) : null}
    </div>
  );
}

function Row({
  row,
  onAction,
}: {
  row: RecurringRow;
  onAction: (row: RecurringRow, action: RecurringAction) => void;
}) {
  const messages = useUiMessages().recurringList;

  return (
    <div className="flex min-h-12 items-center gap-3 py-2">
      {row.avatar === undefined ? null : (
        <Avatar name={row.avatar.name} src={row.avatar.src} color={row.avatar.color} size="sm" />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{row.name}</span>
          {row.chip === undefined ? null : <Chip>{row.chip}</Chip>}
          {row.warning === undefined ? null : (
            <span
              data-slot="warn-mark"
              className="shrink-0 rounded-sm bg-warning px-1 text-xs font-medium text-warning-foreground"
            >
              {row.warning}
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">{row.line}</span>
      </div>
      <Amount value={row.amount} size="sm" />
      {row.actions.length === 0 ? null : (
        <Menu
          align="end"
          trigger={<IconButton icon="more" size="sm" label={messages.actionsFor(row.name)} />}
        >
          {row.actions.map((action) => (
            <MenuItem
              key={action.label}
              onSelect={() => {
                onAction(row, action);
              }}
            >
              {action.label}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}

/** `RecurringList` on its way: a group's title and `rows` rows of the same height. */
export function RecurringListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-1">
        <Skeleton className="h-4 w-28" />
        <ul className="flex flex-col divide-y">
          {Array.from({ length: rows }, (_, index) => (
            <li key={index} className="flex min-h-12 items-center gap-3 py-2">
              <Skeleton className="size-6 shrink-0" />
              <Skeleton className="h-4 w-40 max-w-full" />
            </li>
          ))}
        </ul>
      </div>
    </SkeletonFrame>
  );
}
