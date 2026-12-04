import { AccountRow } from "@gousset/ui/components/accounts-overview";
import { NavLink, SectionLink, TabLink } from "@gousset/ui/components/app-shell";
import { ButtonLink } from "@gousset/ui/components/button-link";
import { FilterAnchor } from "@gousset/ui/components/filter-link";
import { ListLinkItem } from "@gousset/ui/components/list";
import { PaybackWaitingItem } from "@gousset/ui/components/payback-waiting";
import { PlannedListItem } from "@gousset/ui/components/planned-list";
import { SubjectGroupItem } from "@gousset/ui/components/subject-group";
import { PaybackThroughItem } from "@gousset/ui/components/subject-payback";
import { SubjectTreeItem } from "@gousset/ui/components/subject-tree";
import { TextLink } from "@gousset/ui/components/text-link";
import { createLink } from "@tanstack/react-router";

// `packages/ui`'s links, navigating inside the app without a reload. The router marks the current
// one `aria-current="page"`, which the frame's links read.

export const AppLink = createLink(TextLink);

/** A name a line shows, a link to the lines that share it (#415). */
export const AppFilterLink = createLink(FilterAnchor);

/** A link that looks like a button: the next step of a task, on another page. */
export const AppButtonLink = createLink(ButtonLink);

export const AppNavLink = createLink(NavLink);

export const AppTabLink = createLink(TabLink);

export const AppSectionLink = createLink(SectionLink);

/** One row of a `List` that opens what it names, a router link to its page. */
export const ListRowLink = createLink(ListLinkItem);

/** One row of the accounts overview, a router link to its page. */
export const AccountRowLink = createLink(AccountRow);

/** One subject of the subjects' tree, a router link to its page. */
export const SubjectTreeLink = createLink(SubjectTreeItem);

/** One subject of a group (#300), at the head of the group's page, a router link to its page. */
export const SubjectGroupLink = createLink(SubjectGroupItem);

/** One subject the user still waits to be paid back for (#217), a router link to its page. */
export const PaybackWaitingLink = createLink(PaybackWaitingItem);

/** One subject within a paid-back one that what came back went through (#357), to its page. */
export const PaybackThroughLink = createLink(PaybackThroughItem);

/** One planned payment of their list (#282), a router link to its page. */
export const PlannedRowLink = createLink(PlannedListItem);
