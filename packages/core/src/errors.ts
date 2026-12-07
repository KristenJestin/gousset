import { Schema } from "effect";

import { AccountHolding } from "./account-values";

/** No line of the user's has this id. */
export class LineNotFound extends Schema.TaggedError<LineNotFound>()("LineNotFound", {
  lineId: Schema.String,
}) {}

/**
 * A search of the lines cannot be read: an amount that is no decimal or a minimum above the maximum
 * (`amount`), a day that is no `YYYY-MM-DD` or a period that ends before it starts (`period`), a
 * cursor no page gave (`cursor`).
 */
export class LineSearchRefused extends Schema.TaggedError<LineSearchRefused>()(
  "LineSearchRefused",
  { reason: Schema.Literals(["amount", "period", "cursor"]) },
) {}

/**
 * Two lines cannot be paired as a transfer (#26): the same line twice (`same_line`), two lines of one
 * account (`same_account`), two lines both out or both in (`same_sign`), a line of nothing
 * (`zero_amount`), a line held for review or thrown away (`not_counted`), a line made from a noted
 * balance, which stands for a month's movement (`made_from_balance`), a purchase's, sale's,
 * dividend's or fee's cash, which moves money inside an investment account (`investment_operation`,
 * v0.6), a line that is a side of a transfer already (`already_paired`, `lineId` naming it); with no other side named, a line with no
 * candidate (`no_candidate`) or with several (`several_candidates`), for the user to choose. Paired
 * with an account kept by its balance (#31), whose side the app makes: an account kept by its lines
 * (`account_kept_by_lines`, which shows its own side), or of another currency than the line's
 * (`other_currency`). A line that pays back a subject, to detach from it first (`payback`, #217).
 */
export class TransferRefused extends Schema.TaggedError<TransferRefused>()("TransferRefused", {
  reason: Schema.Literals([
    "same_line",
    "same_account",
    "same_sign",
    "zero_amount",
    "not_counted",
    "made_from_balance",
    "investment_operation",
    "already_paired",
    "no_candidate",
    "several_candidates",
    "account_kept_by_lines",
    "other_currency",
    "payback",
  ]),
  lineId: Schema.String,
}) {}

/** The line is no side of a transfer: there is nothing to unpair. */
export class NotATransfer extends Schema.TaggedError<NotATransfer>()("NotATransfer", {
  lineId: Schema.String,
}) {}

/**
 * A line cannot join another line's expense as a payment or a refund (#27): the same line twice
 * (`same_line`), a line held for review or thrown away (`not_counted`), a line of nothing
 * (`zero_amount`), a line made from a noted balance (`made_from_balance`), a purchase's, sale's,
 * dividend's or fee's cash, which moves money inside an investment account and is no expense
 * (`investment_operation`, v0.6), a side of a transfer, never an expense (`transfer`), a line split across several categories (`split`), a line that is
 * part of an expense with other lines already, to unlink first (`linked`), a line already in that
 * expense (`already_linked`), a line of another currency than the expense's (`currency`), a refund
 * bigger than what the expense still costs (`exceeds`), a line that pays back a subject, to detach
 * from it first (`payback`, #217), two notes of the user's that would not fit in one (`notes`, #457:
 * the expense keeps one, `MAX_NOTE` at most). `lineId` names the line refused.
 */
export class LinkRefused extends Schema.TaggedError<LinkRefused>()("LinkRefused", {
  reason: Schema.Literals([
    "same_line",
    "not_counted",
    "zero_amount",
    "made_from_balance",
    "investment_operation",
    "transfer",
    "split",
    "linked",
    "already_linked",
    "currency",
    "exceeds",
    "payback",
    "notes",
  ]),
  lineId: Schema.String,
}) {}

/**
 * A line cannot take that note (#457): it has no expense nor income to hold it (held or thrown away:
 * `not_counted`; of no amount: `zero_amount`; the cash of an investment operation; a side of a
 * transfer; a line that pays back a subject), or the note is past `MAX_NOTE` characters
 * (`too_long`).
 */
export class NoteRefused extends Schema.TaggedError<NoteRefused>()("NoteRefused", {
  reason: Schema.Literals([
    "not_counted",
    "zero_amount",
    "investment_operation",
    "transfer",
    "payback",
    "too_long",
  ]),
  lineId: Schema.String,
}) {}

