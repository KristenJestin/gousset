import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

// #253's grey mockups, to choose a layout before the real components are written: an account's
// tax envelope on its page (A: two bars; B: figures without bars) and its fields in the account's
// form (A: a section always shown; B: folded behind a switch). Nothing here is a component of
// packages/ui. The figures are made up, as on the screenshots' day, 24 Oct. 2026.

/** How much of a bar is filled: the cap used, or the time gone until the key date. */
type Share = "none" | "sixth" | "half" | "two-thirds" | "most" | "full";

/** An envelope as its block shows it, every text written out. */
type Envelope = {
  name: string;
  /** What counts against the cap: what was paid in, or the balance. */
  counts: string;
  counted: string;
  /** The cap, under the counted figure (B). */
  capLine: string;
  /** The counted figure against the cap (A). */
  used: string;
  capShare: Share;
  left: string;
  /** The room left, in a line under the bar (A). */
  room: string;
  milestone: string;
  keyDay: string;
  until: string;
  ageShare: Share;
  implies: string;
};

const PEA: Envelope = {
  name: "PEA",
  counts: "Paid in",
  counted: "€142,000",
  capLine: "of €150,000",
  used: "€142,000 of €150,000",
  capShare: "most",
  left: "€8,000",
  room: "€8,000 left",
  milestone: "5 years",
  keyDay: "3 Feb. 2031",
  until: "In 4 years 3 months · opened on 3 Feb. 2026",
  ageShare: "sixth",
  implies: "Before 5 years, a withdrawal closes the plan.",
};

const LIFE_INSURANCE: Envelope = {
  name: "Life insurance",
  counts: "Paid in",
  counted: "€38,400",
  capLine: "no cap",
  used: "€38,400",
  capShare: "none",
  left: "No cap",
  room: "No cap on what is paid in",
  milestone: "8 years",
  keyDay: "12 Mar. 2029",
  until: "In 2 years 4 months · opened on 12 Mar. 2021",
  ageShare: "two-thirds",
  implies: "After 8 years, the gains of a withdrawal are taxed more lightly.",
};

const LIVRET_A: Envelope = {
  name: "Livret A",
  counts: "Balance",
  counted: "€23,180",
  capLine: "of €22,950",
  used: "€23,180 of €22,950",
  capShare: "full",
  left: "€0",
  room: "€0 left · €230 over the cap, from the interest of 31 Dec.",
  milestone: "Key date",
  keyDay: "None",
  until: "Opened on 5 Jan. 2019",
  ageShare: "none",
  implies: "Interest may take the balance past the cap; no deposit until it is back under.",
};

/** An envelope of the user's own, on a savings account. */
const OWN: Envelope = {
  name: "LDDS",
  counts: "Balance",
  counted: "€6,500",
  capLine: "of €12,000",
  used: "€6,500 of €12,000",
  capShare: "half",
  left: "€5,500",
  room: "€5,500 left",
  milestone: "Key date",
  keyDay: "None",
  until: "Opened on 2 Sept. 2024",
  ageShare: "none",
  implies: "An envelope of your own: its rules are the ones you wrote.",
};

const ENVELOPES: ReadonlyArray<Envelope> = [PEA, LIFE_INSURANCE, LIVRET_A];

/** What the account's form shows of an envelope, every value written out. */
type FormCase = {
  kind: string;
  opened: string;
  /** What the envelope's fields say above them. */
  about: string;
  /** An envelope of the user's own: its name, empty while unnamed; null under the law's. */
  envelopeName: string | null;
  cap: string;
  capHint: string;
  keyDate: string;
  keyDateHint: string;
};

const PEA_SHEET: FormCase = {
  kind: "PEA",
  opened: "3 Feb. 2026",
  about: "Filled in from the law; change them if the plan differs.",
  envelopeName: null,
  cap: "€150,000",
  capHint: "The most that may be paid in, by law.",
  keyDate: "3 Feb. 2031",
  keyDateHint: "Opened on, plus 5 years: a withdrawal no longer closes the plan.",
};

const LIFE_INSURANCE_SHEET: FormCase = {
  kind: "Life insurance",
  opened: "12 Mar. 2021",
  about: "Filled in from the law; change them if the contract differs.",
  envelopeName: null,
  cap: "",
  capHint: "The law sets none.",
  keyDate: "12 Mar. 2029",
  keyDateHint: "Opened on, plus 8 years.",
};

