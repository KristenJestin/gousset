import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import type { RuleConditions as Conditions } from "../lib/rule-fields";
import {
  LOAN_CONDITIONS,
  MAX_CONDITIONS,
  MAX_LABEL_TEXT,
  RULE_ACCOUNTS,
  RULE_CATEGORIES,
  RULE_MERCHANTS,
  RULE_SUBJECTS,
  labelContains,
  merchantIs,
} from "../stories/made-up-rules";
import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { RuleEditor } from "./rule-editor";
import type {
  RuleApplyView,
  RuleConditionError,
  RuleDraft,
  RuleEditorCategory,
  RuleEditorSubject,
  RuleEditorTransfer,
  RuleReachView,
} from "./rule-editor";

type EditingProps = {
  rule: { place: number; createdFrom: "correction" | "user"; createdAt: string } | null;
  conditions: Conditions | null;
  merchantId: string | null;
  category: RuleEditorCategory | null;
  subject?: RuleEditorSubject | null;
  transfer?: RuleEditorTransfer | null;
  enabled: boolean;
  reach: RuleReachView;
  apply?: RuleApplyView;
  error?: string;
  conditionError?: RuleConditionError;
};

/** The editor as a page holds it, open at first; "Apply to the past" ends with 12 lines changed. */
function Editing(props: EditingProps) {
  const [open, setOpen] = useState(true);
  const [opened, setOpened] = useState(0);
  const [saved, setSaved] = useState<RuleDraft>();
  const [apply, setApply] = useState<RuleApplyView>(props.apply ?? { state: "idle" });

  return (
    <div className="flex flex-col items-start gap-3">
      <Button
        variant="secondary"
        onClick={() => {
          setOpened(opened + 1);
          setOpen(true);
        }}
      >
        Open the rule
      </Button>
      <p data-testid="saved" className="text-sm text-muted-foreground">
        {saved === undefined ? "Not saved" : `Saved: ${JSON.stringify(saved)}`}
      </p>
      <RuleEditor
        key={opened}
        open={open}
        onOpenChange={setOpen}
        rule={props.rule}
        conditions={props.conditions}
        merchantId={props.merchantId}
        category={props.category}
        subject={props.subject ?? null}
        transfer={props.transfer ?? null}
        transferAccounts={TRANSFER_ACCOUNTS}
        enabled={props.enabled}
        maxConditions={MAX_CONDITIONS}
        maxLabelText={MAX_LABEL_TEXT}
        accounts={RULE_ACCOUNTS}
        currency="EUR"
        merchants={RULE_MERCHANTS}
        subjects={RULE_SUBJECTS}
        categories={RULE_CATEGORIES}
        reach={props.reach}
        error={props.error}
        conditionError={props.conditionError}
        onSave={async (draft) => {
          setSaved(draft);
        }}
        onDelete={props.rule === null ? undefined : async () => setOpen(false)}
        apply={apply}
        onApply={async () => {
          setApply({ state: "running" });
          await new Promise((resolve) => {
            setTimeout(resolve, 800);
          });
          setApply({ state: "done", changed: 12 });
        }}
      />
    </div>
  );
}

/** The made-up accounts kept by their balance a rule's lines may be transfers with. */
const TRANSFER_ACCOUNTS = [
  { id: "pea", name: "PEA" },
  { id: "life-insurance", name: "Life insurance" },
];

const GROCERIES: RuleEditorCategory = {
  id: "groceries",
  name: "Food › Groceries",
  kind: "expense",
  archived: false,
};

/**
 * A rule in a side sheet (docs/wireframes, screen 9, blocks 3 and 4): "If" its conditions (each a
 * field, an operator and a value typed with the control its field takes, "+ Condition" up to ten),
 * "Then" the merchant and the category it sets (the kind follows the category), the subject it
 * attaches (#37: every rule that applies attaches its own, whichever sets the category), whether it
 * is on, and its "Effect" on the lines already there before saving: how many it applies to, and how many
 * of those were classified otherwise by hand, changed only when "Reclassify them too" is ticked. A
 * saved rule is applied to the past from here; a new one asks whether to apply it once made.
 *
 * Motion: the sheet slides in from the right in about 300 ms (from the bottom on a phone); a
 * condition added fades and slides in 150 ms; the lines changed fade in 200 ms. Cut under reduced
 * motion.
 *
 * Don't: save on each change (the effect is read before saving), or apply a draft to the past: a
 * rule is applied as it is saved.
 */
const meta = {
  title: "Rules/RuleEditor",
  component: Editing,
  args: {
    rule: { place: 1, createdFrom: "correction", createdAt: "2026-03-04T09:12:00.000Z" },
    conditions: labelContains("GREENMARKET"),
    merchantId: "greenmarket",
    category: GROCERIES,
    enabled: true,
    reach: { state: "known", lines: 128, toChange: 9, byHand: 3 },
  },
} satisfies Meta<typeof Editing>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A rule born from a correction, 3 of whose lines were classified otherwise by hand. */
export const Default: Story = {};

