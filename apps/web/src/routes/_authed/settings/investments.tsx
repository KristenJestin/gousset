import { m } from "@gousset/i18n/messages";
import { Block, ScreenBlock } from "@gousset/ui/components/app-shell";
import { AlertDialog } from "@gousset/ui/components/dialog";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { FormMessage } from "@gousset/ui/components/form-message";
import { SecurityNameForm, SecurityNames } from "@gousset/ui/components/security-names";
import type { SecurityNamesItem } from "@gousset/ui/components/security-names";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { changeSecurityName, forgetSecurityName } from "@/functions/security-names";
import { whileBusy } from "@/lib/while-busy";
import { investmentKeys } from "@/queries/investment-keys";
import { investmentQueries } from "@/queries/investments";

/**
 * Settings, Investments (#472): the ISINs the user gave for the securities a broker's file names
 * without one, each changed in a dialog or forgotten after a question, the next file naming it then
 * asking again. Neither moves an operation already saved, which the dialogs say; after a change, the
 * dialog stays to say how many a file repeating them would add again, when there are any.
 *
 * Motion: none of its own. The section fades in as any screen does (200 ms); the dialogs fade and
 * grow (200 ms), rising from the bottom on a phone (300 ms) (`Dialog`); a row changes and leaves at
 * once. Cut under reduced motion.
 */
export const Route = createFileRoute("/_authed/settings/investments")({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(investmentQueries.securityNames()),
  component: InvestmentSettings,
});

/** The name a dialog is open for, and its opening's count: each opening starts anew. */
type Target = { readonly item: SecurityNamesItem; readonly opened: number };

function InvestmentSettings() {
  const { data: names } = useSuspenseQuery(investmentQueries.securityNames());
  const queryClient = useQueryClient();
  // The last target stays while its dialog closes, so that it leaves as it came.
  const [changing, setChanging] = useState<Target>();
  const [changeOpen, setChangeOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const [saved, setSaved] = useState<string>();
  const [forgetting, setForgetting] = useState<SecurityNamesItem>();
  const [forgetOpen, setForgetOpen] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [status, setStatus] = useState<string>();

  const reread = () => queryClient.invalidateQueries({ queryKey: investmentKeys.securityNames() });

  async function change(name: string, isin: string) {
    // A failed call answers `undefined`: the React Compiler has no `try` to handle in a component.
    const result = await whileBusy(setSending, () =>
      changeSecurityName({ data: { name, isin } }).then(
        (answer) => answer,
        () => undefined,
      ),
    );

    if (result === undefined) {
      setRefusal(m.errorUnknown());

      return;
    }

    if (!result.ok) {
      setRefusal(
        result.code === "INVALID_ISIN" ? m.investmentsRefusalInvalidIsin() : m.securityNamesGone(),
      );

      return;
    }

    setRefusal(undefined);
    setStatus(m.securityNamesChanged({ name, isin: isin.replaceAll(/\s/g, "").toUpperCase() }));
    await reread();

    if (result.repeatable === null) {
      setChangeOpen(false);

      return;
    }

    const { operations, isin: replaced } = result.repeatable;

    setSaved(
      operations === 1
        ? m.securityNamesRepeatableOne({ isin: replaced })
        : m.securityNamesRepeatableOther({ count: operations, isin: replaced }),
    );
  }

  async function forget(name: string) {
    const result = await forgetSecurityName({ data: { name } }).then(
      (answer) => answer,
      () => undefined,
    );

    if (result === undefined) {
      setFailure(m.errorUnknown());

      return;
    }

    setFailure(undefined);
    setStatus(m.securityNamesForgotten({ name }));
    await reread();
  }

  return (
    <>
      <StatusMessage message={status} />
      <FormMessage message={failure} />
      {names.length === 0 ? (
        <ScreenBlock>
          <EmptyState
            icon="investments"
            title={m.securityNamesEmptyTitle()}
            description={m.securityNamesEmptyDescription()}
          />
        </ScreenBlock>
      ) : (
        <Block title={m.securityNamesTitle()} description={m.securityNamesDescription()}>
          <SecurityNames
            items={names}
            onChange={(item) => {
              setChanging({ item, opened: (changing?.opened ?? 0) + 1 });
              setRefusal(undefined);
              setSaved(undefined);
              setChangeOpen(true);
            }}
            onForget={(item) => {
              setForgetting(item);
              setFailure(undefined);
              setForgetOpen(true);
            }}
          />
        </Block>
      )}
      {changing === undefined ? null : (
        <SecurityNameForm
          key={changing.opened}
          open={changeOpen}
          onOpenChange={setChangeOpen}
          description={m.securityNamesChangeDescription({ name: changing.item.name })}
          isin={changing.item.isin}
          error={refusal}
          sending={sending}
          saved={saved}
          onSubmit={(isin) => void change(changing.item.name, isin)}
          onInput={() => setRefusal(undefined)}
        />
      )}
      <AlertDialog
        open={forgetOpen}
        onOpenChange={setForgetOpen}
        title={m.securityNamesForgetTitle()}
        description={forgetting === undefined ? "" : m.securityNamesForgetDescription(forgetting)}
        confirmLabel={m.securityNamesForgetConfirm()}
        destructive
        onConfirm={() => (forgetting === undefined ? undefined : forget(forgetting.name))}
      />
    </>
  );
}
