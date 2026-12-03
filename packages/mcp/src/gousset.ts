import type {
  AccountStore,
  CategoryStore,
  DataExport,
  Expenses,
  HandPrices,
  ImportProfiles,
  Imports,
  Institutions,
  Investments,
  LineStore,
  Merchants,
  MonthFacts,
  PlannedFacts,
  ReceiptStorage,
  RuleJobs,
  Subscriptions,
  Transfers,
} from "@gousset/core";
import type { UserData } from "@gousset/db/user-data";

import { INSTRUCTIONS } from "./instructions";
import type { ServerDefinition } from "./server";
import type { Tool } from "./tool";
import { accountsTool } from "./tools/accounts";
import { categoriesTool } from "./tools/categories";
import { dataTool } from "./tools/data";
import { importsTool } from "./tools/imports";
import { investmentsTool } from "./tools/investments";
import { linesTool } from "./tools/lines";
import { merchantsTool } from "./tools/merchants";
import { monthTool } from "./tools/month";
import { plannedTool } from "./tools/planned";
import { reviewTool } from "./tools/review";
import { rulesTool } from "./tools/rules";
import { subjectsTool } from "./tools/subjects";

/**
 * The services Gousset's tools need (the user's accounts, the imports and their profiles, the
 * export, every line searched across accounts, the transfers between accounts, the merchants, the
 * categories, the rules' database and job, the expenses made of several lines, the charges
 * subscriptions are detected from, the rows of a month, the planned payments' rows of a month, the receipts' files, the banks the
 * accounts are at, the investments, and the prices entered by hand).
 */
export type GoussetServices =
  | AccountStore
  | Institutions
  | Imports
  | ImportProfiles
  | DataExport
  | LineStore
  | Transfers
  | Merchants
  | CategoryStore
  | UserData
  | RuleJobs
  | Expenses
  | Subscriptions
  | MonthFacts
  | PlannedFacts
  | ReceiptStorage
  | Investments
  | HandPrices;

/**
 * Gousset's tools, in the order `tools/list` gives them: one family per concept
 * (docs/mcp.md, rule 7). A new family goes at the end, so that the order clients cache stays.
 */
export const goussetTools: ReadonlyArray<Tool<GoussetServices>> = [
  monthTool,
  importsTool,
  accountsTool,
  dataTool,
  linesTool,
  merchantsTool,
  categoriesTool,
  rulesTool,
  reviewTool,
  subjectsTool,
  investmentsTool,
  plannedTool,
];

export const goussetServer: ServerDefinition<GoussetServices> = {
  tools: goussetTools,
  instructions: INSTRUCTIONS,
  version: "0.1.0",
};
