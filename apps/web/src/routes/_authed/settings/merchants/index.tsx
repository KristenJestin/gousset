import type { ListedMerchant } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { Block, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { ErrorState } from "@gousset/ui/components/error-state";
import { FormMessage } from "@gousset/ui/components/form-message";
import { List, ListSkeleton } from "@gousset/ui/components/list";
import { SegmentedChoice } from "@gousset/ui/components/segmented-choice";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { TextField } from "@gousset/ui/components/text-field";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { useDebouncer } from "@tanstack/react-pacer";
import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { ListRowLink } from "@/components/app-link";
import { MerchantForm } from "@/components/merchant-form";
import { merchantAvatar } from "@/lib/merchant-logo";
import { labelsCount, merchantsCount } from "@/lib/merchant-words";
import { merchantQueries } from "@/queries/merchants";

/** How long the search waits for the typing to stop before it applies. */
const TYPING_WAIT_MS = 300;

/**
 * The user's merchants (#24), by name, recognised from the lines of each import or made by hand
 * (#204): a search on their names and cleaned labels, a page at a time, each row with the
 * merchant's logo or initials and opening its own page; a payment intermediary (#30) says so under
 * its name, and one no line names (#403) says "no line". "No line", beside "All", lists only those,
 * for the user to delete or merge. "New merchant", beside the title, opens the merchant's form in a
 * side sheet; once made, its page shows it.
 *
 * Motion: none of its own. The section fades in as any screen does (200 ms), and a new search or
 * choice keeps the last rows until its own come, so nothing flashes; the choice's colours change in
 * 200 ms (`SegmentedChoice`); the form's sheet slides in from its edge (300 ms) and out (200 ms);
 * each cut under reduced motion (`MerchantForm`).
 */
export const Route = createFileRoute("/_authed/settings/merchants/")({
  loader: async ({ context: { queryClient } }) => {
    await queryClient.ensureInfiniteQueryData(merchantQueries.list(""));
  },
  component: MerchantsSettings,
});

function MerchantsSettings() {
  const locale = usePageLanguage();
  const navigate = Route.useNavigate();
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const typing = useDebouncer(setText, { wait: TYPING_WAIT_MS });
  const [shown, setShown] = useState<"all" | "lineless">("all");
  const lineless = shown === "lineless";
  const merchants = useInfiniteQuery(merchantQueries.list(text.trim(), lineless));
  const pages = merchants.data?.pages ?? [];
  const total = pages[0]?.total;
  const rows = pages.flatMap((page) => page.merchants);
  // The form's openings, each a new form; open while `open`.
  const [opened, setOpened] = useState(0);
  const [open, setOpen] = useState(false);

  const newMerchant = (
    <Button
      icon="add"
      onClick={() => {
        setOpened(opened + 1);
        setOpen(true);
      }}
    >
      {m.merchantsNew()}
    </Button>
  );

  const form =
    opened === 0 ? null : (
      <MerchantForm
        key={opened}
        open={open}
        onOpenChange={setOpen}
        onSaved={(made) =>
          void navigate({
            to: "/settings/merchants/$merchantId",
            params: { merchantId: made.id },
          })
        }
      />
    );

  // No merchant at all, as the server says it with no search (not the last search's, kept). The
  // form stays in one place either way: a merchant made there, whose logo was refused, ends the
  // empty state and must keep its form.
  if (total === 0 && text.trim() === "" && !lineless && !merchants.isPlaceholderData) {
    return (
      <>
        <ScreenBlock>
          <EmptyState
            icon="merchant"
            title={m.merchantsEmptyTitle()}
            description={m.merchantsEmptyDescription()}
            links={newMerchant}
          />
        </ScreenBlock>
        {form}
      </>
    );
  }

  return (
    <>
      <Block
        title={m.merchantsTitle()}
        description={m.merchantsDescription()}
        actions={newMerchant}
      >
        <TextField
          type="search"
          label={m.merchantsSearch()}
          placeholder={m.merchantsSearchPlaceholder()}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            typing.maybeExecute(event.target.value);
          }}
          autoComplete="off"
        />
        <SegmentedChoice
          label={m.merchantsShown()}
          value={shown}
          choices={[
            { value: "all", label: m.merchantsShownAll() },
            { value: "lineless", label: m.merchantsShownLineless() },
          ]}
          onChange={setShown}
        />
        <StatusMessage message={countOf(total, locale, lineless && text.trim() === "")} />
        {merchants.isError && merchants.data === undefined ? (
          <ErrorState onRetry={() => void merchants.refetch()} />
        ) : (
          <Rows rows={total === undefined ? undefined : rows} locale={locale} />
        )}
        {merchants.hasNextPage ? (
          <div className="flex flex-col items-start gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={merchants.isFetchingNextPage}
              onClick={() => void merchants.fetchNextPage()}
            >
              {m.merchantsShowMore()}
            </Button>
            <FormMessage
              message={merchants.isFetchNextPageError ? m.merchantsMoreFailed() : undefined}
            />
          </div>
        ) : null}
      </Block>
      {form}
    </>
  );
}

/**
 * How many merchants match, said once a list comes; none of all those no line names (`lineless`,
 * with no search) says there is nothing to tidy up.
 */
function countOf(total: number | undefined, locale: string, lineless: boolean): string | undefined {
  if (total === undefined) {
    return undefined;
  }

  if (total === 0) {
    return lineless ? m.merchantsNoLineless() : m.merchantsNoMatch();
  }

  return merchantsCount(total, locale);
}

/** What a row says under a merchant's name: its labels, then no line and an intermediary's mark. */
function rowDescription(merchant: ListedMerchant, locale: string): string {
  const counted = labelsCount(merchant.aliases, locale);
  const labels = merchant.lineless ? m.merchantsLabelsLineless({ labels: counted }) : counted;

  return merchant.intermediary ? m.merchantsLabelsIntermediary({ labels }) : labels;
}

/** The merchants listed, each opening its page; their skeleton until a first list comes. */
function Rows({
  rows,
  locale,
}: {
  rows: ReadonlyArray<ListedMerchant> | undefined;
  locale: string;
}) {
  if (rows === undefined) {
    return <ListSkeleton label={m.merchantsTitle()} />;
  }

  if (rows.length === 0) {
    return null;
  }

  return (
    <List label={m.merchantsTitle()}>
      {rows.map((merchant) => (
        <ListRowLink
          key={merchant.id}
          to="/settings/merchants/$merchantId"
          params={{ merchantId: merchant.id }}
          title={merchant.name}
          avatar={merchantAvatar(merchant)}
          description={rowDescription(merchant, locale)}
        />
      ))}
    </List>
  );
}
