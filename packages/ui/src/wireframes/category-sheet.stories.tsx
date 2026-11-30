import { CATEGORY_COLORS, CATEGORY_ICONS } from "@gousset/core/category-looks";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";

// Grey wireframes of one sheet to edit a category (#294): blocks and real words only, no colour
// and no final icon, for the maintainer to validate the flow before the look. Nothing here is a
// component of the app: once a layout is chosen, the sheet is built from packages/ui's own.

const MOTION =
  "Motion: the sheet slides in from the right edge in 300 ms (ease-out) and back out in 200 ms (ease-in), from the bottom edge on a phone; the backdrop fades in and out in 200 ms; the preview and the selection ring follow a pick in 150 ms. Cut under reduced motion: it is there, or not.";

/** A layout of the sheet: A holds the three fields the issue names, B every field edited today. */
type Scope = "a" | "b";

/** What the sheet shows: an edit, a new one, a child without colour, a refusal, a save. */
type Moment = "edit" | "new" | "inherited" | "refused" | "saving";

/** The category icons in rows of `size`. */
function iconRows(size: number) {
  return Array.from({ length: Math.ceil(CATEGORY_ICONS.length / size) }, (_, row) =>
    CATEGORY_ICONS.slice(row * size, row * size + size),
  );
}

/** The sheet's grid: rows of eight, the last one centred. */
const ICON_ROWS = iconRows(8);

/** On a phone: rows of seven smaller cells, which fit from a 320 px screen. */
const PHONE_ICON_ROWS = iconRows(7);

/** Today's grid: ten a row, the last one left at the start. */
const TODAY_ICON_ROWS = iconRows(10);

/** A closed control: a text field's or a select's box. */
const CONTROL = "flex h-9 items-center rounded-md border bg-background px-3 text-sm";

const CATEGORIES = [
  { name: "Housing", child: false },
  { name: "Rent", child: true },
  { name: "Energy", child: true },
  { name: "Groceries", child: false },
  { name: "Restaurants", child: true },
  { name: "Transport", child: false },
] as const;

const MENU = {
  today: ["Rename", "Colour and icon", "Move under…", "Merge with…", "Benchmark", "Archive"],
  a: ["Edit…", "Move under…", "Merge with…", "Benchmark", "Archive"],
  b: ["Edit…", "Merge with…", "Archive"],
} as const;

/** A story's board: its title, then the planned motion in one line, then its pictures. */
function Board({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex max-w-5xl flex-col gap-1">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          Grey wireframe (#294): blocks and real words, no colour nor final icon.
        </p>
        <p className="text-sm">{MOTION}</p>
      </header>
      {children}
    </div>
  );
}

/** A picture with its caption, and the notes that go with it. */
function Figure({
  caption,
  notes,
  children,
}: {
  caption: string;
  notes?: ReadonlyArray<string>;
  children: ReactNode;
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-3">
      <figcaption className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {caption}
      </figcaption>
      {children}
      {notes === undefined ? null : (
        <ol className="max-w-3xl list-decimal space-y-1 ps-5 text-sm text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ol>
      )}
    </figure>
  );
}

/** A grey bar where a text or a figure stands. */
function Bar({ size }: { size: "short" | "medium" | "long" }) {
  return (
    <span
      className={cn(
        "h-2.5 shrink-0 rounded-full bg-muted",
        size === "short" && "w-12",
        size === "medium" && "w-24",
        size === "long" && "w-40",
      )}
    />
  );
}

/** A category's mark: a grey tile; dashed while it has no icon yet. */
function Tile({ empty = false }: { empty?: boolean }) {
  return (
    <span
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-md border",
        empty ? "border-dashed" : "bg-muted",
      )}
    >
      <span className="size-3.5 rounded-sm border border-muted-foreground" />
    </span>
  );
}

function Button({ label, main = false }: { label: string; main?: boolean }) {
  return (
    <span
      className={cn(
        "flex h-9 items-center justify-center rounded-md px-4 text-sm font-medium",
        main ? "bg-foreground text-background" : "border",
      )}
    >
      {label}
    </span>
  );
}

/** A text field: its label, its value, and a refusal under it. */
function Field({
  label,
  value,
  error,
  focused = false,
}: {
  label: string;
  value: string;
  error?: string;
  focused?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span
        className={cn(
          CONTROL,
          error !== undefined && "border-2 border-foreground",
          focused && "outline-2 outline-offset-2 outline-foreground",
        )}
      >
        {value}
      </span>
      {error === undefined ? null : <span className="text-sm font-medium">{error}</span>}
    </div>
  );
}

