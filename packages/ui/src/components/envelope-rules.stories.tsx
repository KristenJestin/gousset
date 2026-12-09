import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { Block } from "./data-block";
import { EnvelopeRules, EnvelopeRulesSkeleton } from "./envelope-rules";
import type { EnvelopeRulesProps } from "./envelope-rules";

const eur = (minor: number) => ({ minor, currency: "EUR" });

// Made-up accounts, as on the screenshots' day, 24 Oct. 2026.

/** A PEA near its cap, opened this year: five years to go. */
const PEA: EnvelopeRulesProps = {
  name: "PEA",
  envelope: "pea",
  measure: "deposits",
  counted: eur(14_200_000),
  knownSince: null,
  cap: eur(15_000_000),
  keyDate: "3 February 2031",
  openedOn: "3 February 2026",
  untilKey: { years: 4, months: 3, days: 10 },
  ageShare: 0.144,
};

/** A life insurance contract: no cap, its eight years two thirds gone. */
const LIFE_INSURANCE: EnvelopeRulesProps = {
  name: "Life insurance",
  envelope: "life_insurance",
  measure: "deposits",
  counted: eur(3_840_000),
  knownSince: null,
  cap: null,
  keyDate: "12 March 2029",
  openedOn: "12 March 2021",
  untilKey: { years: 2, months: 4, days: 16 },
  ageShare: 0.71,
};

/** A Livret A its interest took over the cap; no key date. */
const LIVRET_A: EnvelopeRulesProps = {
  name: "Livret A",
  envelope: "livret_a",
  measure: "balance",
  counted: eur(2_318_000),
  knownSince: null,
  cap: eur(2_295_000),
  keyDate: null,
  openedOn: "5 January 2019",
  untilKey: null,
  ageShare: null,
};

/** A savings account under an envelope of the user's own, with a cap and no key date. */
const OWN: EnvelopeRulesProps = {
  name: "LDDS",
  envelope: "other",
  measure: "balance",
  counted: eur(650_000),
  knownSince: null,
  cap: eur(1_200_000),
  keyDate: null,
  openedOn: "2 September 2024",
  untilKey: null,
  ageShare: null,
};

/** A company PER (#530): no cap, its money locked until the retirement day the user gave. */
const PER: EnvelopeRulesProps = {
  name: "PER",
  envelope: "per",
  measure: "deposits",
  counted: eur(50_400),
  knownSince: null,
  cap: null,
  keyDate: "1 March 2050",
  openedOn: "1 January 2027",
  untilKey: { years: 23, months: 2, days: 0 },
  ageShare: 0.04,
};

/** The block as the account's page shows it, in its block. */
function InBlock(props: EnvelopeRulesProps) {
  return (
    <div className="max-w-md">
      <Block title="Tax envelope">
        <EnvelopeRules {...props} />
      </Block>
    </div>
  );
}

/** The block drawn again at each press: its bars fill from zero. */
function Appearing() {
  const [shown, setShown] = useState(0);

  return (
    <div className="flex max-w-md flex-col items-start gap-4">
      <div className="w-full">
        <EnvelopeRules key={shown} {...PEA} />
      </div>
      <Button variant="secondary" onClick={() => setShown(shown + 1)}>
        Show again
      </Button>
    </div>
  );
}

/**
 * An account's tax envelope, on its page (#253; docs/wireframes, screen 4, "Envelope rules"): its
 * name, then what counts against its cap (the money paid in, or the balance) against the cap with
 * a bar and the room left, then its key date with a bar of the time gone since the opening and the
 * time left, and last what the envelope implies. With no cap, what counts shows without a bar;
 * with no key date, its row is not drawn; with what counts unknown (an investment account kept by
 * its balance), the room left is said to be unknown. The page gives the name and the days, already
 * worded; the component writes the amounts and the rest.
 *
 * Loading: `EnvelopeRulesSkeleton`, the name, two rows and the sentence.
 *
 * Motion: each bar fills from zero when the block appears, in 200 ms, ease-out; cut under reduced
 * motion. Widths are SVG attributes, so the server's markup carries no style attribute.
 */
const meta = {
  title: "Accounts/EnvelopeRules",
  component: InBlock,
  args: PEA,
} satisfies Meta<typeof InBlock>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A PEA near its cap: €8,000 left, its five years barely begun. */
export const PeaNearItsCap: Story = {};

/** Life insurance: no cap, so what was paid in shows without a bar; eight years to its key date. */
export const LifeInsurance: Story = { args: LIFE_INSURANCE };

/** A Livret A over its cap, from its interest: nothing left, what is over said; no key date. */
export const LivretAOverItsCap: Story = { args: LIVRET_A };

/** A retirement savings plan (#530): no cap, locked until its retirement day. */
export const RetirementPlan: Story = { args: PER };

/** A savings account under an envelope of the user's own. */
export const OwnEnvelope: Story = { args: OWN };

/** A PEA kept by its balance that no transfer is paired to: what was paid in is not known. */
export const KeptByItsBalance: Story = { args: { ...PEA, counted: null } };

/**
 * A PEA kept by its balance, opened before its first transfer paired (#397): what was paid in is
 * known since that transfer, the room left at most what it says.
 */
export const PaidInKnownSince: Story = {
  args: { ...PEA, counted: eur(52_500), knownSince: "3 October 2025", openedOn: "14 June 2019" },
};

/** Life insurance past its key date: its bar full. */
export const KeyDateReached: Story = {
  args: {
    ...LIFE_INSURANCE,
    keyDate: "30 June 2023",
    openedOn: "30 June 2015",
    untilKey: null,
    ageShare: 1,
  },
};

/** "Show again" draws the block anew: its bars fill from zero. */
export const Appears: Story = { render: () => <Appearing /> };

export const Loading: Story = { render: () => <EnvelopeRulesSkeleton /> };

/** On a French page (`<html lang="fr">`): amounts and words in French. */
export const French: Story = {
  args: { ...PEA, keyDate: "3 février 2031", openedOn: "3 février 2026" },
  render: (args) => (
    <InFrench>
      <InBlock {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
