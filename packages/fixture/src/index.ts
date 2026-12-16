// The shared made-up data: one generator for Storybook stories, tests, the development database
// and the demonstration (docs/architecture.md, "Data loading and skeletons").
export {
  FIXTURE_SEED,
  madeUpAccounts,
  madeUpMerchantDefaults,
  madeUpMonth,
  madeUpSecurities,
  madeUpUnitPrice,
  monthParts,
} from "./ledger/ledger";

export type {
  Account,
  AccountKind,
  Expense,
  ImportedStatement,
  Investment,
  Line,
  LineKind,
  MadeUpMonth,
  LineOperation,
  Security,
} from "./ledger/ledger";

export { exampleStatement } from "./statements/example";

export {
  statementFormats,
  writeCamt053,
  writeCsv,
  writeMt940,
  writeOfx,
  writeQif,
  writeStatement,
} from "./statements/formats";

export type { StatementFile, StatementFormat } from "./statements/formats";

export { csvSamples } from "./statements/csv-samples";

export { paypalActivity, paypalSubscription } from "./statements/paypal";

export {
  BROKER_ISINS,
  DEGIRO_HEADER,
  DEGIRO_ROWS,
  FORTUNEO_HEADER,
  FORTUNEO_PEA_FUND,
  FORTUNEO_PEA_HEADER,
  FORTUNEO_PEA_ROWS,
  FORTUNEO_ROWS,
  degiroExport,
  fortuneoExport,
  fortuneoPeaExport,
  fortuneoPeaRow,
  fortuneoRow,
} from "./statements/brokers";

export { ibanWithCheckDigits } from "./statements/iban";

export { encodeWindows1252, statementSamples } from "./statements/samples";

export type { SampleFile } from "./statements/samples";

export { closingBalanceMinor, formatMinor } from "./statements/statement";

export type { Statement, StatementLine } from "./statements/statement";
