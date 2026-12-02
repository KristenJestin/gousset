import { useUiMessages } from "../hooks/use-ui-messages";
import type { Money } from "../lib/money";
import { Amount } from "./amount";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { FileDrop } from "./file-drop";
import { Sheet } from "./sheet";
import { TextAreaField } from "./text-area-field";

/** A row of the table as it was read, before it is saved. */
export type LoanReadRow = {
  /** Its day, `YYYY-MM-DD`: the row's key. */
  dueOn: string;
  day: string;
  interest: Money;
  insurance: Money;
  capital: Money;
  capitalLeft: Money;
};

/** What the pasted table gave, worded: its span, its totals, its first rows and how many more. */
export type LoanRead = {
  head: string;
  totals: string;
  /** The rounding gap the last row writes off, worded; none when the table chains to the cent. */
  writtenOff?: string;
  rows: ReadonlyArray<LoanReadRow>;
  /** "And 237 more rows."; none when every row shows. */
  more?: string;
};

export type LoanScheduleSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  text: string;
  onTextChange: (text: string) => void;
  /** A file dropped or picked: the page reads it into the text. */
  onFile: (file: File) => void;
  /**
   * The user's word that the table starts mid-loan (#396), for a table with no number column; a
   * change asks for it to be read again, as the text's does.
   */
  midLoan: boolean;
  onMidLoanChange: (midLoan: boolean) => void;
  /** What the text gave, once read; the sheet then saves it. */
  read?: LoanRead;
  /** Why the text was refused, naming its row. */
  error?: string;
  /** Reading or saving. */
  busy: boolean;
  /** Reads the text, or once it is read (`read`), saves it. */
  onSubmit: () => void;
};

/** The table as it was read: its span, its totals and its first rows. */
function ReadOut({ read }: { read: LoanRead }) {
  const messages = useUiMessages().loans;

  return (
    <section
      aria-label={messages.whatWasRead}
      className="flex flex-col gap-2 rounded-lg border p-3"
    >
      <p className="text-sm font-medium">{read.head}</p>
      <p className="text-xs text-muted-foreground">{read.totals}</p>
      {read.writtenOff === undefined ? null : (
        <p className="text-xs text-muted-foreground">{read.writtenOff}</p>
      )}
      <table className="w-full text-xs">
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 text-left font-medium">{messages.day}</th>
            <th className="py-1 text-right font-medium">{messages.interest}</th>
            <th className="hidden py-1 text-right font-medium sm:table-cell">
              {messages.insurance}
            </th>
            <th className="py-1 text-right font-medium">{messages.capital}</th>
            <th className="py-1 text-right font-medium">{messages.capitalLeft}</th>
          </tr>
        </thead>
        <tbody>
          {read.rows.map((row) => (
            <tr key={row.dueOn} className="border-t">
              <td className="py-1">{row.day}</td>
              <td className="py-1 text-right">
                <Amount value={row.interest} size="sm" roll={false} />
              </td>
              <td className="hidden py-1 text-right sm:table-cell">
                <Amount value={row.insurance} size="sm" roll={false} />
              </td>
              <td className="py-1 text-right">
                <Amount value={row.capital} size="sm" roll={false} />
              </td>
              <td className="py-1 text-right">
                <Amount value={row.capitalLeft} size="sm" roll={false} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {read.more === undefined ? null : (
        <p className="text-xs text-muted-foreground">{read.more}</p>
      )}
    </section>
  );
}

/**
 * The sheet that takes a loan's amortization schedule (#286): the bank's table pasted, or its CSV
 * file dropped, read first and shown (its span, totals and first rows) before it is saved; a table
 * refused says why under the text, naming its row, and nothing is saved. Changing the text, or
 * saying the table starts mid-loan, asks for it to be read again (the page drops `read`).
 *
 * Motion: it slides in and out as every `Sheet` does; the reading appears at once, and the
 * checkbox ticks as every `Checkbox` does.
 */
export function LoanScheduleSheet({
  open,
  onOpenChange,
  title,
  description,
  text,
  onTextChange,
  onFile,
  midLoan,
  onMidLoanChange,
  read,
  error,
  busy,
  onSubmit,
}: LoanScheduleSheetProps) {
  const messages = useUiMessages().loans;

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="lg"
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {read === undefined ? messages.read : messages.save}
        </Button>
      }
    >
      <TextAreaField
        label={messages.textLabel}
        description={messages.textHint}
        placeholder={messages.textPlaceholder}
        error={error}
        rows={9}
        monospace
        value={text}
        onValueChange={onTextChange}
      />
      <FileDrop
        label={messages.fileLabel}
        description={messages.fileDescription}
        accept=".csv,.txt,text/csv,text/plain"
        disabled={busy}
        onFiles={(files) => {
          const [file] = files;

          if (file !== undefined) {
            onFile(file);
          }
        }}
      />
      <Checkbox
        label={messages.midLoan}
        description={messages.midLoanHint}
        checked={midLoan}
        onCheckedChange={onMidLoanChange}
        disabled={busy}
      />
      {read === undefined ? null : <ReadOut read={read} />}
    </Sheet>
  );
}