/**
 * A transfer cannot fund that expense (#29): its line is no side of a transfer (`not_a_transfer`), or
 * of a transfer that does not go from a benefit account to an account of another kind
 * (`not_from_benefit`); the expense's line is part of no expense (held, of no amount, a side of a
 * transfer, an income: `not_an_expense`), or is split across several (`split`); the expense is in
 * another currency than the transfer's side out (`currency`), happened after it was booked
 * (`later`), or costs less than the transfer and its other fundings together (`over_cost`); the
 * transfer funds another expense already, to unfund first (`already_funding`). `lineId` names the
 * line refused.
 */
export class FundRefused extends Schema.TaggedError<FundRefused>()("FundRefused", {
  reason: Schema.Literals([
    "not_a_transfer",
    "not_from_benefit",
    "not_an_expense",
    "split",
    "currency",
    "later",
    "over_cost",
    "already_funding",
  ]),
  lineId: Schema.String,
}) {}

/** The line is no side of a transfer that funds an expense: there is nothing to unfund. */
export class NotFunding extends Schema.TaggedError<NotFunding>()("NotFunding", {
  lineId: Schema.String,
}) {}

/**
 * No refund is proposed for the line (#208): it is not a line coming back on its own that may cancel
 * an expense (linked, split, classified by the user, or with no expense it may cancel), so there is
 * nothing to refuse.
 */
export class RefundNotProposed extends Schema.TaggedError<RefundNotProposed>()(
  "RefundNotProposed",
  {
    lineId: Schema.String,
  },
) {}

/** The line is the only line of its expense: there is nothing to unlink it from. */
export class NotLinked extends Schema.TaggedError<NotLinked>()("NotLinked", {
  lineId: Schema.String,
}) {}

/**
 * A line cannot be split across these categories (#27): a line held or thrown away
 * (`not_counted`), of nothing (`zero_amount`), a purchase's, sale's, dividend's or fee's cash
 * (`investment_operation`, v0.6), a side of a transfer (`transfer`), a line that is
 * part of an expense with other lines (`linked`), the line of an expense a transfer funds, to unfund
 * first (`funded`, #29), no share or more than `MAX_SHARES` (`count`),
 * shares that do not add up to the line (`sum`); the share at `index` has no positive amount of the
 * line's currency (`amount`), a category of the other kind (`kind`) or an archived one (`archived`),
 * a subject that is none of the user's (`subject_unknown`) or an archived one (`subject_archived`),
 * or subjects on a share of money coming in: only expenses have subjects (`subject_income`, #37);
 * a line that pays back a subject, to detach from it first (`payback`, #217).
 */
export class SplitRefused extends Schema.TaggedError<SplitRefused>()("SplitRefused", {
  reason: Schema.Literals([
    "not_counted",
    "zero_amount",
    "investment_operation",
    "transfer",
    "linked",
    "funded",
    "count",
    "sum",
    "amount",
    "kind",
    "archived",
    "subject_unknown",
    "subject_archived",
    "subject_income",
    "payback",
  ]),
  index: Schema.optional(Schema.Number),
}) {}

/**
 * A loan's amortization schedule cannot be read (#286), from its text or its rows: no row (`empty`),
 * more than `MAX_SCHEDULE_ROWS` (`too_many`), a header that names no day, interest, capital or
 * capital left (`columns`, `detail` naming the missing ones); at the data row `row` (1 for the first
 * after the header): a day that is no date (`day`), an amount that cannot be read (`amount`, `detail`
 * naming its column), a day that does not follow the row before (`order`), an instalment that is not
 * its interest, insurance and capital (`sum`), a capital left that is not the one before less this
 * row's capital (`capital_left`), or capital repaid beyond what was borrowed (`over_borrowed`). A
 * schedule given to an account that is no loan (`not_a_loan`), or to a loan that changed kind or
 * currency while it was read (`changed`): to send again. A text longer than `MAX_SCHEDULE_TEXT` is
 * `too_many` too.
 */
export class ScheduleRefused extends Schema.TaggedError<ScheduleRefused>()("ScheduleRefused", {
  reason: Schema.Literals([
    "empty",
    "too_many",
    "columns",
    "day",
    "amount",
    "order",
    "sum",
    "capital_left",
    "over_borrowed",
    "not_a_loan",
    "changed",
  ]),
  row: Schema.optional(Schema.Number),
  detail: Schema.optional(Schema.String),
}) {}

/**
 * A month after the current one (`current`): what is detected of the subscriptions (#34) is read up
 * to today, and a month to come has nothing paid nor stopped yet; nor has it any figure (#32).
 */
