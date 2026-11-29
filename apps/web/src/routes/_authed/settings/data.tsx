import { m } from "@gousset/i18n/messages";
import { Block } from "@gousset/ui/components/app-shell";
import { TextLink } from "@gousset/ui/components/text-link";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { receiptQueries } from "@/queries/receipts";

/**
 * The user's data (#22): the export of everything they keep, one archive downloaded from
 * `/api/export`. The browser downloads it as it does any file, with its own progress; nothing on
 * the page moves. No `download` attribute: the route's attachment downloads it, and its refusal is
 * a page the browser shows. Past what a zip holds, the export leaves the receipts' files out
 * (#217): the page says so before the download, read with it, so that nothing below it jumps.
 */
export const Route = createFileRoute("/_authed/settings/data")({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(receiptQueries.inExport()),
  component: DataSettings,
});

function DataSettings() {
  const { data } = useQuery(receiptQueries.inExport());

  const description =
    data?.receiptFilesLeftOut === true
      ? `${m.exportDescription()} ${m.exportReceiptsLeftOut()}`
      : m.exportDescription();

  return (
    <Block title={m.exportTitle()} description={description}>
      <TextLink href="/api/export">{m.exportDownload()}</TextLink>
    </Block>
  );
}
