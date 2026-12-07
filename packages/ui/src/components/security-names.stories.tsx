import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";

import { InFrench } from "../stories/in-french";
import { SecurityNameForm, SecurityNames } from "./security-names";
import type { SecurityNamesItem } from "./security-names";

/** The block the settings page puts it in. */
function InBlock({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-3xl rounded-lg border bg-card p-4 md:p-6">{children}</div>;
}

/** Invented funds, as a broker's export names them, with ISINs no country has. */
const ITEMS = [
  { name: "EXAMPLE EURO GOVERNMENT BOND UCITS ETF - DIST", isin: "XX0000000028" },
  { name: "EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC", isin: "XX0000000002" },
];

/** The list as the settings page uses it: "Change" opens the dialog, "Forget" takes the row away. */
function Settings(props: ComponentProps<typeof SecurityNames>) {
  const [items, setItems] = useState(props.items);
  const [changing, setChanging] = useState<SecurityNamesItem>();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);

  return (
    <InBlock>
      <SecurityNames
        items={items}
        onChange={(item) => {
          props.onChange(item);
          setChanging(item);
          setOpened((count) => count + 1);
          setOpen(true);
        }}
        onForget={(item) => {
          props.onForget(item);
          setItems((current) => current.filter((each) => each.name !== item.name));
        }}
      />
      {changing === undefined ? null : (
        <SecurityNameForm
          key={opened}
          open={open}
          onOpenChange={setOpen}
          description={`${changing.name}. The next files naming it are filed under the new ISIN.`}
          isin={changing.isin}
          onSubmit={(isin) => {
            setItems((current) =>
              current.map((each) => (each.name === changing.name ? { ...each, isin } : each)),
            );
            setOpen(false);
          }}
        />
      )}
    </InBlock>
  );
}

/**
 * The ISINs the user gave for the securities a broker's file names without one (#472), in Settings,
 * Investments: one row per name with its ISIN, "Change" (a dialog holding the ISIN,
 * `SecurityNameForm`, which stays with "Done" when the change leaves something to say) and "Forget"
 * (the page asks before). Each button is named with its security
 * for screen readers. A long name wraps whole; on a phone the buttons go under it.
 *
 * Motion: none of its own: a row changes and leaves at once; the dialog fades and grows in 200 ms,
 * rising from the bottom on a phone (`Dialog`). Cut under reduced motion.
 *
 * Don't: use it to give an ISIN an import asks for, which is `ImportIsins`', under its file.
 */
const meta = {
  title: "Settings/SecurityNames",
  component: SecurityNames,
  args: { items: ITEMS, onChange: () => {}, onForget: () => {} },
  render: (args) => <Settings {...args} />,
} satisfies Meta<typeof SecurityNames>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Two names answered. */
export const Default: Story = {};

/** The dialog that changes an ISIN, an ISIN refused under its field. */
export const Refused: Story = {
  render: () => (
    <SecurityNameForm
      open
      onOpenChange={() => {}}
      description="EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC. The next files naming it are filed under the new ISIN."
      isin="XX0000000003"
      error="This is not an ISIN: check its twelve characters."
      onSubmit={() => {}}
    />
  ),
};

/** After a change that leaves operations a file repeating them would add again. */
export const Saved: Story = {
  render: () => (
    <SecurityNameForm
      open
      onOpenChange={() => {}}
      description="EXAMPLE WORLD INDEX UCITS ETF - ACC EUR ACC. The next files naming it are filed under the new ISIN."
      isin="XX0000000002"
      saved="2 operations saved under XX0000000010 would be added again by a file repeating them; undo their import and import it again to move them."
      onSubmit={() => {}}
    />
  ),
};

/** On a phone: each row's buttons under its name. */
export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** In French. */
export const French: Story = {
  render: (args) => (
    <InFrench>
      <Settings {...args} />
    </InFrench>
  ),
};
