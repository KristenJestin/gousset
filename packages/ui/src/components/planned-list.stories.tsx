import type { Meta, StoryObj } from "@storybook/react-vite";

import { InFrench } from "../stories/in-french";
import { AppShell, Block, NavLink, Page, TabLink } from "./app-shell";
import { PlannedList, PlannedListItem } from "./planned-list";

/** #277's invented four, on 20 March 2026. */
function Four() {
  return (
    <div className="max-w-6xl">
      <PlannedList label="Your planned payments">
        <PlannedListItem
          href="#salary"
          name="Salary - Example Corp"
          avatar={{ name: "Example Corp" }}
          income
          account="Current account"
          rhythm="monthly, on the last business day"
          next="Mar 31"
          amount="about +€2,150.00 ±5%"
          shortAmount="≈ +€2,150.00 ±5%"
          latest={{ label: "paid", tone: "done", detail: "Feb 27 · €2,148.60" }}
        />
        <PlannedListItem
          href="#phone"
          name="Phone - Mobileco"
          avatar={{ name: "Mobileco" }}
          account="Current account"
          rhythm="monthly, on the 1st"
          next="Apr 1"
          amount="€9.99"
          latest={{ label: "late", tone: "error", detail: "expected Mar 1" }}
        />
        <PlannedListItem
          href="#loan"
          name="Home loan"
          account="Current account"
          rhythm="monthly, on the 10th · until Jun 10, 2045"
          next="Apr 10"
          amount="€612.40"
          latest={{ label: "paid", tone: "done", detail: "Mar 10 · €612.40" }}
        />
        <PlannedListItem
          href="#insurance"
          name="Car insurance"
          avatar={{ name: "Example Mutual" }}
          account="Current account"
          rhythm="yearly, on Mar 15"
          next="Mar 15, 2027"
          amount="about €640.00 ±5%"
          shortAmount="≈ €640.00 ±5%"
          latest={{ label: "changed", tone: "action", detail: "€652.10 on Mar 16 (+€12.10)" }}
        />
      </PlannedList>
    </div>
  );
}

/**
 * Two incomes with long names, in a block as on the page, so that the list is as wide as there:
 * 984 px of window here is the app's 1240, its sidebar taken off.
 */
function LongNamed({ french = false }: { french?: boolean }) {
  const words = french
    ? {
        title: "Vos paiements prévus",
        account: "Compte courant",
        rhythm: "chaque mois, le dernier jour ouvré",
        next: "31 mars",
        amount: "environ +2 150,00 € ±5 %",
        shortAmount: "≈ +2 150,00 € ±5 %",
        latest: { label: "payé", tone: "done", detail: "27 févr. · 2 148,60 €" } as const,
      }
    : {
        title: "Your planned payments",
        account: "Current account",
        rhythm: "monthly, on the last business day",
        next: "Mar 31",
        amount: "about +€2,150.00 ±5%",
        shortAmount: "≈ +€2,150.00 ±5%",
        latest: { label: "paid", tone: "done", detail: "Feb 27 · €2,148.60" } as const,
      };

  const { title, ...facts } = words;

  return (
    <Block title={title}>
      <PlannedList label={title}>
        <PlannedListItem
          href="#vouchers"
          name="Meal vouchers - Example Corporation"
          avatar={{ name: "Example Corporation" }}
          income
          {...facts}
        />
        <PlannedListItem
          href="#salary"
          name="Monthly salary - Example Corporation"
          avatar={{ name: "Example Corporation" }}
          income
          {...facts}
        />
      </PlannedList>
    </Block>
  );
}

