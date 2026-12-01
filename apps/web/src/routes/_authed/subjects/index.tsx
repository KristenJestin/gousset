import type { SubjectListed } from "@gousset/core";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Navigate, createFileRoute, redirect } from "@tanstack/react-router";

import { subjectQueries } from "@/queries/subjects";

/** The subject the screen opens on: the first open one of the tree, the first archived when all are. */
function firstShown(subjects: ReadonlyArray<SubjectListed>): SubjectListed | undefined {
  return subjects.find((subject) => !subject.archived) ?? subjects[0];
}

/**
 * The subjects' screen with none chosen: the first open subject of the tree is shown (the first
 * archived one when all are), so that the screen opens on a subject's page; with none at all, the
 * screen says what a subject is for.
 */
export const Route = createFileRoute("/_authed/subjects/")({
  loader: async ({ context: { queryClient } }) => {
    // Asked again rather than read from what the app kept: subjects made elsewhere since (an agent
    // over MCP, another tab) would leave the screen with no subject's page (#298). When it cannot
    // be asked, what the app kept still opens a subject.
    const list = await queryClient
      .fetchQuery({ ...subjectQueries.list(), staleTime: 0 })
      .catch(() => queryClient.ensureQueryData(subjectQueries.list()));

    const first = firstShown(list.subjects);

    if (first !== undefined) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router's redirects are thrown by design.
      throw redirect({
        to: "/subjects/$subjectId",
        params: { subjectId: first.id },
        replace: true,
      });
    }
  },
  component: SubjectsIndex,
});

/**
 * Nothing of its own: the screen's empty state is its layout's. The list may gain a subject while
 * the screen is open (asked again when the window comes back): it then opens on that subject.
 */
function SubjectsIndex() {
  const { data: list } = useSuspenseQuery(subjectQueries.list());
  const first = firstShown(list.subjects);

  return first === undefined ? null : (
    <Navigate to="/subjects/$subjectId" params={{ subjectId: first.id }} replace />
  );
}