/** A select, closed: its label and its value. */
function Choice({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span className={cn(CONTROL, "justify-between")}>
        {value}
        <span className="text-muted-foreground">▾</span>
      </span>
    </div>
  );
}

/** A choice of a few, side by side: the chosen one filled. */
function Segments({
  label,
  items,
  chosen,
}: {
  label: string;
  items: ReadonlyArray<string>;
  chosen: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex w-fit gap-1 rounded-md border p-1">
        {items.map((item) => (
          <span
            key={item}
            className={cn(
              "rounded px-3 py-1 text-sm",
              item === chosen && "bg-foreground text-background",
            )}
          >
            {item}
          </span>
        ))}
      </span>
    </div>
  );
}

/** The selection mark, the same on a colour and an icon: one ring, nothing else. */
const CHOSEN = "outline-2 outline-offset-2 outline-foreground";

/** The palette: "none" first (named by the page), then the twelve colours as grey dots. */
function Swatches({ none, chosen }: { none: string; chosen: number | null }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Colour</span>
      <span className="flex flex-wrap items-center gap-2 p-1">
        <span
          className={cn(
            "flex h-7 items-center rounded-full border border-dashed px-3 text-xs",
            chosen === null && CHOSEN,
          )}
        >
          {none}
        </span>
        {CATEGORY_COLORS.map((color, at) => (
          <span
            key={color}
            className={cn("size-7 rounded-full border bg-muted", chosen === at && CHOSEN)}
          />
        ))}
      </span>
    </div>
  );
}

/** The icons: rows of eight (seven on a phone), the last centred, the chosen ringed and named. */
function Icons({ chosen, phone }: { chosen: string | null; phone: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">Icon</span>
        <span className="text-muted-foreground">
          {chosen === null ? "None yet: shown as Other" : `Chosen: ${chosen}`}
        </span>
      </span>
      <span className="flex flex-col items-center gap-1.5 p-1">
        {(phone ? PHONE_ICON_ROWS : ICON_ROWS).map((row) => (
          <span key={row.join()} className={cn("flex", phone ? "gap-0.5" : "gap-1.5")}>
            {row.map((icon) => (
              <span
                key={icon}
                className={cn(
                  "grid place-items-center rounded-md border",
                  phone ? "size-8" : "size-9",
                  icon === chosen && CHOSEN,
                )}
              >
                <span className="size-4 rounded-sm bg-muted" />
              </span>
            ))}
          </span>
        ))}
      </span>
      <span className="text-xs text-muted-foreground">
        Arrows move, Enter or Space picks; the name of the icon under the pointer or the focus is
        written above the grid, no tooltip.
      </span>
    </div>
  );
}

/** The live preview: the category as the lists show it, its mark then its name. */
function Preview({ name, place, empty }: { name: string; place: string; empty: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">Preview, as in the lists</span>
      <span className="flex items-center gap-3 rounded-lg border border-dashed p-3">
        <Tile empty={empty} />
        <span className="flex min-w-0 flex-col">
          <span className={cn("truncate text-sm font-semibold", empty && "text-muted-foreground")}>
            {name}
          </span>
          <span className="text-xs text-muted-foreground">{place}</span>
        </span>
      </span>
    </div>
  );
}

/** What each moment shows, in made-up words. */
function momentOf(moment: Moment) {
  switch (moment) {
    case "new":
      return {
        title: "Add a category",
        name: "",
        shown: "New category",
        place: "Expenses · at the top level",
        parent: "At the top level",
        none: "No colour",
        color: null,
        icon: null,
        submit: "Add the category",
        benchmark: "Automatic",
      };
    case "inherited":
      return {
        title: "Edit Rent",
        name: "Rent",
        shown: "Rent",
        place: "Expenses · under Housing",
        parent: "Housing",
        none: "As Housing",
        color: null,
        icon: "rent",
        submit: "Save",
        benchmark: "Automatic",
      };
    case "refused":
      return {
        title: "Edit Groceries",
        name: "Transport",
        shown: "Transport",
        place: "Expenses · at the top level",
        parent: "At the top level",
        none: "No colour",
        color: 4,
        icon: "groceries",
        submit: "Save",
        benchmark: "Set",
      };
    case "edit":
    case "saving":
      return {
        title: "Edit Groceries",
        name: "Groceries",
        shown: "Groceries",
        place: "Expenses · at the top level",
        parent: "At the top level",
        none: "No colour",
        color: 4,
        icon: "groceries",
        submit: moment === "saving" ? "Saving…" : "Save",
        benchmark: "Set",
      };
  }
}

