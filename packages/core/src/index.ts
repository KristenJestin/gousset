// Gousset's logic, called alike by the web app's server functions, the MCP door and the jobs. The
// browser imports `@gousset/core/values`, `@gousset/core/account-values` and
// `@gousset/core/envelopes` only.
export {
  AccountAlreadyClosed,
  AccountKeptByLines,
  AccountNameAmbiguous,
  AccountNameUnknown,
  AccountNotClosed,
  AccountNotFound,
  BalanceAlreadyNoted,
  BalanceCategoryRefused,
  CategoryKindMismatch,
  CategoryRequired,
  CategoryNameAmbiguous,
  CategoryNameTaken,
  CategoryNameUnknown,
  CategoryNotFound,
  CategoryRefused,
  CurrencyLocked,
  DayRangeRefused,
  EnvelopeRefused,
  ExpiryBeforeCredit,
  FundRefused,
  FutureMonthRefused,
  LineNotClassifiable,
  LineNotFound,
  LineSearchRefused,
  LinkRefused,
  NotACredit,
  NotATransfer,
  NotFunding,
  NotHeld,
  NotLinked,
  ProposalChanged,
  SettlementRefused,
  SplitRefused,
  TransferRefused,
} from "./errors";

export {
  Expenses,
  expensesLayer,
  fundExpense,
  lineExpensesOf,
  linkLine,
  splitLine,
  unfundExpense,
  unlinkLine,
} from "./expenses/expenses";

export type {
  Expense,
  ExpensePart,
  FundedExpense,
  Funding,
  LineExpenses,
  Linked,
  RefundProposal,
  Share,
  TransferFunding,
} from "./expenses/expenses";

export { FUND_CANDIDATES, FUND_DAYS } from "./expenses/funding";

export { MAX_SHARES, PROPOSALS_SHOWN, REFUND_DAYS } from "./expenses/parts";

export type { PartRole } from "./expenses/parts";

export { matchTopUps } from "./expenses/top-ups";

export {
  LINES_TO_REVIEW_SHOWN,
  MonthFacts,
  monthFactsLayer,
  monthFlags,
  monthImportState,
  monthLinesToReview,
  monthMovements,
  monthReview,
  monthSpending,
  monthSummary,
  spendingDays,
} from "./month";

export type {
  BenefitLine,
  CategorySpending,
  CategorySpendingRead,
  ImportState,
  LineToReview,
  MerchantSpending,
  MerchantSpendingRead,
  Money,
  MonthAccount,
  MonthFlag,
  MonthFlags,
  MonthLinesToReview,
  MonthMerchant,
  MonthMovements,
  MonthPart,
  MonthReview,
  MonthRows,
  MonthScope,
  MonthSpending,
  MonthSummary,
  MonthTransfer,
  Movement,
  PartialImport,
  SpendingBy,
  SpendingDay,
  SpendingDays,
  StatementReach,
} from "./month";

export {
  accountNamed,
  closeAccount,
  createAccount,
  editAccount,
  listAccounts,
  noteBalance,
  reopenAccount,
  setCreditExpiry,
  showAccount,
} from "./accounts";

export type {
  AccountCredit,
  AccountCredits,
  AccountDetail,
  AccountGroupList,
  AccountLine,
  AccountList,
  AccountSummary,
  AccountView,
  StatementCheck,
  StatementCheckEntry,
  StatementsUntil,
} from "./accounts";

export { AccountStore } from "./account-store";

export type { AccountRecord, BalanceCategory, LineExpiry } from "./account-store";

export { remakeEveryBalanceLine } from "./balance-lines";

export type { EnvelopeFigures, TimeLeft } from "./envelopes";

export { creditsLeft, expiringOf } from "./credits";

export type { CountedLine, CreditLeft, CreditOrder, CreditsLeft } from "./credits";

export { DatabaseAccountStore } from "./account-store-database";

export { memoryAccountStore, memoryId } from "./account-store-memory";

export type { MemoryBalance, MemoryImport, MemoryLine, MemoryRows } from "./account-store-memory";

export type { DayBalance } from "./balances";

export {
  AVERAGE_MONTHS,
  MAX_CATEGORIES,
  MAX_CATEGORY_NAME,
  archiveCategory,
  categoryNamed,
  classifyLine,
  createCategory,
  editCategory,
  listCategories,
  mergeCategory,
  setMerchantDefaultCategory,
  restoreCategory,
} from "./categories";

export type {
  CategoryEdit,
  CategoryInput,
  CategoryListing,
  CategoryMerge,
  CategoryNode,
  CategoryTree,
  LineClassification,
} from "./categories";