export class FutureMonthRefused extends Schema.TaggedError<FutureMonthRefused>()(
  "FutureMonthRefused",
  { month: Schema.String, current: Schema.String },
) {}

/** The line was already reviewed: in another tab, by a rule, or by the MCP door. */
export class LineAlreadyReviewed extends Schema.TaggedError<LineAlreadyReviewed>()(
  "LineAlreadyReviewed",
  { lineId: Schema.String },
) {}

/**
 * A line to review's proposal is no longer the one the user saw (#35): its transfer's candidates,
 * its refund proposals or its category changed meanwhile. Nothing was done; read it again.
 */
export class ProposalChanged extends Schema.TaggedError<ProposalChanged>()("ProposalChanged", {
  lineId: Schema.String,
}) {}

/**
 * A line to review needs the category it goes in (#35): a correction, for every line to review but
 * a held one, which is kept as it is without one; and accepting a line in no category, which has
 * none to keep: it is corrected instead.
 */
export class CategoryRequired extends Schema.TaggedError<CategoryRequired>()("CategoryRequired", {
  lineId: Schema.String,
}) {}

/** The line is not held as a near duplicate: there is nothing to keep or discard (#35). */
export class NotHeld extends Schema.TaggedError<NotHeld>()("NotHeld", {
  lineId: Schema.String,
}) {}

/** No account of the user's has this id. */
export class AccountNotFound extends Schema.TaggedError<AccountNotFound>()("AccountNotFound", {
  accountId: Schema.String,
}) {}

/** An account and its institution, as a refusal names them. */
const NamedAccount = Schema.Struct({
  name: Schema.String,
  institution: Schema.NullOr(Schema.String),
});

/** No account of the user's has this name (and institution, when given). */
export class AccountNameUnknown extends Schema.TaggedError<AccountNameUnknown>()(
  "AccountNameUnknown",
  { name: Schema.String, accounts: Schema.Array(NamedAccount) },
) {}

/** Several accounts of the user's have this name: their institutions tell them apart, or not. */
export class AccountNameAmbiguous extends Schema.TaggedError<AccountNameAmbiguous>()(
  "AccountNameAmbiguous",
  { name: Schema.String, matches: Schema.Array(NamedAccount) },
) {}

/**
 * The account's currency cannot change: it has lines or balances, whose amounts would change
 * meaning (docs/data-model.md, "Money").
 */
export class CurrencyLocked extends Schema.TaggedError<CurrencyLocked>()("CurrencyLocked", {
  accountId: Schema.String,
}) {}

/** Another of the user's accounts, named here, has this IBAN already: one IBAN, one account. */
export class IbanTaken extends Schema.TaggedError<IbanTaken>()("IbanTaken", {
  name: Schema.String,
  institution: Schema.NullOr(Schema.String),
}) {}

/**
 * A card's current account is wrong: a card needs one (`required`), only a card has one
 * (`only_a_card`), and it must be one of the user's open current accounts (`not_open_current`).
 */
export class SettlementRefused extends Schema.TaggedError<SettlementRefused>()(
  "SettlementRefused",
  { reason: Schema.Literals(["required", "only_a_card", "not_open_current"]) },
) {}

/**
 * An envelope's values are wrong (#253): an envelope of the user's (`other`) goes on a savings or
 * securities account only (`own_needs_savings_or_securities`), and a cap or a key date needs an
 * envelope (`no_envelope`).
 */
export class EnvelopeRefused extends Schema.TaggedError<EnvelopeRefused>()("EnvelopeRefused", {
  reason: Schema.Literals(["own_needs_savings_or_securities", "no_envelope"]),
}) {}

/** The account is closed already. */
export class AccountAlreadyClosed extends Schema.TaggedError<AccountAlreadyClosed>()(
  "AccountAlreadyClosed",
  { accountId: Schema.String, closedOn: Schema.String },
) {}

/** The account is open: there is nothing to reopen. */
export class AccountNotClosed extends Schema.TaggedError<AccountNotClosed>()("AccountNotClosed", {
  accountId: Schema.String,
}) {}

/**
 * The account holds something, each thing in `holdings`: only an account that holds nothing is
 * deleted (#287); closing it keeps its history.
 */
export class AccountNotEmpty extends Schema.TaggedError<AccountNotEmpty>()("AccountNotEmpty", {
  accountId: Schema.String,
  holdings: Schema.NonEmptyArray(AccountHolding),
}) {}