/** The sheet's fields, in order: name, colour and icon; B adds Under and the benchmark. */
function SheetFields({
  scope,
  moment,
  phone = false,
}: {
  scope: Scope;
  moment: Moment;
  phone?: boolean;
}) {
  const shown = momentOf(moment);

  return (
    <div className={cn("flex flex-col gap-5", moment === "saving" && "opacity-50")}>
      <Field
        label="Name"
        value={shown.name}
        focused={moment === "edit" || moment === "new"}
        error={
          moment === "refused" ? "A category of this name is already at this level." : undefined
        }
      />
      {moment === "new" ? (
        <Segments label="Kind" items={["Expense", "Income"]} chosen="Expense" />
      ) : null}
      {scope === "b" || moment === "new" ? <Choice label="Under" value={shown.parent} /> : null}
      <Swatches none={shown.none} chosen={shown.color} />
      {moment === "inherited" ? (
        <p className="-mt-3 text-xs text-muted-foreground">
          Without a colour of its own, a subcategory takes its parent&apos;s.
        </p>
      ) : null}
      <Icons chosen={shown.icon} phone={phone} />
      {scope === "b" && moment !== "new" ? (
        <>
          <Segments
            label="Benchmark"
            items={["Automatic", "Set", "None"]}
            chosen={shown.benchmark}
          />
          {shown.benchmark === "Set" ? <Field label="Amount per month" value="€600.00" /> : null}
        </>
      ) : null}
    </div>
  );
}

/** The sheet on a wide screen, from the right edge: its header holds the preview, in sight. */
function SideSheet({ scope, moment }: { scope: Scope; moment: Moment }) {
  const shown = momentOf(moment);

  return (
    <section className="flex w-full max-w-md shrink-0 flex-col border-l bg-card">
      <header className="flex flex-col gap-4 border-b p-5">
        <span className="flex items-start justify-between gap-4">
          <span className="text-base font-semibold">{shown.title}</span>
          <span
            className={cn(
              "grid size-8 place-items-center rounded-md border text-sm",
              moment === "saving" && "opacity-50",
            )}
          >
            ×
          </span>
        </span>
        <Preview name={shown.shown} place={shown.place} empty={shown.icon === null} />
      </header>
      <div className="p-5">
        <SheetFields scope={scope} moment={moment} />
      </div>
      <footer className="mt-auto flex justify-end gap-2 border-t p-4">
        <span className={cn(moment === "saving" && "opacity-50")}>
          <Button label="Cancel" />
        </span>
        <Button label={shown.submit} main />
      </footer>
    </section>
  );
}

/** A row of the categories list: its mark, its name, its average, its benchmark, its lines, ⋮. */
function Row({
  name,
  child,
  focused = false,
}: {
  name: string;
  child: boolean;
  focused?: boolean;
}) {
  return (
    <span className="flex h-12 items-center gap-3 border-b">
      <span className={cn("flex min-w-0 flex-1 items-center gap-2", child && "ps-6")}>
        <Tile />
        <span className={cn("truncate text-sm", !child && "font-semibold")}>{name}</span>
      </span>
      <Bar size="short" />
      <span className="hidden md:block">
        <Bar size="medium" />
      </span>
      <Bar size="short" />
      <span
        className={cn(
          "grid size-8 place-items-center rounded-md text-sm",
          focused && "outline-2 outline-offset-2 outline-foreground",
        )}
      >
        ⋮
      </span>
    </span>
  );
}

/** A row's ⋮ menu, open. */
function Menu({ items, first = false }: { items: ReadonlyArray<string>; first?: boolean }) {
  return (
    <span className="flex w-40 flex-col rounded-lg border bg-card p-1 text-sm">
      {items.map((item, at) => (
        <span
          key={item}
          className={cn(
            "rounded-md px-2 py-1.5",
            item === "Archive" && "mt-1 border-t",
            first && at === 0 && "bg-muted font-medium",
          )}
        >
          {item}
        </span>
      ))}
    </span>
  );
}

