import type { AccountSummary, ValuedAccount } from "@gousset/core";
import { DEFAULT_TOP_UP_DAYS } from "@gousset/core/account-values";
import { m } from "@gousset/i18n/messages";
import {
  AccountGroup,
  AccountsGroupingChoice,
  AccountsOverviewSkeleton,
  AccountsTotals,
  BankGroup,
  ClosedAccounts,
  GroupedAccounts,
} from "@gousset/ui/components/accounts-overview";
import type {
  AccountsGrouping,
  AccountsOverviewTotal,
} from "@gousset/ui/components/accounts-overview";
import { Page } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Effect, Option, Schema } from "effect";
import { useState } from "react";

import { AccountRowLink } from "@/components/app-link";
import type { AccountFormResult, AccountFormValues } from "@/components/account-form";
import { AccountForm, accountFormInput } from "@/components/account-form";
import { DataBlock } from "@/components/data-block";
import { createAccount } from "@/functions/accounts";
import { shortDay } from "@/lib/account-day";
import {
  accountEnvelopeLabel,
  accountGroupLabel,
  accountNames,
  lockedWords,
} from "@/lib/account-labels";
import { allRestricted, bankSides } from "@/lib/bank-groups";
import { institutionAvatar } from "@/lib/institution-logo";
import { missingPricesText } from "@/lib/position-prices";
import { accountQueries, invalidateAccounts } from "@/queries/accounts";
import { institutionQueries } from "@/queries/institutions";

/**
 * The page's address: how its accounts are grouped (#209), by use when it names none
 * (`?grouping=bank` for by bank), as the operations keep their filters in theirs: an address opens
 * the same grouping. One that cannot be read is by use.
 */
const AccountsSearch = Schema.Struct({
  grouping: Schema.optional(
    Schema.UndefinedOr(Schema.Literals(["use", "bank"])).pipe(
      Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
    ),
  ),
});

export const Route = createFileRoute("/_authed/accounts/")({
  validateSearch: Schema.toStandardSchemaV1(AccountsSearch),
  loader: async ({ context: { queryClient } }) => {
    // The banks too: the account's form offers them as soon as it opens.
    await Promise.all([
      queryClient.ensureQueryData(accountQueries.list()),
      queryClient.ensureQueryData(institutionQueries.list()),
    ]);
  },
  component: AccountsPage,
});

/** A new account's values but its currency, which starts from the user's own. */
const NEW_ACCOUNT: Omit<AccountFormValues, "currency"> = {
  name: "",
  choice: "current",
  institution: "",
  mode: "lines",
  openingBalanceMinor: 0,
  openedOn: null,
  settlesIntoAccountId: null,
  creditOrder: "oldest_first",
  balanceCategoryId: null,
  topUpDays: DEFAULT_TOP_UP_DAYS,
  topUpCapMinor: null,
  issuerAliases: [],
  ownEnvelope: null,
  contributionCapMinor: null,
  envelopeKeyDate: null,
  borrowedMinor: null,
};

/** What a row shows of an account (#491): its worth, null while an investment's value is unknown. */
const shownOf = (account: ValuedAccount) => ("value" in account.worth ? account.worth.value : null);

/** An account's bank as its row draws it; undefined for none. */
function bankOf(account: AccountSummary) {
  return account.institutionId === null || account.institution === null
    ? undefined
    : institutionAvatar({
        id: account.institutionId,
        name: account.institution,
        look: account.institutionLook ?? { color: null, logo: null },
      });
}

function AccountsPage() {
  return (
    <Page title={m.accountsTitle()}>
      <DataBlock
        title={m.accountsTitle()}
        skeleton={<AccountsOverviewSkeleton />}
        resetKey="accounts"
      >
        <Overview />
      </DataBlock>
    </Page>
  );
}