const LIVRET_A_SHEET: FormCase = {
  kind: "Livret A",
  opened: "5 Jan. 2019",
  about: "Filled in from the law; change them when it changes.",
  envelopeName: null,
  cap: "€22,950",
  capHint: "The most the balance may hold; interest may pass it.",
  keyDate: "",
  keyDateHint: "A Livret A has none.",
};

const SECURITIES_SHEET: FormCase = {
  kind: "Securities account",
  opened: "9 June 2025",
  about: "An envelope of your own, if the account is under one.",
  envelopeName: "",
  cap: "",
  capHint: "The most that may be paid in, if any.",
  keyDate: "",
  keyDateHint: "The day its rules change, if any.",
};

const SAVINGS_SHEET: FormCase = {
  kind: "Savings account",
  opened: "2 Sept. 2024",
  about: "An envelope of your own, if the account is under one.",
  envelopeName: "LDDS",
  cap: "€12,000",
  capHint: "The most that may be paid in, if any.",
  keyDate: "",
  keyDateHint: "The day its rules change, if any.",
};

/** A mockup under a line saying which one it is. */
function Mockup({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs font-medium uppercase">{caption}</p>
      {children}
    </div>
  );
}

function BarFill({ share }: { share: Share }) {
  switch (share) {
    case "none":
      return null;
    case "sixth":
      return <div className="bg-muted-foreground h-full w-1/6 rounded-full" />;
    case "half":
      return <div className="bg-muted-foreground h-full w-1/2 rounded-full" />;
    case "two-thirds":
      return <div className="bg-muted-foreground h-full w-2/3 rounded-full" />;
    case "most":
      return <div className="bg-muted-foreground h-full w-11/12 rounded-full" />;
    case "full":
      return <div className="bg-muted-foreground h-full w-full rounded-full" />;
  }
}

/** A row of block A: its label and figure, a bar when there is something to fill, a line. */
function Gauge({
  label,
  figure,
  share,
  line,
}: {
  label: string;
  figure: string;
  share: Share;
  line: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{figure}</span>
      </div>
      {share === "none" ? null : (
        <div className="bg-muted h-2 w-full overflow-hidden rounded-full">
          <BarFill share={share} />
        </div>
      )}
      <p className="text-muted-foreground text-xs">{line}</p>
    </div>
  );
}

/** A: the wireframe's "Envelope rules" box, two bars: the cap used, the time to the key date. */
function BlockA({ envelope }: { envelope: Envelope }) {
  return (
    <section className="bg-card flex flex-col gap-4 rounded-lg border p-4">
      <header className="flex items-center gap-2">
        <h2 className="font-semibold">{envelope.name}</h2>
        <span className="bg-muted text-muted-foreground rounded-full px-2 text-xs">
          Tax envelope
        </span>
      </header>
      <Gauge
        label={envelope.counts}
        figure={envelope.used}
        share={envelope.capShare}
        line={envelope.room}
      />
      <Gauge
        label={envelope.milestone}
        figure={envelope.keyDay}
        share={envelope.ageShare}
        line={envelope.until}
      />
      <p className="border-t pt-3 text-sm">{envelope.implies}</p>
    </section>
  );
}

function Figure({ label, value, line }: { label: string; value: string; line?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
      {line === undefined ? null : <span className="text-muted-foreground text-xs">{line}</span>}
    </div>
  );
}

/** B: the same figures side by side, without bars, across the page. */
function BlockB({ envelope }: { envelope: Envelope }) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Figure label="Tax envelope" value={envelope.name} />
        <Figure label={envelope.counts} value={envelope.counted} line={envelope.capLine} />
        <Figure label="Left" value={envelope.left} />
        <Figure label={envelope.milestone} value={envelope.keyDay} line={envelope.until} />
      </div>
      <p className="text-muted-foreground border-t pt-3 text-sm">{envelope.implies}</p>
    </section>
  );
}

function BlockACases() {
  return (
    <Mockup caption="Mockup A · two bars, in the side column of the account's page">
      <div className="grid items-start gap-4 md:grid-cols-3">
        {ENVELOPES.map((envelope) => (
          <BlockA key={envelope.name} envelope={envelope} />
        ))}
      </div>
    </Mockup>
  );
}

function BlockBCases() {
  return (
    <Mockup caption="Mockup B · figures without bars, across the account's page">
      <div className="flex flex-col gap-4">
        {ENVELOPES.map((envelope) => (
          <BlockB key={envelope.name} envelope={envelope} />
        ))}
      </div>
    </Mockup>
  );
}