export {
  BENCHMARK_WINDOW,
  averageWindow,
  benchmarksOf,
  lastDayOf,
  monthBenchmarks,
} from "./benchmarks";

export type {
  BenchmarkFacts,
  CategoryInMonth,
  MonthBenchmark,
  MonthBenchmarks,
} from "./benchmarks";

export { CategoryStore } from "./category-store";

export type { Benchmark, CategoryRecord, EntryKind, LineCategory } from "./category-store";

export { DatabaseCategoryStore } from "./category-store-database";

export { memoryCategory, memoryCategoryStore } from "./category-store-memory";

export type {
  MemoryCategoryRows,
  MemoryEntry,
  MemoryMerchant,
  MemoryPart,
} from "./category-store-memory";

export {
  DEFAULT_CATEGORIES,
  LANGUAGE_COOKIE,
  copyDefaultCategories,
  defaultRows,
  renamesInto,
  setLanguageOf,
  setLanguageOfRequest,
  settleDefaultNames,
} from "./default-categories";

export type {
  DefaultCategory,
  DefaultName,
  DefaultRename,
  HeldCategory,
  SetLanguage,
} from "./default-categories";

export { DEFAULT_SEARCH_LINES, MAX_SEARCH_LINES, searchLines, showLine } from "./lines";

export type { LineAccount, LineDetail, LinePage, LineRow, LineSearch } from "./lines";

export { LineStore } from "./line-store";

export { DatabaseLineStore } from "./line-store-database";

export { memoryLineStore } from "./line-store-memory";

export type { MemoryLineDetail, MemoryLineImport, MemoryLineRows } from "./line-store-memory";

export {
  acceptProposal,
  correctLine,
  discardHeldLine,
  keepHeldLine,
  queuedLine,
  reviewQueue,
} from "./review-queue";

export type {
  CorrectedLine,
  Correction,
  QueuedLine,
  ReviewQueuePage,
  ReviewSearch,
} from "./review-queue";

export { proposalKey, proposalOf } from "./review-proposal";

export type { ProposalFacts, RepeatedLine, ReviewProposal } from "./review-proposal";

export { startingPoints } from "./starting-points";

export type { StartingPoints } from "./starting-points";

export { Today, currentMonth, today } from "./today";

export { Month, SpendingGroup, addMonths } from "./values";

export {
  EmptyFile,
  FileTooLarge,
  FileUploadExpired,
  FileUploadIncomplete,
  FileUploadNotFound,
  FileUploadPartRefused,
  ImportBusy,
  ImportFailed,
  ImportNotFound,
  ImportUnavailable,
  InvalidProfileFile,
  ProfileNameMissing,
  ProfileNotFound,
  ProfileTooLong,
  ProfileUnreadable,
  TooManyFileUploads,
  TooManyParts,
  TooManyProfiles,
  UnknownFormat,
} from "./imports/errors";

export {
  MAX_PENDING_UPLOADS,
  MAX_UPLOAD_PARTS,
  UPLOAD_MINUTES,
  parseUploadToken,
  partRefusal,
  requestRefusal,
  sweepUploads,
  uploadState,
  uploadToken,
} from "./imports/uploads";

export type {
  CreatedUpload,
  FileUploadRequest,
  FileUploadState,
  FileUploadStatus,
  ReceivedPart,
  UploadProgress,
} from "./imports/uploads";

export { ImportProfiles, importProfilesLayer } from "./imports/profiles";

export { LIBRARY, ProfileLibrary, profileLibraryLayer, profileLibraryOf } from "./imports/library";

export type { LibraryProfile } from "./imports/library";

export { IMPORTS_LISTED, ImportJobs, Imports, importsLayer } from "./imports/imports";

export type {
  Answers,
  CsvQuestions,
  ImportAccount,
  ImportPage,
  Started,
  Undone,
  Upload,
  UploadAddress,
  UploadChoices,
} from "./imports/imports";

export { ReadFailed, ReadRequest, StatementReader, inlineStatementReader } from "./imports/read";

export {
  IMPORT_STEPS,
  MAX_FILE_BYTES,
  TEST_READ_SHOWN,
  MAX_PROFILE_FILE,
  MAX_PROFILE_HEADER,
  MAX_PROFILE_NAME,
  MAX_PROFILES,
  MAX_PROFILES_TRIED,
} from "./imports/summary";

