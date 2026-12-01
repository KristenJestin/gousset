import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import type { CsvField } from "../lib/csv-fields";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { CsvKindWords } from "./csv-kind-words";
import { CsvMapping } from "./csv-mapping";
import { CsvPreview } from "./csv-preview";
import { CsvSettings } from "./csv-settings";
import type { CsvSettingsValue } from "./csv-settings";
import { CsvTestRead } from "./csv-test-read";
import { FileButton } from "./file-button";
import { Select } from "./select";
import { Sheet } from "./sheet";
import { StatusMessage } from "./status-message";
import { TextField } from "./text-field";

const FIELDS = {
  bookedOn: "Booking date",
  valueOn: "Value date",
  label: "Label",
  memo: "Memo",
  amount: "Amount (signed)",
  debit: "Debit",
  credit: "Credit",
  bankId: "Bank id",
  currency: "Currency",
  ignored: "Ignored",
};

const ROWS = [
  ["21/10/2026", "MEALCARD GREENMARKET RIVERTON", "CB", "-28,00"],
  ["20/10/2026", "MEALCARD CORNER BISTRO", "CB", "-12,50"],
  ["18/10/2026", "TOP-UP MEALCARD OCTOBER", "VIR", "180,00"],
];

const SETTINGS: CsvSettingsValue = {
  separator: ";",
  encoding: "utf8",
  skipRows: 0,
  headerRow: true,
  dateFormat: "DD/MM/YYYY",
  decimalMark: ",",
};

const COLUMNS = ["Date", "Libellé", "Type", "Montant"];

const MAPPING: ReadonlyArray<CsvField> = ["bookedOn", "label", "ignored", "amount"];

/** The broker's own reference of each row, in a fifth column. */
const REFERENCES = ["R-20261021-3", "R-20261020-2", "R-20261018-1"];

/** A profile of the library (#258), as the import screen offers it. */
const LIBRARY_PROFILE = "French style: debit and credit columns";

/** What a story shows beyond a file mapped by hand. */
type PreviewProps = {
  readonly operations?: boolean;
  readonly reference?: boolean;
  readonly library?: boolean;
};

/**
 * The preview as the import screen fills its sheet, its mapping and settings kept by the story; for
 * a broker's operations, the words of its kind column under the mapping, and, with a reference
 * column (`reference`), whether each row's reference is unique; started from a profile of the
 * library (`library`), where it comes from under the profile's row, its name offered to save it
 * under.
 */
function Preview({ operations = false, reference = false, library = false }: PreviewProps) {
  const [words, setWords] = useState<ReadonlyArray<{ word: string; kind: string | null }>>([
    { word: "CB", kind: "purchase" },
    { word: "VIR", kind: null },
  ]);

  const [mapping, setMapping] = useState<ReadonlyArray<CsvField>>(
    reference ? [...MAPPING, "reference"] : MAPPING,
  );

  const [settings, setSettings] = useState(SETTINGS);
  const [unique, setUnique] = useState(true);
  const columns = reference ? [...COLUMNS, "Réf"] : COLUMNS;

  const rows = reference ? ROWS.map((row, index) => [...row, REFERENCES[index] ?? ""]) : ROWS;

  const readWithLibrary = library
    ? [{ value: "library:fr", label: `${LIBRARY_PROFILE} (library)` }]
    : [];

  return (
    <CsvPreview
      profile={
        <>
          <Select
            label="Read with"
            size="sm"
            value={library ? "library:fr" : "hand"}
            items={[
              { value: "hand", label: "The columns as mapped below" },
              { value: "stored:mine", label: "Riverside bank" },
              ...readWithLibrary,
            ]}
          />
          <Select
            label="Start from the library"
            size="sm"
            placeholder="Choose a profile"
            value={library ? "fr" : null}
            items={[
              { value: "fr", label: `${LIBRARY_PROFILE} · guessed · reads this file` },
              { value: "us", label: "US style: one signed amount, month first · guessed" },
            ]}
          />
          <FileButton size="sm" icon="import" accept=".json" onFile={() => undefined}>
            Import a profile file
          </FileButton>
        </>
      }
      origin={
        library ? (
          <StatusMessage message="From Gousset's library, version 1 · Guessed: a common style of French bank export, never checked on a real export. It is not one of your profiles until you save it." />
        ) : undefined
      }
      mapping={
        <CsvMapping
          label="The first lines of mealcard.csv"
          columns={columns}
          rows={rows}
          fields={reference ? { ...FIELDS, reference: "Broker's reference" } : FIELDS}
          mapping={mapping}
          onMappingChange={(column, field) =>
            setMapping(mapping.map((held, index) => (index === column - 1 ? field : held)))
          }
          chooseLabel={(column) => `What ${column} holds`}
        />
      }
      kinds={
        operations
          ? {
              title: "What each word of Type says",
              words: (
                <CsvKindWords
                  label="What each word of Type says"
                  words={words}
                  kinds={[
                    { value: "purchase", label: "Purchase" },
                    { value: "deposit", label: "Deposit" },
                  ]}
                  unmapped="Not mapped"
                  onKindChange={(word, kind) =>
                    setWords(words.map((each) => (each.word === word ? { word, kind } : each)))
                  }
                  chooseLabel={(word) => `What ${word} means`}
                />
              ),
            }
          : undefined
      }
      options={
        reference ? (
          <Checkbox
            label="Each row's reference is unique"
            description="A row whose reference is already known is a duplicate, whatever its other values."
            checked={unique}
            onCheckedChange={setUnique}
          />
        ) : undefined
      }
      settings={
        <CsvSettings
          labels={{
            separator: "Separator",
            encoding: "Encoding",
            skipRows: "Lines to skip above the table",
            headerRow: "The first line names the columns",
            dateFormat: "Date format",
            decimalMark: "Decimal mark",
          }}
          choices={{
            separator: [
              { value: ";", label: "Semicolon (;)" },
              { value: ",", label: "Comma (,)" },
            ],
            encoding: [{ value: "utf8", label: "Unicode (UTF-8)" }],
            dateFormat: [{ value: "DD/MM/YYYY", label: "DD/MM/YYYY, as in 03/10/2026" }],
            decimalMark: [{ value: ",", label: "A comma, as in 12,34" }],
          }}
          value={settings}
          onChange={setSettings}
        />
      }
      testReadTitle="Test read"
      testRead={
        <CsvTestRead
          label="Test read"
          result={{
            kind: "lines",
            headings: { date: "Date", label: "Label", amount: "Amount" },
            lines: [
              {
                line: 1,
                date: "21 Oct 2026",
                label: "MEALCARD GREENMARKET RIVERTON",
                amount: "−€28.00",
              },
              {
                line: 2,
                date: "20 Oct 2026",
                label: "MEALCARD CORNER BISTRO",
                amount: "−€12.50",
              },
              {
                line: 3,
                date: "18 Oct 2026",
                label: "TOP-UP MEALCARD OCTOBER",
                amount: "€180.00",
              },
            ],
          }}
        />
      }
      save={
        <>
          <TextField
            label="Name of the profile"
            size="sm"
            defaultValue={library ? LIBRARY_PROFILE : ""}
          />
          <Button variant="secondary" size="sm">
            Save as a profile
          </Button>
        </>
      }
    />
  );
}

