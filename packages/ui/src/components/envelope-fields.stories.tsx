import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { DatePicker } from "./date-picker";
import { EnvelopeFields, RuleValue } from "./envelope-fields";
import { MoneyField } from "./money-field";
import { TextField } from "./text-field";

// Made-up accounts: the rule's values are the law's, as an account's form fills them in.

/** One account's envelope, as the form shows it: which fields, the rule's values, the first. */
type Case = {
  source: "law" | "own";
  /** An envelope of the user's own: its name, empty while unnamed; `null` under the law's. */
  name: string | null;
  /** The cap's field and the rule's cap; `undefined` for no field. */
  cap?: { rule: number | null; value: number | null; hint: string };
  /** The key date's field and the rule's day; `undefined` for no field. */
  keyDate?: { rule: string | null; value: string | null; hint: string };
};

const PEA: Case = {
  source: "law",
  name: null,
  cap: {
    rule: 15_000_000,
    value: 15_000_000,
    hint: "The most that may be paid in, by law: €150,000.",
  },
  keyDate: {
    rule: "2031-02-03",
    value: "2031-02-03",
    hint: "Opened on, plus 5 years: a withdrawal no longer closes the plan.",
  },
};

/** The fields of a case, each value its own until "Back to the rule" puts the rule's back. */
function Fields({ source, name, cap, keyDate }: Case) {
  const [envelopeName, setEnvelopeName] = useState(name ?? "");
  const [capValue, setCapValue] = useState(cap?.value ?? null);
  const [capField, setCapField] = useState(0);
  const [day, setDay] = useState(keyDate?.value ?? null);
  const named = name === null || envelopeName.trim() !== "";

  return (
    <div className="max-w-sm">
      <EnvelopeFields source={source}>
        {name === null ? null : (
          <TextField
            label="Envelope's name"
            description="Leave it empty when the account is under no envelope."
            value={envelopeName}
            onChange={(event) => setEnvelopeName(event.target.value)}
          />
        )}
        {cap === undefined || !named ? null : (
          <RuleValue
            field="Cap"
            changed={capValue !== cap.rule}
            onBackToRule={() => {
              setCapValue(cap.rule);
              setCapField(capField + 1);
            }}
          >
            <MoneyField
              key={capField}
              label="Cap"
              description={cap.hint}
              currency="EUR"
              value={capValue}
              onValueChange={setCapValue}
            />
          </RuleValue>
        )}
        {keyDate === undefined || !named ? null : (
          <RuleValue
            field="Key date"
            changed={day !== keyDate.rule}
            onBackToRule={() => setDay(keyDate.rule)}
          >
            <DatePicker
              label="Key date"
              description={keyDate.hint}
              value={day}
              onValueChange={setDay}
            />
          </RuleValue>
        )}
      </EnvelopeFields>
    </div>
  );
}

/**
 * The tax envelope's section of an account's form (#253): for a PEA, its cap and key date; for
 * life insurance, its key date; for a Livret A, its cap; each filled in from today's law and
 * changeable, since the law changes. A savings or securities account may be under an envelope of
 * the user's own: its name, then a cap and a key date of their own once it is named. A value that
 * differs from the rule shows "Back to the rule" under it, which puts the rule's back. The form
 * composes the fields; the section writes its title, where its values come from, and the button.
 *
 * Motion: none of its own; "Back to the rule" appears and goes at once.
 */
const meta = {
  title: "Forms/EnvelopeFields",
  component: Fields,
  args: PEA,
} satisfies Meta<typeof Fields>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A PEA, both values the law's. */
export const Pea: Story = {};

/** A PEA whose cap differs from the law's: "Back to the rule" under it. */
export const PeaChanged: Story = {
  args: { cap: { rule: 15_000_000, value: 12_000_000, hint: PEA.cap?.hint ?? "" } },
};

/** Life insurance: its key date only, the law setting no cap. */
export const LifeInsurance: Story = {
  args: {
    cap: undefined,
    keyDate: {
      rule: "2029-03-12",
      value: "2029-03-12",
      hint: "Opened on, plus 8 years: the gains are taxed more lightly.",
    },
  },
};

/** A Livret A: its cap only, which is on the balance. */
export const LivretA: Story = {
  args: {
    cap: {
      rule: 2_295_000,
      value: 2_295_000,
      hint: "The most the balance may hold, by law: €22,950. Interest may pass it.",
    },
    keyDate: undefined,
  },
};

/** A securities account: an envelope of the user's own, unnamed, so no cap nor key date yet. */
export const SecuritiesUnnamed: Story = {
  args: {
    source: "own",
    name: "",
    cap: { rule: null, value: null, hint: "The most that may be paid in, if any." },
    keyDate: { rule: null, value: null, hint: "The day its rules change, if any." },
  },
};

/** A savings account under an envelope of the user's own, named, with a cap of its own. */
export const SavingsOwn: Story = {
  args: {
    source: "own",
    name: "LDDS",
    cap: { rule: null, value: 1_200_000, hint: "The most that may be paid in, if any." },
    keyDate: { rule: null, value: null, hint: "The day its rules change, if any." },
  },
};

/** On a French page (`<html lang="fr">`): the section's words in French. */
export const French: Story = {
  args: {
    cap: {
      rule: 15_000_000,
      value: 12_000_000,
      hint: "Le plus qui puisse être versé, selon la loi : 150 000 €.",
    },
  },
  render: (args) => (
    <InFrench>
      <Fields {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  args: { cap: { rule: 15_000_000, value: 12_000_000, hint: PEA.cap?.hint ?? "" } },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
