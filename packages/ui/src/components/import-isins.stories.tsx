import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

import { InFrench } from "../stories/in-french";
import { Button } from "./button";
import { ImportIsins } from "./import-isins";

/** The block a page puts it in, under a file's row. */
function InBlock({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-5xl rounded-lg border bg-card p-4 md:p-6">{children}</div>;
}

/** Invented funds, as a broker's export names them. */
const WORLD = "EXAMPLE WORLD INDEX UCITS ETF - Acc EUR ACC";
const BONDS = "EXAMPLE EURO GOVERNMENT BOND UCITS ETF - Dist";

const item = (name: string, index: number) => ({
  name,
  label: `ISIN of ${name}`,
  field: `isin-${String(index)}`,
});

/**
 * What an import waits for when a broker's file names its securities without their ISIN (#453):
 * the question, one line per security (its name as the file writes it, a field for its ISIN), and
 * the button that imports. On a wide screen a name and its field share a line; on a phone they
 * stack, the button first and full width. Each field's label ("ISIN of <name>") names it for screen
 * readers; the name is its visible label. No field is required: some may be given now. A field
 * refused says why under it; a refusal of the whole answer shows under the lines and is announced.
 *
 * Motion: none of its own; it unfolds with its row's content (250 ms), and a refusal fades in in
 * 200 ms. Cut under reduced motion.
 *
 * Don't: guess an ISIN for the user, or put another question in it (the account, the columns):
 * those are asked first, each on its own.
 */
const meta = {
  title: "Import/Import ISINs",
  component: ImportIsins,
  args: {
    message:
      "This file names its securities without their ISIN. Give each one's ISIN once: the next files naming it are read alone.",
    items: [item(WORLD, 0)],
    placeholder: "FR0000000000",
    actions: <Button size="sm">Import with these ISINs</Button>,
  },
  render: (args) => (
    <InBlock>
      <ImportIsins {...args} />
    </InBlock>
  ),
} satisfies Meta<typeof ImportIsins>;

export default meta;

type Story = StoryObj<typeof meta>;

/** One security to name, as the PEA's export of a single fund asks. */
export const Default: Story = {};

/** Several securities, each asked once, in the file's order. */
export const Several: Story = {
  args: { items: [item(WORLD, 0), item(BONDS, 1)] },
};

/** An ISIN refused: why, under its own field. */
export const Refused: Story = {
  args: {
    items: [
      {
        ...item(WORLD, 0),
        error:
          "This is not an ISIN: two letters, nine letters or digits, then a check digit. Check it, then try again.",
      },
      item(BONDS, 1),
    ],
  },
};

/** The whole answer refused: why, under the lines. */
export const Unanswered: Story = {
  args: { error: "Give at least one ISIN." },
};

/** On a phone: each name above its field, the button first and full width. */
export const Phone: Story = {
  args: { items: [item(WORLD, 0), item(BONDS, 1)] },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** In French. */
export const French: Story = {
  args: {
    message:
      "Ce fichier nomme ses titres sans leur ISIN. Donnez l'ISIN de chacun une fois : les fichiers suivants qui le nomment seront lus seuls.",
    items: [{ name: WORLD, label: `ISIN de ${WORLD}`, field: "isin-0" }],
    actions: <Button size="sm">Importer avec ces ISIN</Button>,
  },
  render: (args) => (
    <InFrench>
      <InBlock>
        <ImportIsins {...args} />
      </InBlock>
    </InFrench>
  ),
};