function BlockAAlone({ envelope }: { envelope: Envelope }) {
  return (
    <Mockup caption={`Mockup A · ${envelope.name}`}>
      <div className="max-w-sm">
        <BlockA envelope={envelope} />
      </div>
    </Mockup>
  );
}

function BlockBAlone({ envelope }: { envelope: Envelope }) {
  return (
    <Mockup caption={`Mockup B · ${envelope.name}`}>
      <BlockB envelope={envelope} />
    </Mockup>
  );
}

/** A field of the form: its label, its value (or "Optional" while empty), a hint under it. */
function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex h-9 items-center rounded-md border px-3 text-sm">
        {value === "" ? <span className="text-muted-foreground">Optional</span> : value}
      </span>
      {hint === undefined ? null : <span className="text-muted-foreground text-xs">{hint}</span>}
    </div>
  );
}

function EnvelopeFields({ form }: { form: FormCase }) {
  return (
    <>
      <p className="text-muted-foreground text-xs">{form.about}</p>
      {form.envelopeName === null ? null : (
        <Field label="Envelope's name" value={form.envelopeName} />
      )}
      <Field label="Cap" value={form.cap} hint={form.capHint} />
      <Field label="Key date" value={form.keyDate} hint={form.keyDateHint} />
    </>
  );
}

/** The account's side sheet, cut down to what the envelope needs; the other fields as a line. */
function SheetMockup({ form, children }: { form: FormCase; children: ReactNode }) {
  return (
    <section className="bg-card flex flex-col gap-3 rounded-lg border p-4">
      <h2 className="font-semibold">New account</h2>
      <Field label="Kind" value={`${form.kind} ▾`} />
      <Field label="Opened on" value={form.opened} />
      {children}
      <p className="bg-muted text-muted-foreground rounded-md px-3 py-2 text-xs">
        Name, institution, currency…
      </p>
      <div className="flex justify-end gap-2">
        <span className="rounded-md border px-3 py-1.5 text-sm">Cancel</span>
        <span className="bg-muted-foreground text-background rounded-md px-3 py-1.5 text-sm">
          Create the account
        </span>
      </div>
    </section>
  );
}

/** A: a section of its own, shown whenever the kind can be under an envelope. */
function SheetA({ form }: { form: FormCase }) {
  return (
    <SheetMockup form={form}>
      <div className="flex flex-col gap-3 rounded-md border p-3">
        <h3 className="text-sm font-semibold">Tax envelope</h3>
        <EnvelopeFields form={form} />
      </div>
    </SheetMockup>
  );
}

function SwitchOn() {
  return (
    <span className="bg-muted-foreground flex h-5 w-9 justify-end rounded-full p-0.5">
      <span className="bg-background size-4 rounded-full" />
    </span>
  );
}

function SwitchOff() {
  return (
    <span className="bg-muted flex h-5 w-9 rounded-full p-0.5">
      <span className="bg-muted-foreground size-4 rounded-full" />
    </span>
  );
}

/** B: folded behind a switch, on by itself for a kind that is an envelope (a PEA, a Livret A). */
function SheetB({ form, on }: { form: FormCase; on: boolean }) {
  return (
    <SheetMockup form={form}>
      <div className="flex flex-col gap-3 rounded-md border p-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Under a tax envelope</span>
          {on ? <SwitchOn /> : <SwitchOff />}
        </div>
        {on ? <EnvelopeFields form={form} /> : null}
      </div>
    </SheetMockup>
  );
}

function SheetACases() {
  return (
    <Mockup caption="Mockup A · the envelope's section, shown whenever the kind allows one">
      <div className="grid items-start gap-4 md:grid-cols-2 lg:grid-cols-4">
        <SheetA form={PEA_SHEET} />
        <SheetA form={LIFE_INSURANCE_SHEET} />
        <SheetA form={LIVRET_A_SHEET} />
        <SheetA form={SECURITIES_SHEET} />
      </div>
    </Mockup>
  );
}

function SheetBCases() {
  return (
    <Mockup caption="Mockup B · the envelope's fields folded behind a switch">
      <div className="grid items-start gap-4 md:grid-cols-3">
        <SheetB form={SECURITIES_SHEET} on={false} />
        <SheetB form={SAVINGS_SHEET} on />
        <SheetB form={PEA_SHEET} on />
      </div>
    </Mockup>
  );
}