function Overview() {
  const { data } = useSuspenseQuery(accountQueries.list());
  const { user, currentMonth } = Route.useRouteContext();
  const { grouping = "use" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const [formOpen, setFormOpen] = useState(false);
  const [formOpened, setFormOpened] = useState(0);
  const [justCreatedId, setJustCreatedId] = useState<string>();

  const openCurrentAccounts = data.groups
    .flatMap((group) => group.accounts)
    .filter((account) => account.kind === "current")
    .map((account) => ({ id: account.id, name: account.name }));

  // Each opening starts from an empty form, with no past refusal.
  function openForm() {
    setFormOpened((count) => count + 1);
    setFormOpen(true);
  }

  const chooseGrouping = (next: AccountsGrouping) => {
    void navigate({
      search: { grouping: next === "use" ? undefined : next },
      replace: true,
      resetScroll: false,
    });
  };

  async function handleCreate(values: AccountFormValues): Promise<AccountFormResult> {
    try {
      const result = await createAccount({ data: accountFormInput(values) });

      if (!result.ok) {
        return result;
      }

      // The list, and the banks: one may have been made with the account, or counts one more.
      await invalidateAccounts(queryClient);

      return { ok: true, id: result.id };
    } catch {
      return { ok: false, code: "UNKNOWN" };
    }
  }

  const form = (
    <AccountForm
      key={formOpened}
      open={formOpen}
      onOpenChange={setFormOpen}
      title={m.accountFormCreateTitle()}
      submitLabel={m.accountFormCreateSubmit()}
      initial={{ ...NEW_ACCOUNT, currency: user.currency }}
      settlesIntoChoices={openCurrentAccounts}
      today={currentMonth}
      onSubmit={handleCreate}
      onSaved={setJustCreatedId}
    />
  );

  const totals: ReadonlyArray<AccountsOverviewTotal> = data.groups
    .filter((group) => group.totals.length > 0)
    .map((group) => ({
      id: group.group,
      label: accountGroupLabel(group.group),
      amounts: group.totals,
    }));

  const nameOf = accountNames(data);

  // An open investment account whose value is unknown counts at its cash alone: said once (#491).
  const notes = data.groups.flatMap((group) =>
    group.accounts.flatMap((account) =>
      "unvalued" in account.worth
        ? [
            {
              id: account.id,
              text: m.accountsCashAlone({
                account: nameOf(account),
                why: missingPricesText(account.worth.unvalued.length, account.currency, locale),
              }),
            },
          ]
        : [],
    ),
  );

  const hasAnyAccount =
    data.groups.some((group) => group.accounts.length > 0) || data.closed.length > 0;

  if (!hasAnyAccount) {
    return (
      <>
        <EmptyState
          icon="accounts"
          title={m.accountsEmptyTitle()}
          description={m.accountsEmptyDescription()}
          action={{ label: m.accountsAddAccount(), icon: "add", onClick: openForm }}
        />
        {form}
      </>
    );
  }

  // One row as every grouping draws it: each group shows what it needs of it.
  const row = (account: ValuedAccount, rowIndex: number) => (
    <AccountRowLink
      key={account.id}
      to="/accounts/$accountId"
      params={{ accountId: account.id }}
      name={account.name}
      envelope={accountEnvelopeLabel(account.choice)}
      locked={lockedWords(account.envelopeFigures, locale) ?? undefined}
      bank={bankOf(account)}
      use={accountGroupLabel(account.group)}
      tracking={account.mode}
      through={
        account.statementsUntil === null
          ? null
          : shortDay(account.statementsUntil.day, locale, currentMonth)
      }
      balance={shownOf(account)}
      restricted={account.group === "restricted"}
      justCreated={account.id === justCreatedId}
      index={rowIndex}
    />
  );

  const byUse = data.groups
    .filter((group) => group.accounts.length > 0)
    .map((group, index) => (
      <AccountGroup
        key={group.group}
        id={group.group}
        title={accountGroupLabel(group.group)}
        totals={group.totals}
        index={index}
      >
        {group.accounts.map((account, rowIndex) => row(account, rowIndex))}
      </AccountGroup>
    ));

  // By name, the accounts at no bank last, as the server gives them.
  const byBank = data.byInstitution.map((group, index) => (
    <BankGroup
      key={group.institution?.id ?? "none"}
      bank={group.institution === null ? null : institutionAvatar(group.institution)}
      count={group.accounts.length}
      totals={group.totals}
      split={bankSides(
        group.accounts.map((account) => ({ group: account.group, balance: account.counted })),
      )}
      restricted={allRestricted(group.accounts)}
      index={index}
    >
      {group.accounts.map((account, rowIndex) => row(account, rowIndex))}
    </BankGroup>
  ));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AccountsGroupingChoice value={grouping} onChange={chooseGrouping} />
        <Button icon="add" onClick={openForm}>
          {m.accountsAddAccount()}
        </Button>
      </div>
      <AccountsTotals totals={totals} notes={notes} />
      <GroupedAccounts grouping={grouping} byUse={byUse} byBank={byBank} />
      {data.closed.length === 0 ? null : (
        <ClosedAccounts count={data.closed.length}>
          {data.closed.map((account) => (
            <AccountRowLink
              key={account.id}
              to="/accounts/$accountId"
              params={{ accountId: account.id }}
              name={account.name}
              envelope={accountEnvelopeLabel(account.choice)}
              bank={bankOf(account)}
              tracking={account.mode}
              through={
                account.statementsUntil === null
                  ? null
                  : shortDay(account.statementsUntil.day, locale, currentMonth)
              }
              balance={shownOf(account)}
              closed
            />
          ))}
        </ClosedAccounts>
      )}
      {form}
    </div>
  );
}
