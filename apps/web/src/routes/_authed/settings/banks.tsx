import type { AccountSummary, InstitutionSummary } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { Block, ScreenBlock } from "@gousset/ui/components/app-shell";
import { BankList, BankSheet } from "@gousset/ui/components/bank-settings";
import type {
  BankDraft,
  BankLogoChange,
  BankSheetAccount,
  BankSheetErrors,
  BankSummary,
} from "@gousset/ui/components/bank-settings";
import { Button } from "@gousset/ui/components/button";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { bankKey } from "@gousset/ui/lib/bank-choices";
import { notify } from "@gousset/ui/lib/notify";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import {
  createInstitution,
  deleteInstitution,
  editInstitution,
  mergeInstitution,
} from "@/functions/institutions";
import { bankRefusalMessage } from "@/i18n/messages";
import {
  institutionAvatar,
  institutionLogoSrc,
  removeInstitutionLogo,
  uploadInstitutionLogo,
} from "@/lib/institution-logo";
import type { LogoAnswer } from "@/lib/merchant-logo";
import { logoFileRefusal } from "@/lib/merchant-logo";
import { accountQueries, invalidateAccounts } from "@/queries/accounts";
import { institutionQueries } from "@/queries/institutions";

/**
 * Settings, Banks (#209): the user's banks by name, each with its logo or initials and how many
 * accounts are at it; one opens in a side sheet to rename it, give it its colour and logo, merge it
 * into another bank (a twin of its name, as an update leaves two spellings of one bank, chosen at
 * first) or delete it when no account is at it. "New bank", beside the title, opens the same sheet,
 * empty. A refusal of the server is said in the sheet, which stays open.
 *
 * Motion: none of its own. The section fades in as any screen does (200 ms); the sheet slides in
 * from its edge (300 ms) and out (200 ms), its confirmations fade and grow (200 ms) (`BankSheet`);
 * a row's background shows on hover in 150 ms (`BankList`). Cut under reduced motion.
 */
export const Route = createFileRoute("/_authed/settings/banks")({
  loader: async ({ context: { queryClient } }) => {
    // The accounts too: a bank's sheet names its own.
    await Promise.all([
      queryClient.ensureQueryData(institutionQueries.list()),
      queryClient.ensureQueryData(accountQueries.list()),
    ]);
  },
  component: Banks,
});

/**
 * The sheet opened, on which bank (none for a new one), as it was last read or written, and its
 * opening's count. Kept here so that a bank merged or deleted, gone from the list read again, still
 * titles its sheet while it closes.
 */
type Opening = { key: number; institution: InstitutionSummary | null };

/** A call that failed outright, as a refusal the sheet can say. */
const FAILED = { ok: false as const, code: "UNKNOWN", name: undefined };

/** A failed call answers a refusal: the React Compiler has no `try` to handle in a component. */
function settled<Answer>(call: Promise<Answer>): Promise<Answer | typeof FAILED> {
  return call.then(
    (answer) => answer,
    () => FAILED,
  );
}

/** A refusal of the bank written, under the field it is about. */
function errorsOf(code: string, name: string | undefined, creating: boolean): BankSheetErrors {
  switch (code) {
    case "NAME_TAKEN": {
      // Made here, a name taken is that bank to open; renamed, the two are merged instead.
      return {
        name:
          creating && name !== undefined
            ? m.bankRefusalNameTakenNew({ name })
            : bankRefusalMessage(code, name),
      };
    }

    case "NAME_BLANK":
    case "NAME_TOO_LONG": {
      return { name: bankRefusalMessage(code) };
    }

    default: {
      return { form: bankRefusalMessage(code, name) };
    }
  }
}

/** Uploads the logo picked, or removes the saved one; nothing for a logo kept. */
function writeLogo(institutionId: string, logo: BankLogoChange): Promise<LogoAnswer | undefined> {
  switch (logo.kind) {
    case "kept": {
      return Promise.resolve(undefined);
    }

    case "picked": {
      return uploadInstitutionLogo(institutionId, logo.file);
    }

    case "removed": {
      return removeInstitutionLogo(institutionId);
    }
  }
}

/** Writes the bank: made when new, edited with what changed from `saved` otherwise. */
function writeBank(saved: InstitutionSummary | undefined, draft: BankDraft) {
  if (saved === undefined) {
    return settled(createInstitution({ data: { name: draft.name, color: draft.color } }));
  }

  return settled(
    editInstitution({
      data: {
        institutionId: saved.id,
        name: draft.name === saved.name ? undefined : draft.name,
        color: draft.color === saved.look.color ? undefined : draft.color,
      },
    }),
  );
}

