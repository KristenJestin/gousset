import { createAuth } from "@gousset/auth";
import {
  DatabaseAccountStore,
  DatabaseCategoryStore,
  DatabaseLineStore,
  PriceFetching,
  Today,
  dataExportLayer,
  databasePriceStore,
  expensesLayer,
  handPricesLayer,
  importProfilesLayer,
  importsLayer,
  institutionsLayer,
  investmentsLayer,
  profileLibraryLayer,
  merchantsLayer,
  monthFactsLayer,
  plannedFactsLayer,
  priceFetchingOf,
  subscriptionsLayer,
  transfersLayer,
} from "@gousset/core";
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
import { getCookie } from "@tanstack/react-start/server";
import { Effect, Layer, ManagedRuntime } from "effect";

import { db, userData } from "./database.server";
import { ENV } from "./env.server";
import { importJobs } from "./jobs/import-jobs.server";
import { ruleJobs } from "./jobs/rule-jobs.server";
import { E2E_DAY_COOKIE, today } from "./lib/today";
import { receiptStorage } from "./receipts.server";

export { db } from "./database.server";

export const auth = createAuth(ENV, db);

/**
 * What Gousset's logic needs: the user's accounts in the database, the imports (#20) and their
 * profiles (#19) and their library (#258), the export (#22), every line searched across accounts
 * (#21), the transfers between accounts (#26), the merchants (#24), the categories (#23), the rules' database and job
 * (#25), the expenses made of several lines (#27), the charges subscriptions are detected
 * from (#34), the rows of a month (#32) and its planned payments' (#281), the receipts' directory (#217), the banks the accounts
 * are at (#209), the positions and operations of the investment accounts (#250), and the prices
 * entered by hand (#251).
 */
export type CoreServices =
  | AccountStore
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
  | Institutions
  | Investments
  | HandPrices;

/**
 * Gousset's logic (`@gousset/core`) runs on one runtime for the whole process, so that the server
 * functions and the MCP door read and change the same accounts and lines, and import
 * through the same queue.
 */
const core = ManagedRuntime.make(
  Layer.mergeAll(
    Layer.provide(DatabaseAccountStore, userData),
    Layer.provide(DatabaseLineStore, userData),
    Layer.provide(DatabaseCategoryStore, userData),
    importsLayer.pipe(Layer.provide(Layer.mergeAll(userData, importJobs, profileLibraryLayer))),
    importProfilesLayer.pipe(Layer.provide(Layer.mergeAll(userData, profileLibraryLayer))),
    dataExportLayer.pipe(Layer.provide(Layer.mergeAll(userData, receiptStorage))),
    transfersLayer.pipe(Layer.provide(userData)),
    merchantsLayer.pipe(Layer.provide(userData)),
    institutionsLayer.pipe(Layer.provide(userData)),
    userData,
    ruleJobs,
    expensesLayer.pipe(Layer.provide(userData)),
    subscriptionsLayer.pipe(Layer.provide(userData)),
    monthFactsLayer.pipe(Layer.provide(userData)),
    plannedFactsLayer.pipe(Layer.provide(userData)),
    investmentsLayer.pipe(Layer.provide(userData)),
    handPricesLayer.pipe(Layer.provide(userData)),
    receiptStorage,
  ),
);

/**
 * Whether prices are fetched, and from which source, read from the installation's settings as the
 * app's role when a position is read: why a position has no price (#251).
 */
const fetching = priceFetchingOf(databasePriceStore(db));

/**
 * Runs core logic for the current request. Core reads today from the server's own `today`, which
 * the end-to-end harness can fix: one source for every page and tool.
 */
export function runCore<A, E>(effect: Effect.Effect<A, E, CoreServices>): Promise<A> {
  const day = today(getCookie(E2E_DAY_COOKIE)).pipe(Effect.orDie);

  const dated = Effect.provideService(effect, Today, { day });

  return core.runPromise(Effect.provideService(dated, PriceFetching, fetching));
}