function SheetAAlone({ form }: { form: FormCase }) {
  return (
    <Mockup caption={`Mockup A · ${form.kind}`}>
      <div className="max-w-sm">
        <SheetA form={form} />
      </div>
    </Mockup>
  );
}

function SheetBAlone({ form, on }: { form: FormCase; on: boolean }) {
  return (
    <Mockup caption={`Mockup B · ${form.kind}`}>
      <div className="max-w-sm">
        <SheetB form={form} on={on} />
      </div>
    </Mockup>
  );
}

/**
 * Grey mockups for #253, not components: an account's tax envelope, for the maintainer to choose
 * a layout before the interface is written. Each in two variants, on a desktop and on a phone.
 *
 * - The envelope's block, on the account's page (and later the investments page): its name, its
 *   cap, what counts against it and the room left, its key date and the time until it, what it
 *   implies. A: two bars, as the wireframe's "Envelope rules" box (docs/wireframes, screen 4); B:
 *   the same figures side by side, without bars. The cases: a PEA near its cap, life insurance
 *   (no cap, 8 years), a Livret A whose interest took it over its cap, an envelope of one's own.
 * - The envelope's fields in the account's sheet: for a PEA, life insurance or a Livret A,
 *   the cap and the key date filled in from the law, and changeable; for a savings or securities
 *   account, an envelope of one's own (its name, cap and key date). A: a "Tax envelope" section,
 *   shown whenever the kind allows one; B: folded behind an "Under a tax envelope" switch.
 *
 * Motion: none, a mockup.
 */
const meta = {
  title: "Mockups/Envelopes",
  component: BlockACases,
} satisfies Meta<typeof BlockACases>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A, the block with two bars: a PEA near its cap, life insurance, a Livret A over its cap. */
export const PanelA: Story = {};

export const PanelAPea: Story = { render: () => <BlockAAlone envelope={PEA} /> };

export const PanelALifeInsurance: Story = {
  render: () => <BlockAAlone envelope={LIFE_INSURANCE} />,
};

export const PanelALivretA: Story = { render: () => <BlockAAlone envelope={LIVRET_A} /> };

/** An envelope of one's own, on a savings account. */
export const PanelAOwn: Story = { render: () => <BlockAAlone envelope={OWN} /> };

export const PanelAPhone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** B, the block with figures and no bar, across the page: the same three cases. */
export const PanelB: Story = { render: () => <BlockBCases /> };

export const PanelBPea: Story = { render: () => <BlockBAlone envelope={PEA} /> };

export const PanelBLifeInsurance: Story = {
  render: () => <BlockBAlone envelope={LIFE_INSURANCE} />,
};

export const PanelBLivretA: Story = { render: () => <BlockBAlone envelope={LIVRET_A} /> };

export const PanelBOwn: Story = { render: () => <BlockBAlone envelope={OWN} /> };

/** On a phone, two figures a row. */
export const PanelBPhone: Story = {
  render: () => <BlockBCases />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * A, the form's "Tax envelope" section: a PEA, life insurance and a Livret A filled in from the
 * law, and a securities account's own envelope, left empty.
 */
export const FormA: Story = { render: () => <SheetACases /> };

export const FormAPea: Story = { render: () => <SheetAAlone form={PEA_SHEET} /> };

export const FormALifeInsurance: Story = {
  render: () => <SheetAAlone form={LIFE_INSURANCE_SHEET} />,
};

export const FormALivretA: Story = { render: () => <SheetAAlone form={LIVRET_A_SHEET} /> };

export const FormASecurities: Story = { render: () => <SheetAAlone form={SECURITIES_SHEET} /> };

/** A savings account under an envelope of one's own, named. */
export const FormASavings: Story = { render: () => <SheetAAlone form={SAVINGS_SHEET} /> };

export const FormAPhone: Story = {
  render: () => <SheetACases />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/**
 * B, the fields behind an "Under a tax envelope" switch: off on a securities account, on for a
 * savings account's own envelope, and on by itself for a PEA, filled in from the law.
 */
export const FormB: Story = { render: () => <SheetBCases /> };

export const FormBSecuritiesOff: Story = {
  render: () => <SheetBAlone form={SECURITIES_SHEET} on={false} />,
};

export const FormBSavingsOn: Story = { render: () => <SheetBAlone form={SAVINGS_SHEET} on /> };

export const FormBPea: Story = { render: () => <SheetBAlone form={PEA_SHEET} on /> };

export const FormBPhone: Story = {
  render: () => <SheetBCases />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