/** #485's ten invented names, of 30 to 40 characters, with what each row says. */
const TEN = {
  en: {
    screen: "Planned payments",
    title: "Your planned payments",
    account: "Current account",
    rows: [
      ["Monthly salary - Example Corporation", "Example Corporation"],
      ["Meal vouchers - Example Corporation", "Example Corporation"],
      ["Car insurance - Example Mutual Company", "Example Mutual"],
      ["Home loan instalment - Example Bank", "Example Bank"],
      ["Mobile phone plan - Example Telecom", "Example Telecom"],
      ["Fibre internet - Example Networks", "Example Networks"],
      ["Electricity contract - Example Power", "Example Power"],
      ["Public transport pass - Example City", "Example City"],
      ["Gym membership - Example Sports Club", "Example Sports Club"],
      ["Streaming subscription - Example Studios", "Example Studios"],
    ],
    rhythm: "monthly, on the last business day",
    until: "monthly, on the 10th · until Jun 10, 2045",
    next: "Mar 31",
    later: "Mar 15, 2027",
    income: { amount: "about +€2,050.00 ±10%", shortAmount: "≈ +€2,050.00 ±10%" },
    about: { amount: "about €640.00 ±€20.00", shortAmount: "≈ €640.00 ±€20.00" },
    exact: { amount: "€612.40" },
    paid: { label: "paid", tone: "done", detail: "Feb 27 · €2,048.60" },
    changed: { label: "changed", tone: "action", detail: "€652.10 on Mar 16 (+€12.10)" },
    late: { label: "late", tone: "error", detail: "expected Mar 1" },
  },
  fr: {
    screen: "Paiements prévus",
    title: "Vos paiements prévus",
    account: "Compte courant",
    rows: [
      ["Salaire mensuel - Société Exemple SA", "Société Exemple"],
      ["Titres-restaurant - Société Exemple", "Société Exemple"],
      ["Assurance auto - Mutuelle Exemple", "Mutuelle Exemple"],
      ["Échéance du prêt - Banque Exemple", "Banque Exemple"],
      ["Forfait mobile - Exemple Télécom", "Exemple Télécom"],
      ["Abonnement fibre - Exemple Réseaux", "Exemple Réseaux"],
      ["Contrat d’électricité - Exemple Énergie", "Exemple Énergie"],
      ["Transports en commun - Ville Exemple", "Ville Exemple"],
      ["Salle de sport - Club Sportif Exemple", "Club Sportif"],
      ["Vidéo à la demande - Studios Exemple SAS", "Studios Exemple"],
    ],
    rhythm: "chaque mois, le dernier jour ouvré",
    until: "chaque mois, le 10 · jusqu’au 10 juin 2045",
    next: "31 mars",
    later: "15 mars 2027",
    income: { amount: "environ +2 050,00 € ±10 %", shortAmount: "≈ +2 050,00 € ±10 %" },
    about: { amount: "environ 640,00 € ±20,00 €", shortAmount: "≈ 640,00 € ±20,00 €" },
    exact: { amount: "612,40 €" },
    paid: { label: "payé", tone: "done", detail: "27 févr. · 2 048,60 €" },
    changed: { label: "modifié", tone: "action", detail: "652,10 € le 16 mars (+12,10 €)" },
    late: { label: "en retard", tone: "error", detail: "attendu le 1er mars" },
  },
} as const;

// What the first rows say instead of an exact amount, paid: the same in both languages.
const AMOUNT_OF = ["income", "income", "about"] as const;
const LATEST_OF = ["paid", "paid", "changed", "paid", "late"] as const;

/** The list on its screen, in the app's frame: a window here is as wide as the app's. */
function Screen({ language }: { language: keyof typeof TEN }) {
  const words = TEN[language];

  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={<NavLink icon="planned" label={words.screen} href="#planned" />}
      footer={null}
      tabBar={<TabLink icon="planned" label={words.screen} href="#planned" />}
    >
      <Page title={words.screen}>
        <Block title={words.title}>
          <PlannedList label={words.title}>
            {words.rows.map(([name, merchant], index) => (
              <PlannedListItem
                key={name}
                href={`#${index}`}
                name={name}
                avatar={{ name: merchant }}
                income={index < 2}
                account={words.account}
                rhythm={index === 3 ? words.until : words.rhythm}
                next={index === 2 ? words.later : words.next}
                {...words[AMOUNT_OF[index] ?? "exact"]}
                latest={words[LATEST_OF[index] ?? "paid"]}
              />
            ))}
          </PlannedList>
        </Block>
      </Page>
    </AppShell>
  );
}

/**
 * The planned payments (#282; docs/wireframes, screen 12), one row each, sorted by the next
 * occurrence by the page, the name first (#485): its merchant's logo or initials (none for one
 * matched by a label, its room kept, #484), its name whole (and "income" for one), under it its
 * account (while the page shows every account) and its rhythm in words; its next day, its amount on
 * one line ("≈" and its tolerance when approximate, "about" said to screen readers, a + for an
 * income) and the latest occurrence's state as its chip alone, its detail in a tooltip. A table's
 * columns while the list is 672 px or wider; narrower, the name, the next day and the amount. The
 * whole row opens the payment's page.
 *
 * Motion: none of its own. A row's background shows on hover in 150 ms and the tooltip fades in
 * 150 ms, both cut under reduced motion.
 */
const meta = {
  title: "Planned/PlannedList",
  component: Four,
} satisfies Meta<typeof Four>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const French: Story = {
  render: () => (
    <InFrench>
      <Four />
    </InFrench>
  ),
};

/** A phone: each row its name, its next day and its amount. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A long name is whole (#485), and the income's chip beside it too (#483). */
export const LongNames: Story = {
  render: () => <LongNamed />,
};

export const LongNamesFrench: Story = {
  render: () => (
    <InFrench>
      <LongNamed french />
    </InFrench>
  ),
};

/** Ten planned payments on their screen (#485): every name whole at 1024 px and wider. */
export const OnTheScreen: Story = {
  parameters: { layout: "fullscreen" },
  render: () => <Screen language="en" />,
};

export const OnTheScreenFrench: Story = {
  parameters: { layout: "fullscreen" },
  render: () => (
    <InFrench>
      <Screen language="fr" />
    </InFrench>
  ),
};
