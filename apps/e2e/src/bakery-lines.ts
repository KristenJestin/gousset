import type { Page } from "@playwright/test";
import {
  category,
  entry,
  entryPart,
  merchant,
  merchantAlias,
  statementLine,
} from "@gousset/db/schema/ledger";
import { exampleStatement } from "@gousset/fixture";
import type { StatementLine } from "@gousset/fixture";
import { and, eq, inArray, like } from "drizzle-orm";

import type { TestUser } from "./auth";
import { statementFile } from "./imports";
import type { importsOn } from "./imports";
import { addUser, expect, fixDay, personOfItsOwn } from "./test";
import type { openUserData } from "./user-data";

// Issue #415's example, invented: one shop under two bank labels, which the import makes one
// merchant, the user's name for it "Riverside Bakery", another shop and a bank fee, in the default
// categories "Groceries > Bakery", "Groceries > Market" and "Groceries > Supermarket".

export const TODAY = "2026-11-15";

/** The merchant the two labels make, as the user named it. */
export const SHOP = "Riverside Bakery";

/**
 * Its two bank labels: the import cleans them to QUILLBROOK and QUILLBROOK MARKET. At most 32
 * characters each, which an OFX file's NAME holds: a longer one would be stored cut, and no line
 * would be found by the label written here.
 */
export const SHOP_LABELS = ["CB QUILLBROOK 2110 RIVERTON", "CONTACTLESS QUILLBROOK MARKET GB"];

export const OTHER_LABEL = "CB LANTERNFIELD 2610 RIVERTON";

/** A fee, which makes no merchant: its row reads by its label. */
export const FEE_LABEL = "FRAIS TENUE DE COMPTE";

const LINES: ReadonlyArray<StatementLine> = [
  { bookedOn: "2026-11-03", amountMinor: -460, label: SHOP_LABELS[0] ?? "", reference: "QB03" },
  { bookedOn: "2026-11-05", amountMinor: -520, label: SHOP_LABELS[1] ?? "", reference: "QB05" },
  { bookedOn: "2026-11-06", amountMinor: -1250, label: OTHER_LABEL, reference: "LF06" },
  { bookedOn: "2026-11-07", amountMinor: -200, label: FEE_LABEL, reference: "FE07" },
];

type Data = ReturnType<typeof openUserData>;

/** Puts the entries of the line labelled `label` in the category `name` under `parent`. */
async function categorise(
  data: Data,
  owner: string,
  label: string,
  parent: string,
  name: string,
): Promise<void> {
  await data.asUser(owner, async (transaction) => {
    const categories = await transaction
      .select({ id: category.id, name: category.name, parentId: category.parentId })
      .from(category)
      .where(eq(category.kind, "expense"));

    const top = categories.find((each) => each.name === parent && each.parentId === null);
    const chosen = categories.find((each) => each.name === name && each.parentId === top?.id);

    expect(chosen).toBeDefined();

    const parts = await transaction
      .select({ entryId: entryPart.entryId })
      .from(entryPart)
      .innerJoin(statementLine, eq(statementLine.id, entryPart.lineId))
      .where(eq(statementLine.label, label));

    await transaction
      .update(entry)
      .set({ categoryId: chosen?.id, classifiedBy: "user" })
      .where(
        and(
          inArray(
            entry.id,
            parts.map((part) => part.entryId),
          ),
        ),
      );
  });
}

/** A user of the test's own with the four lines imported, categorised and the shop named. */
export async function bakeryShopper(
  data: Data,
  imports: ReturnType<typeof importsOn>,
  baseURL: string,
  admin: TestUser,
  local: string,
): Promise<{ person: TestUser; owner: string }> {
  const person = await addUser(baseURL, admin, personOfItsOwn(local));
  const owner = await data.ownerOf(person.email);
  const accountId = await imports.createAccount(owner, "Everyday");

  const imported = await imports.importFile(
    owner,
    accountId,
    statementFile(
      "ofx",
      { ...exampleStatement, from: "2026-11-01", to: "2026-11-14", lines: [...LINES] },
      "everyday-2026-11.ofx",
    ),
  );

  expect(imported.status).toBe("done");

  await categorise(data, owner, SHOP_LABELS[0] ?? "", "Groceries", "Bakery");
  await categorise(data, owner, SHOP_LABELS[1] ?? "", "Groceries", "Market");
  await categorise(data, owner, OTHER_LABEL, "Groceries", "Supermarket");

  // One merchant for the two labels, which the user named.
  const [named] = await data.asUser(owner, (transaction) =>
    transaction
      .select({ id: merchantAlias.merchantId })
      .from(merchantAlias)
      .where(like(merchantAlias.alias, "QUILLBROOK%")),
  );

  expect(named).toBeDefined();

  await data.asUser(owner, (transaction) =>
    transaction
      .update(merchant)
      .set({ name: SHOP })
      .where(eq(merchant.id, named?.id ?? "")),
  );

  return { person, owner };
}

/** The page signed in as `person`, on the fixed day. */
export async function signedInAs(page: Page, person: TestUser): Promise<void> {
  await page.context().addCookies([...person.cookies]);
  await fixDay(page, TODAY);
}
