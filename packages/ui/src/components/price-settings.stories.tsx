import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { PriceSettings } from "./price-settings";

const SOURCES = [{ value: "yahoo", label: "Yahoo Finance" }];

/** The switch as the settings page saves it: the new value at once, pending for a second. */
function Saved() {
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState<boolean>();

  return (
    <PriceSettings
      enabled={saving ?? enabled}
      pending={saving !== undefined}
      source="yahoo"
      sources={SOURCES}
      succeededAt="24 Oct. 2026, 06:00"
      staleAfterDays={5}
      canManage
      onEnabledChange={(next) => {
        if (saving !== undefined) {
          return;
        }

        setSaving(next);
        setTimeout(() => {
          setEnabled(next);
          setSaving(undefined);
        }, 1000);
      }}
    />
  );
}

/**
 * The installation's price settings (#251), the "Prices" section of the settings: the switch
 * "Fetch prices daily", the source (Yahoo Finance alone) and a line saying only ISINs are sent,
 * then when the job last worked and last failed. The administrator changes them; anyone else reads
 * them. The screenshots' clock is the 24th of October 2026.
 *
 * Motion: the switch's thumb and colour move in 150 ms, and it shows the value being saved
 * (`Switch`); the select's list fades in (`Select`). Cut under reduced motion.
 */
const meta = {
  title: "Settings/PriceSettings",
  component: PriceSettings,
  args: {
    enabled: true,
    source: "yahoo",
    sources: SOURCES,
    succeededAt: "24 Oct. 2026, 06:00",
    staleAfterDays: 5,
    canManage: true,
  },
} satisfies Meta<typeof PriceSettings>;

export default meta;

type Story = StoryObj<typeof meta>;

/** On, the last fetch worked. */
export const Default: Story = {};

/** On, the last fetch failed: a note says what it means. */
export const Failed: Story = {
  args: {
    succeededAt: "22 Oct. 2026, 06:00",
    failedAt: "24 Oct. 2026, 06:00",
    failing: true,
  },
};

/** Off: positions keep their latest price, and a price can still be entered by hand. */
export const Off: Story = { args: { enabled: false, succeededAt: "23 Oct. 2026, 06:00" } };

/** Anyone but the administrator reads them: the controls are disabled, a line says why. */
export const ReadOnly: Story = { args: { canManage: false } };

/** Never run yet: both times say so. */
export const Never: Story = { args: { succeededAt: undefined } };

/** The switch saved for a second, as the page saves it. */
export const Saving: Story = { render: () => <Saved /> };

export const French: Story = {
  render: (args) => (
    <InFrench>
      <PriceSettings {...args} succeededAt="24 oct. 2026, 06:00" />
    </InFrench>
  ),
};

export const Phone: Story = {
  args: Failed.args,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