/** The accounts at a bank, open and closed, by name, as its sheet names them. */
function accountsAt(
  institutionId: string,
  accounts: ReadonlyArray<AccountSummary>,
): ReadonlyArray<BankSheetAccount> {
  return accounts
    .flatMap((account) =>
      account.institutionId === institutionId
        ? [{ id: account.id, name: account.name, closed: account.closedOn !== null }]
        : [],
    )
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

/** Why a picked file cannot be a logo, said at once; undefined when it may be one. */
function checkLogo(file: File): string | undefined {
  const refused = logoFileRefusal(file);

  return refused === undefined ? undefined : bankRefusalMessage(refused);
}

function Banks() {
  const { data: institutions } = useSuspenseQuery(institutionQueries.list());
  const { data: accountList } = useSuspenseQuery(accountQueries.list());
  const queryClient = useQueryClient();
  // The last sheet opened stays drawn while it closes, so that it leaves as it came.
  const [opening, setOpening] = useState<Opening>();
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<BankSheetErrors>({});

  const accounts = [
    ...accountList.groups.flatMap((group) => group.accounts),
    ...accountList.closed,
  ];

  const banks: ReadonlyArray<BankSummary> = institutions.map((institution) => ({
    id: institution.id,
    ...institutionAvatar(institution),
    accounts: institution.accounts.open + institution.accounts.closed,
  }));

  const show = (institutionId: string | null) => {
    setOpening({
      key: (opening?.key ?? 0) + 1,
      institution: institutions.find((each) => each.id === institutionId) ?? null,
    });
    setErrors({});
    setOpen(true);
  };

  // The bank as the list reads it now, else as the sheet last had it.
  const opened = opening?.institution ?? undefined;

  const bank =
    opened === undefined
      ? undefined
      : (institutions.find((each) => each.id === opened.id) ?? opened);

  async function save(draft: BankDraft) {
    const creating = bank === undefined;
    const answer = await writeBank(bank, draft);

    if (!answer.ok) {
      setErrors(errorsOf(answer.code, answer.name, creating));

      return;
    }

    const { institution } = answer;

    // Written: the sheet edits it from here on, whether its logo is kept or not.
    setOpening({ key: opening?.key ?? 0, institution });

    const logo = await writeLogo(institution.id, draft.logo);

    // The banks, and the accounts, which show their bank's name and look.
    await invalidateAccounts(queryClient);

    if (logo !== undefined && "refused" in logo) {
      setErrors({
        logo: m.bankLogoNotSaved({
          name: institution.name,
          reason: bankRefusalMessage(logo.refused),
        }),
      });

      return;
    }

    setErrors({});
    notify.saved({
      description: creating
        ? m.bankCreated({ name: institution.name })
        : m.bankSaved({ name: institution.name }),
    });
    setOpen(false);
  }

  async function merge(institutionId: string, intoId: string) {
    const answer = await settled(mergeInstitution({ data: { institutionId, intoId } }));

    if (!answer.ok) {
      setErrors({ form: bankRefusalMessage(answer.code, answer.name) });

      return;
    }

    await invalidateAccounts(queryClient);
    notify.saved({
      description: m.bankMerged({ merged: answer.merged.merged, into: answer.merged.into.name }),
    });
    setOpen(false);
  }

  async function remove(institutionId: string) {
    const answer = await settled(deleteInstitution({ data: { institutionId } }));

    if (!answer.ok) {
      setErrors({ form: bankRefusalMessage(answer.code, answer.name) });

      return;
    }

    await invalidateAccounts(queryClient);
    notify.saved({ description: m.bankDeleted({ name: answer.deleted.name }) });
    setOpen(false);
  }

  const others =
    bank === undefined
      ? []
      : institutions.flatMap((each) =>
          each.id === bank.id ? [] : [{ id: each.id, name: each.name }],
        );

  const sheet =
    opening === undefined ? null : (
      <BankSheet
        key={opening.key}
        open={open}
        onOpenChange={setOpen}
        editing={bank?.name ?? null}
        initial={{
          name: bank?.name ?? "",
          color: bank?.look.color ?? null,
          logo: { kind: "kept" },
        }}
        logoSrc={bank === undefined ? undefined : institutionLogoSrc(bank.id, bank.look)}
        checkLogo={checkLogo}
        accounts={bank === undefined ? [] : accountsAt(bank.id, accounts)}
        others={others}
        suggestedMerge={
          bank === undefined
            ? undefined
            : others.find((other) => bankKey(other.name) === bankKey(bank.name))?.id
        }
        onSave={save}
        onMerge={bank === undefined ? undefined : (intoId) => merge(bank.id, intoId)}
        onDelete={bank === undefined ? undefined : () => remove(bank.id)}
        errors={errors}
      />
    );

  const newBank = (
    <Button icon="add" onClick={() => show(null)}>
      {m.uiBanksNew()}
    </Button>
  );

  if (banks.length === 0) {
    return (
      <>
        <ScreenBlock>
          <EmptyState
            icon="bank"
            title={m.banksEmptyTitle()}
            description={m.banksEmptyDescription()}
            action={{ label: m.uiBanksNew(), icon: "add", onClick: () => show(null) }}
          />
        </ScreenBlock>
        {sheet}
      </>
    );
  }

  return (
    <>
      <Block title={m.banksTitle()} description={m.banksDescription()} actions={newBank}>
        <BankList banks={banks} onOpen={show} />
      </Block>
      {sheet}
    </>
  );
}