export type {
  CsvPreview,
  CsvReadRefusal,
  CsvTestLine,
  ImportFormat,
  ImportProfileEntry,
  ImportStatus,
  ImportStep,
  ImportSummary,
  LibraryEntry,
  LibraryLink,
  LibraryNotices,
  ProfileChoice,
  ProfileDraft,
  ProfileFile,
  ProfileFit,
  ProfilesForImport,
} from "./imports/summary";

export { ImportJobInput, importConnectionName, markFailed, runImport } from "./imports/run";

export type { ImportProgress, ImportRun } from "./imports/run";

export {
  LineMerchantRefused,
  MerchantAliasNotFound,
  MerchantMergeRefused,
  MerchantNameRefused,
  MerchantNameTaken,
  MerchantNameUnknown,
  MerchantNotFound,
} from "./merchants/errors";

export { merchantKey, merchantName, operationOf } from "./merchants/labels";

export type { Operation } from "./merchants/operations";

export { KNOWN_INTERMEDIARIES, isKnownIntermediary } from "./merchants/intermediaries";

export { ruleWords } from "./merchants/rule-words";

export type { LineMerchant, LineMerchantAssigned, NamedMerchant } from "./merchants/line-merchant";

export {
  DEFAULT_MERCHANTS_LISTED,
  MAX_MERCHANT_NAME,
  MAX_MERCHANTS_LISTED,
  MERCHANT_LINES_SCANNED,
  MERCHANT_LINES_SHOWN,
  Merchants,
  assignLineMerchant,
  lineMerchant,
  listMerchants,
  markIntermediary,
  markSubscription,
  merchantsLayer,
  recogniseMerchants,
  showMerchant,
} from "./merchants/merchants";

export type {
  AliasMoved,
  MerchantDefaultCategory,
  MerchantDetail,
  MerchantLine,
  MerchantPage,
  MerchantSearch,
  MerchantSummary,
  Merged,
  Recognised,
} from "./merchants/merchants";

export { rereadMerchants } from "./merchants/reread";

export type { Reread } from "./merchants/reread";

export {
  Transfers,
  lineTransferOf,
  pairEveryLine,
  pairKeptLines,
  pairLineWithAccount,
  pairLines,
  transfersLayer,
  unpairLine,
} from "./transfers/transfers";

export type { LineTransfer, PairingSummary, TransferSide, Unpaired } from "./transfers/transfers";

export { CARD_DAYS, TRANSFER_DAYS } from "./transfers/pairing";

export {
  DEFAULT_OPERATIONS_LISTED,
  Investments,
  MAX_OPERATIONS_LISTED,
  correctInvestmentOperation,
  deleteInvestmentOperation,
  enterInvestmentOperation,
  investmentAccounts,
  investmentOperationOn,
  investmentOperations,
  investmentPosition,
  investmentPositionByIsin,
  investmentsLayer,
  investmentsOverview,
} from "./investments/investments";

export type {
  InvestmentAccount,
  InvestmentsOverview,
  OperationPage,
  OperationPaging,
  PositionDetail,
} from "./investments/investments";

export { investmentAccountIn } from "./investments/rows";

export type {
  AccountRefusal,
  AccountRefused,
  AccountFlows,
  NamedSecurity,
  OperationRead,
  PositionRead,
  SecurityRead,
  UnitAmount,
} from "./investments/rows";

export {
  InvalidIsin,
  InvalidQuantity,
  NotAnInvestmentAccount,
  OperationNotFound,
  OperationRefused,
  SecurityNotFound,
  SecurityNotOnAccount,
} from "./investments/errors";

export { MAX_SECURITY_NAME, checkOperation } from "./investments/operation-input";

export type { CheckedOperation, OperationInput } from "./investments/operation-input";

export { saveImportedOperations } from "./investments/import-operations";

export type { ImportedOperation, SavedOperations } from "./investments/import-operations";

export { operationDedupKeys } from "./imports/operation-keys";

export type { KeyedOperation } from "./imports/operation-keys";

export {
  DECIMALS,
  INTEGER_DIGITS,
  compareDecimals,
  formatDecimal,
  parseDecimal,
  productMinor,
  toMinor,
} from "./investments/decimal";

export type { Decimal } from "./investments/decimal";

export { isinCheckDigit, parseIsin } from "./investments/isin";

export { averageCost, isOpen, positionOf } from "./investments/positions";

export type { OperationKind, Position, PositionOperation } from "./investments/positions";

export { INSIDE_KINDS, movesInside } from "./investments/cash";

export { STALE_AFTER_DAYS, daysBetween, isStale, positionValue } from "./investments/value";

export type {
  DayPrice,
  NoValue,
  PositionValue,
  PriceOrigin,
  SymbolState,
  ValueFacts,
} from "./investments/value";

