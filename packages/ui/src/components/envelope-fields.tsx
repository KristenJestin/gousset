import type { ReactNode } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { Button } from "./button";

export type EnvelopeFieldsProps = {
  /**
   * Where its values come from: `law`, an envelope Gousset ships (a PEA, life insurance, a Livret
   * A), filled in from today's law; `own`, an envelope of the user's own, which they name.
   */
  source: "law" | "own";
  /** Its fields, composed by the form: a name, a cap, a key date, each maybe in a `RuleValue`. */
  children: ReactNode;
};

/**
 * The tax envelope's section of an account's form (#253): its title and a line saying where its
 * values come from, then its fields. The form shows it whenever the account's kind can be under an
 * envelope. Motion: none of its own; it appears and goes with the kind, as the form's other fields.
 */
export function EnvelopeFields({ source, children }: EnvelopeFieldsProps) {
  const messages = useUiMessages().envelopes;

  return (
    <div
      role="group"
      aria-label={messages.title}
      data-slot="envelope-fields"
      className="flex flex-col gap-4 rounded-lg border p-3"
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-foreground">{messages.title}</p>
        <p className="text-xs text-muted-foreground">
          {source === "law" ? messages.aboutLaw : messages.aboutOwn}
        </p>
      </div>
      {children}
    </div>
  );
}

export type RuleValueProps = {
  /** The field's label ("Cap"), which names its button: "Back to the rule (Cap)". */
  field: string;
  /** The value differs from the envelope's rule: "Back to the rule" shows under it. */
  changed: boolean;
  /** Puts the rule's value back in the field. */
  onBackToRule: () => void;
  /** The field. */
  children: ReactNode;
};

/**
 * A value of the envelope's in the form, its field filled in from the rule: once it differs, a
 * "Back to the rule" button under it puts the rule's value back. Motion: none; the button appears
 * and goes at once.
 */
export function RuleValue({ field, changed, onBackToRule, children }: RuleValueProps) {
  const messages = useUiMessages().envelopes;

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="w-full">{children}</div>
      {changed ? (
        <Button
          variant="ghost"
          size="sm"
          icon="undo"
          aria-label={messages.backToRuleFor(field)}
          onClick={() => onBackToRule()}
        >
          {messages.backToRule}
        </Button>
      ) : null}
    </div>
  );
}
