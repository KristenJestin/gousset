import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { AccountLines } from "./account-lines";
import { OperationsList } from "./operations-list";

// #454: a row that pays a planned payment's occurrence carries a mark, focusable and named, in the
// server's markup as in the browser's; a row that pays none carries nothing.

const PHONE = { payment: "Phone - Mobileco", day: "Mar 1" };

const SALARY = {
  payment: "Salary - Example Corp",
  day: "Mar 31",
  change: { gap: "+€53.40", expected: "€2,150.00" },
};

const ROWS = [
  {
    id: "salary",
    day: "Mar 31",
    label: "VIR EXAMPLE CORP",
    account: "Everyday account",
    amount: { minor: 220_340, currency: "EUR" },
    planned: SALARY,
  },
  {
    id: "groceries",
    day: "Mar 2",
    label: "CB GREENMARKET",
    account: "Everyday account",
    amount: { minor: -4210, currency: "EUR" },
  },
  {
    id: "phone",
    day: "Mar 1",
    label: "PRLV MOBILECO",
    account: "Everyday account",
    amount: { minor: -999, currency: "EUR" },
    planned: PHONE,
  },
];

const marksIn = (markup: string) => markup.match(/<span[^>]*data-slot="planned-mark"[^>]*>/g) ?? [];

const expectMarks = (markup: string) => {
  const marks = marksIn(markup);

  expect(marks).toHaveLength(2);

  for (const mark of marks) {
    expect(mark).toContain('role="img"');
    expect(mark).toContain('tabindex="0"');
  }

  expect(marks[0]).toContain(
    'aria-label="Planned: Salary - Example Corp, Mar 31 · +€53.40 on €2,150.00"',
  );
  expect(marks[1]).toContain('aria-label="Planned: Phone - Mobileco, Mar 1"');
};

describe("the mark of a planned payment", () => {
  it("is on the operations' rows that pay one", () => {
    expectMarks(
      renderToString(
        <OperationsList
          rows={ROWS}
          total={ROWS.length}
          onOpen={() => undefined}
          label="Operations"
          locale="en"
        />,
      ),
    );
  });

  it("is on an account's lines that pay one", () => {
    expectMarks(renderToString(<AccountLines rows={ROWS} locale="en" />));
  });
});