/**
 * A balance is noted on an account kept by its balance, or as its cash's value on an investment
 * account kept by its lines (#253); this one is another kept by its lines.
 */
export class AccountKeptByLines extends Schema.TaggedError<AccountKeptByLines>()(
  "AccountKeptByLines",
  { accountId: Schema.String },
) {}

/** The account has no balance noted on that day: there is none to remove (#274). */
export class BalanceNotNoted extends Schema.TaggedError<BalanceNotNoted>()("BalanceNotNoted", {
  accountId: Schema.String,
  day: Schema.String,
}) {}

/**
 * The category an account kept by its balance sends its movement to (#31) is none of the user's
 * (`unknown`), or is archived and can no longer be chosen (`archived`), or the account is an
 * investment account or a loan (`value_account`, #411): its movement is a change in value, which
 * has no category.
 */
export class BalanceCategoryRefused extends Schema.TaggedError<BalanceCategoryRefused>()(
  "BalanceCategoryRefused",
  {
    categoryId: Schema.String,
    reason: Schema.Literals(["unknown", "archived", "value_account"]),
  },
) {}

/** The line is no credit: only a counted positive line of a benefit account has an expiry. */
export class NotACredit extends Schema.TaggedError<NotACredit>()("NotACredit", {
  lineId: Schema.String,
}) {}

/** A credit cannot expire before the day it was credited. */
export class ExpiryBeforeCredit extends Schema.TaggedError<ExpiryBeforeCredit>()(
  "ExpiryBeforeCredit",
  { lineId: Schema.String, creditedOn: Schema.String, expiresOn: Schema.String },
) {}

/** No category of the user's has this id. */
export class CategoryNotFound extends Schema.TaggedError<CategoryNotFound>()("CategoryNotFound", {
  categoryId: Schema.String,
}) {}

/** A sibling of the same kind already has this name (any case): the names of a level are unique. */
export class CategoryNameTaken extends Schema.TaggedError<CategoryNameTaken>()(
  "CategoryNameTaken",
  { name: Schema.String },
) {}

/**
 * A change of the categories that the rules refuse (docs/data-model.md, v0.3):
 * - `third_level`: a category goes under one that has a parent, or one with children goes under a
 *   parent, or a merged parent's children would go under a child;
 * - `parent_kind`: the parent, or the merge's target, is of the other kind;
 * - `itself`: a category under itself, or merged into itself;
 * - `archived`: an archived category chosen as a parent, a merge's target or a line's category;
 * - `parent_archived`: a category restored while its parent stays archived;
 * - `fallback`: a fallback archived or merged away, itself or with its parent; `fallback` then
 *   names it, as the user called it;
 * - `name`: a name empty or longer than 100 characters once trimmed, or holding `>`;
 * - `too_many`: the user has 300 categories already, archived ones included;
 * - `benchmark`: a fixed benchmark that is no whole number of minor units from 0;
 * - `icon`: an icon that is none of the category icons (`CATEGORY_ICONS`, `./category-looks`);
 * - `color`: a colour that is none of the palette's (`CATEGORY_COLORS`, `./category-looks`);
 * - `position`: a position that is no whole number from 0 to 1,000,000.
 */
export class CategoryRefused extends Schema.TaggedError<CategoryRefused>()("CategoryRefused", {
  reason: Schema.Literals([
    "third_level",
    "parent_kind",
    "itself",
    "archived",
    "parent_archived",
    "fallback",
    "name",
    "too_many",
    "benchmark",
    "icon",
    "color",
    "position",
  ]),
  fallback: Schema.optional(Schema.String),
}) {}

/** No category of the user's has this name ("Parent > Child" names a child); with every one's. */
export class CategoryNameUnknown extends Schema.TaggedError<CategoryNameUnknown>()(
  "CategoryNameUnknown",
  { name: Schema.String, categories: Schema.Array(Schema.String) },
) {}

/**
 * Several categories of the user's have this name: each path ("Parent > Child") with its kind names
 * one alone.
 */
export class CategoryNameAmbiguous extends Schema.TaggedError<CategoryNameAmbiguous>()(
  "CategoryNameAmbiguous",
  {
    name: Schema.String,
    matches: Schema.Array(
      Schema.Struct({ path: Schema.String, kind: Schema.Literals(["expense", "income"]) }),
    ),
  },
) {}