/** Settings › Categories, behind the sheet: the sections, the tabs, the list. */
function SettingsPage({ menu }: { menu?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 gap-6 p-6">
      <span className="hidden w-36 shrink-0 flex-col gap-3 lg:flex">
        <Bar size="medium" />
        <Bar size="short" />
        <span className="text-sm font-semibold">Categories</span>
        <Bar size="medium" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-4 rounded-xl border bg-card p-5">
        <span className="text-base font-semibold">Categories</span>
        <span className="flex items-center justify-between gap-3">
          <span className="flex gap-1 rounded-md border p-1 text-sm">
            <span className="rounded bg-muted px-3 py-1">Expenses</span>
            <span className="px-3 py-1">Income</span>
            <span className="px-3 py-1">Archived</span>
          </span>
          <Button label="Add a category" />
        </span>
        <span className="relative flex flex-col">
          {CATEGORIES.map((category) => (
            <Row key={category.name} name={category.name} child={category.child} />
          ))}
          {menu === undefined ? null : <span className="absolute top-20 right-4">{menu}</span>}
        </span>
      </div>
    </div>
  );
}

/** A wide screen: the page dimmed behind the backdrop, the sheet along the right edge. */
function Desktop({ scope, moment }: { scope: Scope; moment: Moment }) {
  return (
    <div className="flex w-full max-w-6xl overflow-hidden rounded-xl border bg-background">
      <div className="relative flex min-w-0 flex-1">
        <SettingsPage />
        <span className="absolute inset-0 bg-foreground/20" />
      </div>
      <SideSheet scope={scope} moment={moment} />
    </div>
  );
}

/** A phone: the page dimmed above, the sheet along the bottom edge, its actions stacked. */
function Phone({ scope, moment }: { scope: Scope; moment: Moment }) {
  const shown = momentOf(moment);

  return (
    <div className="flex max-w-sm flex-col overflow-hidden rounded-xl border bg-foreground/20">
      <span className="flex h-16 items-center gap-2 px-4">
        <Bar size="medium" />
      </span>
      <section className="flex flex-col rounded-t-2xl border-t bg-card">
        <span className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted-foreground" />
        <header className="flex flex-col gap-4 border-b p-4">
          <span className="flex items-start justify-between gap-4">
            <span className="text-base font-semibold">{shown.title}</span>
            <span className="grid size-8 place-items-center rounded-md border text-sm">×</span>
          </span>
          <Preview name={shown.shown} place={shown.place} empty={shown.icon === null} />
        </header>
        <div className="p-4">
          <SheetFields scope={scope} moment={moment} phone />
        </div>
        <footer className="flex flex-col gap-2 border-t p-4">
          <Button label={shown.submit} main />
          <Button label="Cancel" />
        </footer>
      </section>
    </div>
  );
}

/** A dialog of today, drawn small: its title, its fields, its two buttons. */
function TodayDialog({
  title,
  submit,
  children,
}: {
  title: string;
  submit: string;
  children: ReactNode;
}) {
  return (
    <section className="flex w-full max-w-md flex-col gap-4 rounded-xl border bg-card p-5">
      <span className="text-base font-semibold">{title}</span>
      {children}
      <span className="flex justify-end gap-2">
        <Button label="Cancel" />
        <Button label={submit} main />
      </span>
    </section>
  );
}

/** Today's icon grid: ten a row, the last row alone at the start, the chosen one boxed, ringed. */
function TodayIcons() {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Icon</span>
      <span className="flex flex-col gap-1">
        {TODAY_ICON_ROWS.map((row) => (
          <span key={row.join()} className="flex gap-1">
            {row.map((icon) => (
              <span
                key={icon}
                className={cn(
                  "grid size-8 place-items-center rounded-md",
                  icon === "rent" && "bg-muted ring-2 ring-foreground",
                )}
              >
                <span className="size-3 rounded-sm border border-muted-foreground" />
              </span>
            ))}
          </span>
        ))}
      </span>
      <span className="w-fit rounded border bg-card px-2 py-1 text-xs">
        Other (its tooltip, cut by the dialog&apos;s edge)
      </span>
    </div>
  );
}

