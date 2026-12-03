import type { PriceSourceId } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { getLocale, locales, setLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";
import { Block } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { ColorSchemePicker } from "@gousset/ui/components/color-scheme-picker";
import { Combobox } from "@gousset/ui/components/combobox";
import { FormMessage } from "@gousset/ui/components/form-message";
import { List, ListItem } from "@gousset/ui/components/list";
import { PriceSettings } from "@gousset/ui/components/price-settings";
import { Actions } from "@gousset/ui/components/screen";
import { SegmentedChoice } from "@gousset/ui/components/segmented-choice";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { Switch } from "@gousset/ui/components/switch";
import { CURRENCY_CODES } from "@gousset/ui/lib/money";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";

import {
  getConnectedClients,
  getMcpDoor,
  revokeConnectedClient,
  setMcpDoor,
} from "@/functions/mcp";
import type { ColorSchemeChoice } from "@/functions/color-scheme";
import { setUserCurrency } from "@/functions/currency";
import { getHolidayCountries, setUserHolidayCountry } from "@/functions/holiday-country";
import { getPriceSettings, setPriceSettings } from "@/functions/prices";
import { setSingleKeyShortcuts } from "@/functions/shortcuts";
import { errorMessage } from "@/i18n/messages";
import { colorSchemeKept, keepColorScheme } from "@/lib/account-color-scheme";
import { refusalOf } from "@/lib/refusal";
import { whileBusy } from "@/lib/while-busy";
import { invalidatePositionValues } from "@/queries/invalidate";

/** Each language, in its own words: the same in every language. */
const LANGUAGE_NAMES = {
  en: m.languageEnglish,
  fr: m.languageFrench,
} satisfies { [locale in Locale]: () => string };

/** Each price source, by its own name: the same in every language. */
const SOURCE_NAMES = {
  yahoo: m.settingsPricesSourceYahoo,
} satisfies { [Source in PriceSourceId]: () => string };

/**
 * The general settings: how the interface looks and speaks, the installation's price settings
 * (#251), the MCP clients the user allowed and, for the administrator, the MCP door itself. The
 * colour scheme is kept on the account, like the single-key shortcuts.
 */
export const Route = createFileRoute("/_authed/settings/")({
  loader: async () => {
    const [clients, door, prices, countries] = await Promise.all([
      getConnectedClients(),
      getMcpDoor(),
      getPriceSettings(),
      getHolidayCountries(),
    ]);

    return { clients, door, prices, countries };
  },
  component: GeneralSettings,
});

function GeneralSettings() {
  // The colour scheme's saves on their way (`keepColorScheme` sends them in order): pending until
  // the last ends (#238), since a reload before then would paint the account's previous choice.
  const [schemeSaves, setSchemeSaves] = useState(0);

  async function keepScheme(scheme: ColorSchemeChoice) {
    setSchemeSaves((saves) => saves + 1);
    await keepColorScheme(scheme);
    setSchemeSaves((saves) => saves - 1);
  }

  return (
    <>
      <Block title={m.settingsLanguageTitle()} description={m.settingsLanguageDescription()}>
        <SegmentedChoice
          label={m.settingsLanguageTitle()}
          value={getLocale()}
          choices={locales.map((locale) => ({ value: locale, label: LANGUAGE_NAMES[locale]() }))}
          // The reload waits for a scheme just picked to reach the account (frame.tsx says why).
          onChange={(locale) => void colorSchemeKept().then(() => setLocale(locale))}
        />
      </Block>
      <Block title={m.settingsColorSchemeTitle()} description={m.settingsColorSchemeDescription()}>
        <ColorSchemePicker
          label={m.settingsColorSchemeTitle()}
          choices={{
            system: m.colorSchemeSystem(),
            light: m.colorSchemeLight(),
            dark: m.colorSchemeDark(),
          }}
          pending={schemeSaves > 0}
          onChange={(scheme) => void keepScheme(scheme)}
        />
      </Block>
      <CurrencySettings />
      <HolidayCountrySettings />
      <ShortcutSettings />
      <PricesSettings />
      <McpSettings />
    </>
  );
}

/**
 * Turns the single-key shortcuts off or on again (WCAG 2.2, 2.1.4 Character Key Shortcuts), kept
 * on the account. The switch moves at once and shows the value being saved, pending until the save
 * ends (#224): a reload before then would not find it; one save at a time, so that two quick
 * toggles cannot land out of order. Otherwise it shows what the account holds: a refusal puts it
 * back to that, and says so.
 */
function ShortcutSettings() {
  const router = useRouter();
  const { user } = Route.useRouteContext();
  const formatForDisplay = useFormatForDisplay();
  const [saving, setSaving] = useState<boolean>();
  const [error, setError] = useState<string>();

  async function turn(next: boolean) {
    if (saving !== undefined) {
      return;
    }

    setSaving(next);

    const refusal = await refusalOf(() => setSingleKeyShortcuts({ data: { on: next } }));

    setError(refusal === undefined ? undefined : errorMessage(refusal));

    if (refusal === undefined) {
      // The root reads the setting again: the shortcuts, and this switch, follow it.
      await router.invalidate();
    }

    setSaving(undefined);
  }

  return (
    <Block title={m.settingsShortcutsTitle()}>
      <Switch
        label={m.settingsSingleKeyShortcuts()}
        description={m.settingsSingleKeyShortcutsDescription({ keys: formatForDisplay("Mod+/") })}
        checked={saving ?? user.singleKeyShortcuts}
        pending={saving !== undefined}
        onCheckedChange={(next) => void turn(next)}
      />
      <FormMessage message={error} />
    </Block>
  );
}

/** Every currency the user can keep, by its ISO 4217 code alone. */
const CURRENCY_ITEMS = CURRENCY_CODES.map((code) => ({ value: code, label: code }));

/**
 * The user's currency, kept on the account: the one their set benchmarks are written in. As the
 * shortcuts' switch, the choice shows at once and is saved without a button, one save at a time,
 * pending until the save ends (#238): a reload before then would not find it. A refusal puts back
 * what the account holds, and says so.
 */
function CurrencySettings() {
  const router = useRouter();
  const { user } = Route.useRouteContext();
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState<string>();

  async function choose(next: string) {
    if (saving !== undefined || next === user.currency) {
      return;
    }

    setSaving(next);

    const refusal = await refusalOf(() => setUserCurrency({ data: { currency: next } }));

    setError(refusal === undefined ? undefined : errorMessage(refusal));

    if (refusal === undefined) {
      // The root reads the account again: every page writes set benchmarks in the new currency.
      await router.invalidate();
    }

    setSaving(undefined);
  }

  return (
    <Block title={m.settingsCurrencyTitle()} description={m.settingsCurrencyDescription()}>
      <Combobox
        label={m.settingsCurrencyTitle()}
        hideLabel
        placeholder={m.fieldCurrencyPlaceholder()}
        items={CURRENCY_ITEMS}
        value={saving ?? user.currency}
        pending={saving !== undefined}
        onValueChange={(next) => {
          if (next !== null) {
            void choose(next);
          }
        }}
        error={error}
      />
    </Block>
  );
}

/**
 * The country whose public holidays move a planned payment's day (#278), kept on the account, as
 * the currency is: the choice shows at once and is saved without a button, one save at a time,
 * pending until the save ends. Each country by its name in the interface's language, the browser's
 * own. Nothing moves but the combobox's own list, as the currency's.
 */
function HolidayCountrySettings() {
  const router = useRouter();
  const { user } = Route.useRouteContext();
  const { countries } = Route.useLoaderData();
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState<string>();
  const names = new Intl.DisplayNames([getLocale()], { type: "region" });

  const items = countries
    .map((code) => ({ value: code, label: names.of(code) ?? code }))
    .toSorted((one, other) => one.label.localeCompare(other.label, getLocale()));

  async function choose(next: string) {
    if (saving !== undefined || next === user.holidayCountry) {
      return;
    }

    setSaving(next);

    const refusal = await refusalOf(() => setUserHolidayCountry({ data: { country: next } }));

    setError(refusal === undefined ? undefined : errorMessage(refusal));

    if (refusal === undefined) {
      await router.invalidate();
    }

    setSaving(undefined);
  }

  return (
    <Block
      title={m.settingsHolidayCountryTitle()}
      description={m.settingsHolidayCountryDescription()}
    >
      <Combobox
        label={m.settingsHolidayCountryTitle()}
        hideLabel
        placeholder={m.fieldCountryPlaceholder()}
        items={items}
        value={saving ?? user.holidayCountry}
        pending={saving !== undefined}
        onValueChange={(next) => {
          if (next !== null) {
            void choose(next);
          }
        }}
        error={error}
      />
    </Block>
  );
}

/**
 * When the price job last worked or failed, written alike on the server and in the browser: in
 * UTC, which it says; undefined for never.
 */
function momentOf(iso: string | null, locale: string): string | undefined {
  if (iso === null) {
    return undefined;
  }

  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** What the administrator sets: fetching on or off, and the source. */
type PriceChoice = { readonly enabled: boolean; readonly source: PriceSourceId };

/**
 * The installation's price settings (#251; docs/data-model.md, v0.6, `installation_settings`):
 * whether prices are fetched once a day and from which source, and when the job last worked and
 * last failed. Every user reads them, since a position says why it has no price; the administrator
 * alone changes them. As the shortcuts' switch, a change shows at once, pending until its save
 * ends, one save at a time; a refusal puts back what the installation holds, and says so.
 */
function PricesSettings() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { prices } = Route.useLoaderData();
  const [saving, setSaving] = useState<PriceChoice>();
  const [error, setError] = useState<string>();
  const locale = getLocale();
  const shown = saving ?? { enabled: prices.enabled, source: prices.source };

  // The last run failed: its failure is later than its last success, or it never worked.
  const failing =
    prices.failedAt !== null &&
    (prices.succeededAt === null || prices.failedAt > prices.succeededAt);

  const sources = prices.sources.map((source) => ({
    value: source,
    label: SOURCE_NAMES[source](),
  }));

  async function change(next: PriceChoice) {
    if (saving !== undefined) {
      return;
    }

    setSaving(next);

    const refusal = await refusalOf(() => setPriceSettings({ data: next }));

    setError(refusal === undefined ? undefined : errorMessage(refusal));

    if (refusal === undefined) {
      // The loader reads the settings again, and the positions their reason for no price.
      await Promise.all([router.invalidate(), invalidatePositionValues(queryClient)]);
    }

    setSaving(undefined);
  }

  return (
    <Block title={m.settingsPricesTitle()} description={m.settingsPricesDescription()}>
      <PriceSettings
        enabled={shown.enabled}
        source={shown.source}
        sources={sources}
        succeededAt={momentOf(prices.succeededAt, locale)}
        failedAt={momentOf(prices.failedAt, locale)}
        failing={failing}
        staleAfterDays={prices.staleAfterDays}
        canManage={prices.canManage}
        pending={saving !== undefined}
        onEnabledChange={(enabled) => void change({ ...shown, enabled })}
        onSourceChange={(chosen) => {
          const source = prices.sources.find((each) => each === chosen);

          if (source !== undefined && source !== shown.source) {
            void change({ ...shown, source });
          }
        }}
        error={error}
      />
    </Block>
  );
}

function McpSettings() {
  const router = useRouter();
  const { clients, door } = Route.useLoaderData();
  const [revoked, setRevoked] = useState<string>();
  const [clientsError, setClientsError] = useState<string>();
  const [doorError, setDoorError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function revoke(clientId: string, name: string) {
    const refusal = await whileBusy(setBusy, () =>
      refusalOf(() => revokeConnectedClient({ data: { clientId } })),
    );

    // A failure says so, and the page stays as it is, the client listed: never a silent
    // "revoked", and no reload that would take the message away.
    if (refusal !== undefined) {
      setRevoked(undefined);
      setClientsError(errorMessage(refusal));

      return;
    }

    setClientsError(undefined);
    setRevoked(m.mcpRevoked({ client: name }));
    await router.invalidate();
  }

  async function turn(open: boolean) {
    const refusal = await whileBusy(setBusy, () => refusalOf(() => setMcpDoor({ data: { open } })));

    if (refusal !== undefined) {
      setDoorError(errorMessage(refusal));

      return;
    }

    setDoorError(undefined);
    await router.invalidate();
  }

  const doorState = door.servable
    ? door.open
      ? m.mcpDoorOpen()
      : m.mcpDoorClosed()
    : m.mcpDoorUnavailable();

  return (
    <>
      <Block
        title={m.mcpClientsTitle()}
        description={m.mcpClientsDescription({ endpoint: door.endpoint })}
      >
        {clients.length === 0 ? (
          <StatusMessage message={m.mcpNoClients()} />
        ) : (
          <List label={m.mcpClientsTitle()}>
            {clients.map((client) => (
              <ListItem
                key={client.clientId}
                title={client.name}
                description={
                  client.host === null ? undefined : m.mcpClientFrom({ host: client.host })
                }
                tags={[client.canWrite ? m.mcpReadWrite() : m.mcpReadOnly()]}
                action={
                  <Button
                    variant="secondary"
                    loading={busy}
                    aria-label={m.mcpRevokeLabel({ client: client.name })}
                    onClick={() => void revoke(client.clientId, client.name)}
                  >
                    {m.mcpRevoke()}
                  </Button>
                }
              />
            ))}
          </List>
        )}
        <StatusMessage message={revoked} />
        <FormMessage message={clientsError} />
      </Block>
      {door.canManage ? (
        <Block title={m.mcpDoorTitle()} description={doorState}>
          {door.servable ? (
            <Actions>
              <Button variant="secondary" loading={busy} onClick={() => void turn(!door.open)}>
                {door.open ? m.mcpTurnOff() : m.mcpTurnOn()}
              </Button>
            </Actions>
          ) : null}
          <FormMessage message={doorError} />
        </Block>
      ) : null}
    </>
  );
}