/** The sheet's body alone, as wide as the sheet's on a wide screen. */
function Body(props: PreviewProps) {
  return (
    <div className="w-full max-w-3xl rounded-lg border bg-popover p-6">
      <Preview {...props} />
    </div>
  );
}

/** The preview in its sheet, opened from the file's card: the sheet the import screen opens. */
function InSheet() {
  return (
    <Sheet
      trigger={<Button size="sm">Confirm the columns</Button>}
      title="The columns of mealcard.csv"
      description="Gousset could not tell everything about how this file is written. Choose a profile that reads it, or say what each column holds."
      size="xl"
      onSubmit={(event) => event.preventDefault()}
      actions={<Button type="submit">Read the file this way</Button>}
    >
      <Preview />
    </Sheet>
  );
}

/**
 * The body of the side sheet (`Sheet`, `xl`) where the import screen maps a CSV file the app could
 * not read on its own, opened from the file's card (#210): the profile it is read with (or "the
 * columns as mapped below"), a profile of the library to start from and a profile file to import,
 * where the profile chosen comes from, the first lines with each column mapped (for a broker's
 * operations, the words of its kind column and whether each row's reference is unique), the
 * file's settings, the test read, and saving the mapping as a named profile. The sheet says what
 * the file left open (its description) and holds the import's action, last. Layout only: the page
 * gives every part.
 *
 * Motion: none of its own; a column lights up as it is mapped (200 ms) and the test read's result
 * fades in (200 ms), both cut under reduced motion. Where the profile comes from appears and goes
 * at once. The sheet slides in from its edge.
 *
 * Don't: put it in the page under the file's row (a page holds no form), or put the import's
 * action anywhere but the sheet's actions, last.
 */
const meta = {
  title: "Import/CSV preview",
  component: CsvPreview,
  render: () => <Body />,
} satisfies Meta<typeof CsvPreview>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A file mapped by hand, its test read passing. */
export const Default: Story = {
  args: {
    profile: null,
    mapping: null,
    settings: null,
    testReadTitle: "Test read",
    testRead: null,
    save: null,
  },
};

/** A broker's operations: the words of its kind column, each mapped to a kind, under the lines. */
export const Operations: Story = {
  ...Default,
  render: () => <Body operations />,
};

/**
 * A broker's operations with a reference column mapped: the profile may say each row's reference is
 * unique, so that a row whose reference is known is a duplicate.
 */
export const OperationsReferenceUnique: Story = {
  ...Default,
  render: () => <Body operations reference />,
};

/**
 * Started from a profile of the library (#258): the list offers it, those that read the file
 * first, each checked or guessed; under the profile's row, where it comes from, and that it is not
 * the user's until saved, under the library's name the field offers.
 */
export const FromTheLibrary: Story = {
  ...Default,
  render: () => <Body library />,
};

/** In its sheet, opened from the file's card: Cancel, then the import's action, last. */
export const InASheet: Story = { ...Default, render: () => <InSheet /> };

/** On a phone, a bottom sheet: everything stacks; the lines scroll sideways. */
export const Phone: Story = {
  ...InASheet,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