function TodayBoard() {
  return (
    <Board title="Today: a category is edited from four entries of its menu">
      <Figure
        caption="Settings › Categories: the row's ⋮ menu"
        notes={[
          "Editing a category is four entries: Rename, Colour and icon, Move under… and Benchmark; Merge with… and Archive are changes of another kind and stay in the menu.",
          "Each entry opens its own dialog and its own save: renaming and recolouring are two trips.",
        ]}
      >
        <div className="flex w-full max-w-6xl overflow-hidden rounded-xl border bg-background">
          <SettingsPage menu={<Menu items={MENU.today} />} />
        </div>
      </Figure>
      <Figure
        caption="The four dialogs, as they are"
        notes={[
          "Rename: one field, then a large empty space before its buttons.",
          "Colour and icon: the chosen icon has a filled box and a thick ring, unlike the chosen colour's mark; the icons are thin and small in their cells; the last row is left alone at the start; a bottom-row tooltip is cut by the dialog's edge; nothing shows the category as it will look.",
          "Move under… and Benchmark: one choice each, in a dialog of their own.",
        ]}
      >
        <div className="grid max-w-6xl grid-cols-2 items-start gap-6">
          <TodayDialog title="Rename Rent" submit="Rename">
            <Field label="Name" value="Rent" />
            <span className="h-24" />
          </TodayDialog>
          <TodayDialog title="Colour and icon of Rent" submit="Save">
            <span className="text-sm text-muted-foreground">
              Shown wherever the category is named. A subcategory without a colour of its own takes
              its parent&apos;s.
            </span>
            <Swatches none="As Housing" chosen={null} />
            <TodayIcons />
          </TodayDialog>
          <TodayDialog title="Move Rent" submit="Move">
            <span className="text-sm text-muted-foreground">
              Categories have two levels: a category goes at the top level or under a top-level
              category of its kind.
            </span>
            <Choice label="Under" value="Housing" />
          </TodayDialog>
          <TodayDialog title="Benchmark of Rent" submit="Save">
            <span className="text-sm text-muted-foreground">
              What its spending is compared with each month: its monthly average over up to the last
              six full months, an amount you set, or nothing.
            </span>
            <Segments label="Benchmark" items={["Automatic", "Set", "None"]} chosen="Set" />
            <Field label="Amount per month" value="€600.00" />
          </TodayDialog>
        </div>
      </Figure>
    </Board>
  );
}

const NOTES_A = [
  "The issue's scope: one sheet, “Edit Groceries”, for the name, the colour and the icon, one Save for the three.",
  "The preview sits in the header, out of the scroll: it stays in sight while an icon is picked at the bottom.",
  "Move under… and Benchmark stay in the row's menu, each in its dialog: the menu goes from six entries to five.",
  "“Add a category” opens the same sheet, with Kind and Under under the name (see States).",
];

const NOTES_B = [
  "Every field edited today in one sheet: name, Under, colour, icon, benchmark; one Save for all.",
  "The row's menu keeps Edit…, Merge with… and Archive: three entries instead of six.",
  "Under changes what “As …” means for the colour: the preview follows the parent chosen.",
  "Longer: on a laptop the benchmark is below the fold, under the icons.",
];

function SheetABoard() {
  return (
    <Board title="A · Name, colour and icon (the issue's scope), on a wide screen">
      <Figure caption="Edit Groceries, opened from the row's menu" notes={NOTES_A}>
        <Desktop scope="a" moment="edit" />
      </Figure>
    </Board>
  );
}

function SheetBBoard() {
  return (
    <Board title="B · Every field of a category in one sheet, on a wide screen">
      <Figure caption="Edit Groceries, opened from the row's menu" notes={NOTES_B}>
        <Desktop scope="b" moment="edit" />
      </Figure>
    </Board>
  );
}

function SheetAOnPhoneBoard() {
  return (
    <Board title="A on a phone: a bottom sheet">
      <Figure
        caption="Edit Groceries"
        notes={["The sheet rises from the bottom, its whole width; Save on top of Cancel."]}
      >
        <Phone scope="a" moment="edit" />
      </Figure>
    </Board>
  );
}

function SheetBOnPhoneBoard() {
  return (
    <Board title="B on a phone: a bottom sheet">
      <Figure
        caption="Edit Groceries"
        notes={["The same order as on a wide screen; the body scrolls under the preview."]}
      >
        <Phone scope="b" moment="edit" />
      </Figure>
    </Board>
  );
}