export { accountTotal } from "./investments/total";

export type { AccountTotal, TotalFacts, TotalMissing } from "./investments/total";

export { accountReturns, overallReturns, positionReturns } from "./investments/gain";

export type {
  AccountFigures,
  AccountReturns,
  DayAmount,
  Gain,
  NoAccountGain,
  NoPositionGain,
  OverallReturns,
  PositionFigures,
  PositionReturns,
  YearContributions,
} from "./investments/gain";

export { MIN_ANNUALISED_DAYS, annualisedReturn } from "./investments/returns";

export type { Annualised, Flow, NoRate } from "./investments/returns";

export {
  HandPriceNotFound,
  HandPriceRefused,
  HandPrices,
  checkHandPrice,
  deleteHandPrice,
  enterHandPrice,
  handPricesLayer,
} from "./investments/hand-prices";

export type { HandPrice, HandPriceInput } from "./investments/hand-prices";

export {
  DEFAULT_PRICE_SOURCE,
  PRICE_REQUEST_TIMEOUT_MS,
  PRICE_SOURCES,
  PriceHttp,
  PriceSource,
  PriceSourceDown,
  PriceSourceIdSchema,
  YAHOO,
  fetchPriceHttp,
} from "./prices/source";

export type {
  PriceQuote,
  PriceRequest,
  PriceResponse,
  PriceSourceCalls,
  PriceSourceId,
} from "./prices/source";

export {
  YAHOO_HEADERS,
  YAHOO_ORIGIN,
  chartRequest,
  searchRequest,
  yahooPriceSource,
} from "./prices/yahoo";

export { fakePriceSource, noFakeCalls } from "./prices/fake";

export type { FakeAnswers, FakeCalls } from "./prices/fake";

export { PriceQuoteRefused, keptQuote } from "./prices/quote";

export type { KeptQuote } from "./prices/quote";

export { PriceStore } from "./prices/store";

export type {
  KnownSymbol,
  PriceRunOutcome,
  PriceSettings,
  PriceSettingsChange,
  StoredPrice,
} from "./prices/store";

export { databasePriceStore } from "./prices/store-database";

export { memoryPriceStore, memoryPrices, symbolKey } from "./prices/store-memory";

export type { MemoryPrice, MemoryPrices, MemorySymbol } from "./prices/store-memory";

export { LOOKUP_AGAIN_DAYS, fetchPrices } from "./prices/fetch";

export type { FetchSummary } from "./prices/fetch";

export {
  PriceFetching,
  PriceSettingsInput,
  changePriceSettings,
  priceFetchingOf,
  priceSettings,
} from "./prices/settings";

export type { FetchingState } from "./prices/settings";

export { DataExport, dataExportLayer } from "./export/export";

export type { ExportContents } from "./export/export";

export { EXPORT_FORMAT, EXPORT_VERSION, MANIFEST } from "./export/archive";

export type { ExportArchive } from "./export/archive";

export { EXPORT_TABLES, IMPORT_FILES_FOLDER } from "./export/tables";

export {
  RuleConditionsRefused,
  RuleEffectRefused,
  RuleJobUnavailable,
  RuleNotFound,
  TooManyRules,
} from "./rules/errors";

export {
  MAX_RULES,
  RuleJobInput,
  RuleJobs,
  applyRuleToPast,
  createRule,
  deleteRule,
  editRule,
  listRules,
  moveRule,
  previewRule,
  showRule,
  startApplyToPast,
} from "./rules/rules";

export type {
  RuleAccount,
  RuleApplied,
  RuleCategory,
  RuleDetail,
  RuleEdit,
  RuleEffect,
  RuleInput,
  RuleJobOutcome,
  RuleList,
  RuleOrigin,
  RuleReach,
  RuleSummary,
} from "./rules/rules";

export type { ExportTable } from "./export/tables";

export {
  MIN_CHARGES,
  TOLERANCE_DAYS,
  calendarDays,
  detectSubscriptions,
  subscriptionsOfMonth,
} from "./subscriptions/detection";

export type {
  Cadence,
  CalendarItem,
  Charge,
  MonthSubscriptions,
  Subscription,
} from "./subscriptions/detection";

export {
  CHARGE_YEARS,
  Subscriptions,
  expiringCreditsOf,
  followsCredits,
  monthSubscriptions,
  subscriptionCalendar,
  subscriptionsLayer,
} from "./subscriptions/subscriptions";

export type {
  ExpiringCredit,
  MonthSubscriptionsRead,
  SubscriptionCalendar,
} from "./subscriptions/subscriptions";