/** A new rule: one condition on the label to fill in, nothing known of its effect yet. */
export const New: Story = {
  args: {
    rule: null,
    conditions: null,
    merchantId: null,
    category: null,
    reach: { state: "incomplete" },
  },
};

/** A new rule whose effect is being read: the box keeps the room of the message it replaces. */
export const NewReadingEffect: Story = {
  args: {
    rule: null,
    conditions: labelContains("CORNER BISTRO"),
    merchantId: null,
    category: null,
    reach: { state: "loading" },
  },
};

/** A new rule whose effect is known: it offers to apply it once made. */
export const NewWithEffect: Story = {
  args: {
    rule: null,
    conditions: labelContains("CORNER BISTRO"),
    merchantId: null,
    category: { id: "restaurants", name: "Food › Restaurants", kind: "expense", archived: false },
    reach: { state: "known", lines: 14, toChange: 14, byHand: 0 },
  },
};

/** Conditions on the amount and the day: two values for "between". */
export const AmountAndDay: Story = {
  args: {
    rule: { place: 4, createdFrom: "user", createdAt: "2026-10-02T18:40:00.000Z" },
    conditions: LOAN_CONDITIONS,
    merchantId: "harbor-savings",
    category: { id: "housing", name: "Housing", kind: "expense", archived: false },
    reach: { state: "known", lines: 36, toChange: 0, byHand: 0 },
  },
};

/** A rule made from a subject's merchant: "merchant is Fuelstop", attaching Van, no category. */
export const Subject: Story = {
  args: {
    rule: { place: 2, createdFrom: "user", createdAt: "2026-11-20T10:00:00.000Z" },
    conditions: merchantIs("fuelstop"),
    merchantId: null,
    category: null,
    subject: { id: "van", name: "Van", archived: false },
    reach: { state: "known", lines: 27, toChange: 4, byHand: 0 },
  },
};

/** Its subject archived since: shown and named, never offered for another rule. */
export const ArchivedSubject: Story = {
  args: {
    rule: { place: 2, createdFrom: "user", createdAt: "2026-11-20T10:00:00.000Z" },
    conditions: merchantIs("greenmarket"),
    merchantId: null,
    category: null,
    subject: { id: "alps-2027", name: "Alps 2027", archived: true },
    reach: { state: "known", lines: 9, toChange: 0, byHand: 0 },
  },
};

/**
 * A transfer's rule (#214): its lines are transfers with the PEA, kept by its balance, in place of
 * a merchant, a category and a subject, which are not shown.
 */
export const Transfer: Story = {
  args: {
    rule: { place: 3, createdFrom: "user", createdAt: "2026-12-01T09:00:00.000Z" },
    conditions: labelContains("INSTANT TRANSFER TO NORTHBROKER"),
    merchantId: null,
    category: null,
    transfer: { account: { id: "pea", name: "PEA" }, stopped: null },
    reach: { state: "known", lines: 3, toChange: 3, byHand: 0 },
  },
};

/** Its account kept by its lines since: kept and named, making no transfer until it is again. */
export const TransferKeptByLines: Story = {
  args: {
    ...Transfer.args,
    transfer: { account: { id: "old-pea", name: "Old PEA" }, stopped: "kept_by_lines" },
  },
};

/** Its account deleted: still a transfer's rule, off, with none until another is chosen. */
export const TransferAccountDeleted: Story = {
  args: {
    ...Transfer.args,
    enabled: false,
    transfer: { account: null, stopped: "deleted" },
  },
};

/** The effect being read again after a change. */
export const ReadingEffect: Story = { args: { reach: { state: "loading" } } };

/** Applied to the past: the lines it changed. */
export const Applied: Story = { args: { apply: { state: "done", changed: 12 } } };

/** A rule turned off. */
export const TurnedOff: Story = { args: { enabled: false } };

/** Its category archived since: shown and named, never offered for another rule. */
export const ArchivedCategory: Story = {
  // A category of its own: an archived one is never among those offered, as the page gives them.
  args: {
    category: {
      id: "old-groceries",
      name: "Food › Old groceries",
      kind: "expense",
      archived: true,
    },
  },
};

/** The server refused one condition. */
export const Refused: Story = {
  args: {
    conditions: LOAN_CONDITIONS,
    conditionError: {
      index: 1,
      message:
        "Condition 2 cannot be read: check its value, and that a range goes from the lowest to the highest.",
    },
  },
};

/** A label as long as banks write it. */
export const LongLabels: Story = {
  args: {
    conditions: labelContains(
      "PRLV SEPA HARBOR SAVINGS MORTGAGE CONTRACT 00012345678 MONTHLY INSTALMENT OCTOBER",
    ),
    merchantId: "harbor-savings",
    category: {
      id: "rent",
      name: "Housing › Mortgage and home insurance repayments",
      kind: "expense",
      archived: false,
    },
  },
};

export const French: Story = {
  render: (args) => (
    <InFrench>
      <Editing {...args} />
    </InFrench>
  ),
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