/** One moment of the sheet, alone, in layout A. */
function Alone({ moment }: { moment: Moment }) {
  return (
    <div className="flex overflow-hidden rounded-xl border">
      <SideSheet scope="a" moment={moment} />
    </div>
  );
}

function StatesBoard() {
  return (
    <Board title="The sheet's states (layout A; B adds its two fields to each)">
      <div className="grid max-w-6xl grid-cols-2 items-start gap-8">
        <Figure
          caption="Empty: a new category"
          notes={[
            "“Add a category” opens the same sheet: the name first, then Kind and Under (today Kind comes before the name); no icon yet, the preview shows a dashed mark.",
            "Focus starts on the name.",
          ]}
        >
          <Alone moment="new" />
        </Figure>
        <Figure
          caption="A subcategory without its own colour"
          notes={["The first swatch reads “As Housing”; the rule is said once, under the palette."]}
        >
          <Alone moment="inherited" />
        </Figure>
        <Figure
          caption="Name refused"
          notes={[
            "The sheet stays open, the message under the name, the other choices kept; any other refusal shows above the buttons.",
          ]}
        >
          <Alone moment="refused" />
        </Figure>
        <Figure
          caption="Saving"
          notes={[
            "Save is busy; neither Cancel, ×, Escape nor the backdrop closes the sheet until the server answers.",
          ]}
        >
          <Alone moment="saving" />
        </Figure>
      </div>
    </Board>
  );
}

function OpenAndCloseBoard() {
  return (
    <Board title="How the sheet opens and closes">
      <div className="grid max-w-6xl grid-cols-3 items-start gap-6">
        <Figure
          caption="1 · Open"
          notes={[
            "The row's ⋮ menu: Edit… comes first (A: five entries; B: Edit…, Merge with…, Archive).",
            "“Add a category” opens the same sheet, empty.",
          ]}
        >
          <span className="flex flex-col gap-2 rounded-xl border bg-card p-4">
            <Row name="Groceries" child={false} />
            <span className="flex justify-end gap-3">
              <span className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">A</span>
                <Menu items={MENU.a} first />
              </span>
              <span className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">B</span>
                <Menu items={MENU.b} first />
              </span>
            </span>
          </span>
        </Figure>
        <Figure
          caption="2 · Edit"
          notes={[
            "The sheet slides in from the right, focus on the name; the preview follows each pick.",
          ]}
        >
          <span className="flex flex-col gap-4 rounded-xl border bg-card p-4">
            <Preview name="Food shopping" place="Expenses · at the top level" empty={false} />
            <Field label="Name" value="Food shopping" focused />
            <span className="flex justify-end gap-2">
              <Button label="Cancel" />
              <Button label="Save" main />
            </span>
          </span>
        </Figure>
        <Figure
          caption="3 · Saved"
          notes={[
            "Save closes the sheet; the row shows the new name and look, focus back on its ⋮.",
            "Cancel, ×, Escape or a press on the backdrop close it without saving, except while saving.",
          ]}
        >
          <span className="flex flex-col rounded-xl border bg-card p-4">
            <Row name="Food shopping" child={false} focused />
            <Row name="Restaurants" child />
          </span>
        </Figure>
      </div>
    </Board>
  );
}

/**
 * Grey wireframes of one sheet to edit a category (#294), to validate the flow before the look:
 * today's four dialogs, then the sheet in two layouts (A, the issue's three fields; B, every field
 * edited today), its states and how it opens and closes, on a wide screen and on a phone.
 *
 * Motion: the sheet slides in from the right edge in 300 ms (ease-out) and back out in 200 ms
 * (ease-in), from the bottom edge on a phone; the backdrop fades in and out in 200 ms; the preview
 * and the selection ring follow a pick in 150 ms. Cut under reduced motion.
 */
const meta = {
  title: "Wireframes/Category sheet",
  component: TodayBoard,
} satisfies Meta<typeof TodayBoard>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Today's four dialogs, and the six entries of the row's menu. */
export const Today: Story = {};

export const SheetA: Story = { render: () => <SheetABoard /> };

export const SheetB: Story = { render: () => <SheetBBoard /> };

export const SheetAOnPhone: Story = {
  render: () => <SheetAOnPhoneBoard />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const SheetBOnPhone: Story = {
  render: () => <SheetBOnPhoneBoard />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const States: Story = { render: () => <StatesBoard /> };

export const OpenAndClose: Story = { render: () => <OpenAndCloseBoard /> };