/**
 * A line's category is chosen through its one entry: a line held, discarded or of no amount has
 * none (`no_entry`), nor has a side of a transfer, which is the transfer (`transfer`, #26), and a
 * line split across several entries is classified entry by entry (`split`); a line that pays back a
 * subject has none either: its subject classifies it, to detach it from first (`payback`, #217).
 */
export class LineNotClassifiable extends Schema.TaggedError<LineNotClassifiable>()(
  "LineNotClassifiable",
  {
    lineId: Schema.String,
    reason: Schema.Literals(["no_entry", "transfer", "split", "payback"]),
  },
) {}

/** A line's kind follows its sign: an expense category for money out, an income one for money in. */
export class CategoryKindMismatch extends Schema.TaggedError<CategoryKindMismatch>()(
  "CategoryKindMismatch",
  {
    lineId: Schema.String,
    lineKind: Schema.Literals(["expense", "income"]),
    categoryKind: Schema.Literals(["expense", "income"]),
  },
) {}

/** The days asked for a chart run backwards, or over more days than a chart covers. */
export class DayRangeRefused extends Schema.TaggedError<DayRangeRefused>()("DayRangeRefused", {
  from: Schema.String,
  to: Schema.String,
  maxDays: Schema.Number,
}) {}

/**
 * No series of the merchant, a subscription or an instalment plan, has a payment on `day` (#269);
 * to take a plan back, no plan the user marked has one (`marked`). `days` gives the newest payment
 * of each series that could be meant, to choose from.
 */
export class InstalmentSeriesNotFound extends Schema.TaggedError<InstalmentSeriesNotFound>()(
  "InstalmentSeriesNotFound",
  {
    merchantId: Schema.String,
    day: Schema.String,
    marked: Schema.Boolean,
    days: Schema.Array(Schema.String),
  },
) {}

/**
 * No subscription of the merchant's was paid on the day given, to make planned (#280), or, with no
 * day, the merchant has none or several. `days` gives the newest payment of each of its
 * subscriptions, to choose from.
 */
export class SubscriptionSeriesNotFound extends Schema.TaggedError<SubscriptionSeriesNotFound>()(
  "SubscriptionSeriesNotFound",
  {
    merchantId: Schema.String,
    day: Schema.NullOr(Schema.String),
    days: Schema.Array(Schema.String),
  },
) {}

/** No planned payment of the user's has this id (#278). */
export class PlannedPaymentNotFound extends Schema.TaggedError<PlannedPaymentNotFound>()(
  "PlannedPaymentNotFound",
  { plannedPaymentId: Schema.String },
) {}

/**
 * A planned payment cannot be kept as declared, or changed as asked (#278): a name empty or past
 * 120 characters (`name`) or another planned payment's already (`name_taken`), an amount of nothing
 * or less (`amount`), a tolerance that is neither a percentage from 1 to 100 nor an amount of more
 * than nothing (`tolerance`), a rhythm every 0 or more than 12 (`every`), a weekly one on a month's
 * last day (`day_rule`), a shift on the last business day, which is one already (`shift`), an end
 * before the start, a count from 1 to 1,200 and an end both given (`end`), an account (`account`)
 * or a category of the other kind (`category`) that is not the user's. A planned payment ended
 * (`ended`), paused already (`paused`), not paused (`not_paused`), a day before its start
 * (`day`), a day that is no occurrence of it (`no_occurrence`), a country whose holidays Gousset
 * does not know (`country`). A label pattern past 120 characters (`label_pattern`, #279). A line to
 * link that is not the user's, not on the payment's account or not going its kind's way (`line`),
 * that pays another occurrence or a loan's instalment already (`line_taken`), an occurrence a line
 * paid already (`occurrence_paid`), or none paid to unlink (`not_paid`).
 */
export class PlannedPaymentRefused extends Schema.TaggedError<PlannedPaymentRefused>()(
  "PlannedPaymentRefused",
  {
    reason: Schema.Literals([
      "name",
      "name_taken",
      "amount",
      "tolerance",
      "every",
      "day_rule",
      "shift",
      "end",
      "account",
      "category",
      "ended",
      "paused",
      "not_paused",
      "day",
      "no_occurrence",
      "country",
      "currency",
      "start",
      "label_pattern",
      "line",
      "line_taken",
      "occurrence_paid",
      "not_paid",
      "amount_from",
      "amount_from_unchanged",
    ]),
  },
) {}
