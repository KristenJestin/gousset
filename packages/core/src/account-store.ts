import type { QueryFailed } from "@gousset/db/user-data";
import { Context } from "effect";
import type { Effect, Result } from "effect";

import type { AccountEnvelope, AccountKind, AccountMode, CreditOrder } from "./account-values";
import type { MovementHoldsReceipts, MovementReceipt } from "./attachments/errors";
import type { DayBalance } from "./balances";
import type { CountedLine } from "./credits";
import type { AccountNotFound, BalanceNotNoted, LineNotFound } from "./errors";
import type { Look } from "./look";
import type { ScheduleRow } from "./loans/schedule";
import type { RuleAfterAccount } from "./rules/conditions";
import type { RuleSummary } from "./rules/rules";
import type { LineCashMove, LineTrade } from "./investments/line-trades";
import type { LinePlanned } from "./planned/paying";
import type { SubjectName } from "./subjects/counting";

/** The counted lines of one month of an account: how many, and their sum. */
export type MonthCount = { readonly month: string; readonly lines: number; readonly minor: number };

/** A counted line with the account of its transfer's other side, null for no transfer's side. */
export type SidedLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly amountMinor: number;
  readonly otherSideAccountId: string | null;
};

/** An account's row, as the logic reads it. */
export type AccountRecord = {
  readonly id: string;
  readonly name: string;
  readonly kind: AccountKind;
  readonly envelope: AccountEnvelope | null;
  /**
   * The name of the institution it is at (#209), read from it; null for none. A write gives a name:
   * the store links the account to the user's institution of that very name, made when they have
   * none (`./institutions/names`).
   */
  readonly institution: string | null;
  readonly currency: string;
  readonly mode: AccountMode;
  readonly openingBalanceMinor: number;
  readonly openedOn: string | null;
  readonly closedOn: string | null;
  readonly settlesIntoAccountId: string | null;
  /** Read for a benefit account only: in which order its credits are used. */
  readonly creditOrder: CreditOrder;
  /** Read for an account kept by its balance only: the category its movement goes to (#31). */
  readonly balanceCategoryId: string | null;
  /**
   * Read for a benefit account only (#28): how many days after the card's own line its issuer may
   * book the rest of a purchase on a linked bank card, 0 to 7.
   */
  readonly topUpDays: number;
  /** Read for a benefit account only: the most the card pays a day, in minor units; null unknown. */
  readonly topUpCapMinor: number | null;
  /** Under an envelope (#253): the most that may be paid in, in minor units; null for none. */
  readonly contributionCapMinor: number | null;
  /** Under an envelope: its key date (a PEA's five years); null for none. */
  readonly envelopeKeyDate: string | null;
  /** The name of an envelope of the user's (`other`); null for the others. */
  readonly envelopeName: string | null;
  /**
   * Read for a benefit account only (#215): other names its issuer goes by on bank lines. An
   * `Array`, as the store writes it to Drizzle.
   */
  readonly issuerAliases: Array<string>;
  /** Read for a loan only (#396): what was borrowed, as the user enters it; null when unknown. */
  readonly borrowedMinor: number | null;
  /** What an imported file recognises it by (#458): its IBAN, compact; unique among the user's. */
  readonly iban: string | null;
  /** The account number an OFX or QFX file gives (`ACCTID`); two accounts may share one. */
  readonly number: string | null;
};

/** A category an account's movement may go to, as a write checks it. */
export type ChoosableCategory = {
  readonly id: string;
  readonly archived: boolean;
};

/** The category an account kept by its balance sends its movement to, as its page names it. */
export type BalanceCategory = {
  readonly id: string;
  /** With its parent's, for a child: "Food > Meals out". */
  readonly name: string;
  readonly kind: "expense" | "income";
  readonly archived: boolean;
};

/** What a write sets on an account; the rest stays. */
export type AccountChange = Partial<Omit<AccountRecord, "id">>;

/** A new account: every setting but its id, made by the database. */
export type NewAccount = Omit<AccountRecord, "id">;

/** A statement balance paired with the sum of counted lines booked on or before its own day. */
export type StatementBalanceAt = DayBalance & {
  /** The sum of the counted lines booked on or before this balance's own day. */
  readonly countedMinor: number;
};

/** The institution an account is at (#209), as its avatar shows it. */
export type AccountInstitution = {
  readonly id: string;
  readonly name: string;
  /** Its logo, or its initials on a colour, as a merchant's (#204). */
  readonly look: Look;
};

/** What the balances of one account are computed from, as of a day (`facts`). */
export type AccountFacts = {
  readonly account: AccountRecord;
  /** The institution it is at, whose name is `account.institution`; null for none. */
  readonly institution: AccountInstitution | null;
  /** The account's `balanceCategoryId`, read; null when it has none. */
  readonly balanceCategory: BalanceCategory | null;
  /** The sum of the counted lines booked on or before the day. */
  readonly countedMinor: number;
  /**
   * Its lines up to the day that its net contributions count (#397, #404): a deposit's or a
   * withdrawal's cash, a side of a transfer, or money in paired to nothing
   * (`investments/contribution-line.ts`). The money in among them, summed, and the day the first of
   * them, either way, was booked; null for none. What counts against an investment account's cap,
   * whatever its mode.
   */
  readonly contributions: { readonly inMinor: number; readonly since: string | null };
  /** The noted balances on or before the day, oldest first. */
  readonly noted: ReadonlyArray<DayBalance>;
  /** A loan's schedule (#286), oldest first, which its balance reads; none when left out. */
  readonly schedule?: ReadonlyArray<ScheduleRow>;
  /**
   * Every statement balance on or before the day, oldest first (of two on one day, the latest
   * import's), each with the counted lines summed up to its own day: the account page's check
   * (docs/data-model.md, "account_balance") compares the latest against the app's balance, and
   * shows the earlier ones that disagree too.
   */
  readonly statements: ReadonlyArray<StatementBalanceAt>;
  /** The latest `period_to` of the account's done imports. */
  readonly importedTo: string | null;
};

/** One counted line of an account. */
export type StoredLine = {
  readonly id: string;
  readonly bookedOn: string;
  readonly valueOn: string | null;
  readonly amountMinor: number;
  readonly label: string;
  readonly memo: string | null;
  readonly counterpartyName: string | null;
  /** A credit of a benefit account: the day it expires. */
  readonly expiresOn: string | null;
  /** `balance`: the movement a noted balance makes (#31), which has no label of its own. */
  readonly source: "import" | "manual" | "balance" | "counterpart";
  /** Its entries' subjects (#37), each once, by name: none for most lines. */
  readonly subjects: ReadonlyArray<SubjectName>;
  /** The planned payment's occurrence it paid (#279, #454); none when left out. */
  readonly planned?: LinePlanned | null;
  /** The trade it is the cash of (#455); none when left out. */
  readonly trade?: LineTrade | null;
  /** The deposit or withdrawal it is the cash of (#482); none when left out. */
  readonly cashMove?: LineCashMove | null;
};

/** A line of the user's, as a change of its expiry is decided from, with its account. */
export type LineFacts = {
  readonly id: string;
  readonly bookedOn: string;
  readonly amountMinor: number;
  readonly state: "counted" | "held" | "discarded";
  readonly expiresOn: string | null;
  readonly account: AccountRecord;
};

/** A balance as noted, with the one it replaced that day (`replacedMinor`), null for none. */
export type NotedBalance = DayBalance & { readonly replacedMinor: number | null };

/** A line's expiry, as a write left it. */
export type LineExpiry = {
  readonly lineId: string;
  readonly accountId: string;
  readonly expiresOn: string | null;
};

/** Counted lines of an account, newest first (`./line-order`). */
export type LinePage = {
  readonly lines: ReadonlyArray<StoredLine>;
  /** The sum of the counted lines older than the oldest of the page. */
  readonly olderMinor: number;
  /** Older lines remain beyond the page. */
  readonly more: boolean;
};

/** The counted lines of an account over days, summed by day. */
export type DayMoves = {
  /** The sum of the counted lines booked before the first day. */
  readonly beforeMinor: number;
  /** The sum of each day's counted lines, for the days that have some, oldest first. */
  readonly moves: ReadonlyArray<DayBalance>;
};

/** The counted lines of an account over a range, split by sign. */
export type InOut = {
  /** The sum of the positive counted lines of the range. */
  readonly inMinor: number;
  /** The sum of the negative counted lines of the range, as a positive amount. */
  readonly outMinor: number;
};

/** What an edit is decided from, read in the same transaction as the write. */
export type EditFacts = {
  readonly account: AccountRecord;
  /** Every account of the user's, this one included. */
  readonly accounts: ReadonlyArray<AccountRecord>;
  /** The account has a line or a balance: its currency is fixed. */
  readonly hasEntries: boolean;
  /** Every category of the user's. */
  readonly categories: ReadonlyArray<ChoosableCategory>;
  /** The name of every institution of the user's (#209), each one's exactly. */
  readonly banks: ReadonlyArray<string>;
  /** The receipts on its noted balances' movement lines, which keeping it by its lines deletes. */
  readonly movementReceipts: ReadonlyArray<MovementReceipt>;
};

/**
 * What an account holds, as its deletion is decided from (#287), read in the transaction that
 * deletes it. What `./accounts` reads as a holding, and what it lets go with the account.
 */
export type AccountContents = {
  /**
   * Its lines of every state, by source: a discarded line is kept so that it does not come back.
   */
  readonly lines: {
    readonly import: number;
    readonly manual: number;
    readonly balance: number;
    readonly counterpart: number;
  };
  /** Its balances, noted by the user or read from a statement. */
  readonly balances: number;
  /** Its imports done or under way; an undone or failed one holds nothing, and goes with it. */
  readonly imports: number;
  /** The cards debited from it, by name. */
  readonly cards: ReadonlyArray<string>;
  /** The subjects that name it, as their loan or as a linked account, by name. */
  readonly subjects: ReadonlyArray<string>;
};

/** A rule turned on that names an account, with what the account's deletion does to it (#287). */
export type NamingRule = RuleAfterAccount & { readonly rule: RuleSummary };

/** An account with what it holds and the rules that name it: what its deletion is decided from. */
export type DeletionFacts = {
  readonly account: AccountRecord;
  readonly contents: AccountContents;
  /** The rules turned on whose conditions name it, each with what its deletion does to it. */
  readonly rules: ReadonlyArray<NamingRule>;
};

/**
 * Where the accounts are read and written. The live layer (`DatabaseAccountStore`) goes through
 * `UserData`; tests give an in-memory one (`memoryAccountStore`). It reads and writes, and sums;
 * what a figure means and what a write may do is decided by the logic (`./accounts`, `./balances`),
 * whose `decide` each write calls inside its transaction, on what that transaction read.
 */
export class AccountStore extends Context.Service<
  AccountStore,
  {
    /** Every account of the user's, open and closed, with its facts as of `day`. */
    readonly facts: (
      owner: string,
      day: string,
    ) => Effect.Effect<ReadonlyArray<AccountFacts>, QueryFailed>;
    /**
     * Up to `limit` counted lines of an account booked on or before `day`, newest first, older
     * than the line `before` when given (a line of another account, or none, gives an empty page).
     * `day` is today's: a line booked after it is never shown, for the same reason it is never
     * counted in the balance (`facts`).
     */
    readonly lines: (
      owner: string,
      accountId: string,
      page: { readonly before: string | undefined; readonly limit: number; readonly day: string },
    ) => Effect.Effect<LinePage, QueryFailed>;
    /** The counted lines of an account from `from` to `to`, both included, summed by day. */
    readonly moves: (
      owner: string,
      accountId: string,
      range: { readonly from: string; readonly to: string },
    ) => Effect.Effect<DayMoves, QueryFailed>;
    /** The counted lines of an account from `from` to `to`, both included, in and out apart. */
    readonly inOut: (
      owner: string,
      accountId: string,
      range: { readonly from: string; readonly to: string },
    ) => Effect.Effect<InOut, QueryFailed>;
    /**
     * Every counted line of an account booked on or before `day`, oldest first (`./line-order`):
     * what a benefit account's credits are replayed from.
     */
    readonly countedLines: (
      owner: string,
      accountId: string,
      day: string,
    ) => Effect.Effect<ReadonlyArray<CountedLine>, QueryFailed>;
    /**
     * The counted lines of an account booked on or before `day`, by month (`YYYY-MM`), newest
     * first: how many and their sum (#509), in one grouped read.
     */
    readonly months: (
      owner: string,
      accountId: string,
      day: string,
    ) => Effect.Effect<ReadonlyArray<MonthCount>, QueryFailed>;
    /**
     * Every counted line of an account booked on or before `day`, oldest first, each with the
     * account of its transfer's other side, if it is one (#509): what a card's debits and a closed
     * account's money going out are read from.
     */
    readonly sidedLines: (
      owner: string,
      accountId: string,
      day: string,
    ) => Effect.Effect<ReadonlyArray<SidedLine>, QueryFailed>;
    /**
     * Every balance noted on an account, whatever its day, oldest first: what its page corrects or
     * removes (#274), a day after today included.
     */
    readonly notedBalances: (
      owner: string,
      accountId: string,
    ) => Effect.Effect<ReadonlyArray<DayBalance>, QueryFailed>;
    /**
     * Creates the account `decide` makes from the user's accounts, categories and the names of
     * their institutions (#209), at once.
     */
    readonly create: <E>(
      owner: string,
      decide: (
        accounts: ReadonlyArray<AccountRecord>,
        categories: ReadonlyArray<ChoosableCategory>,
        banks: ReadonlyArray<string>,
      ) => Result.Result<NewAccount, E>,
    ) => Effect.Effect<AccountRecord, E | QueryFailed>;
    /** Changes an account as `decide` says from what it read, in one transaction. */
    readonly update: <E>(
      owner: string,
      accountId: string,
      decide: (facts: EditFacts) => Result.Result<AccountChange, E>,
    ) => Effect.Effect<AccountRecord, E | AccountNotFound | QueryFailed>;
    /**
     * Notes the balance `decide` gives for the account, in one transaction: one a day, so a balance
     * already noted that day is replaced (#274). An account kept by its balance gets its movement
     * lines made again in the same transaction (`./balance-lines`); an account's update does too,
     * since its opening balance, mode and category shape them.
     */
    readonly noteBalance: <E>(
      owner: string,
      accountId: string,
      decide: (account: AccountRecord) => Result.Result<DayBalance, E>,
    ) => Effect.Effect<NotedBalance, E | AccountNotFound | QueryFailed>;
    /**
     * Removes the balance noted on the day `decide` gives, in one transaction, with its movement
     * line; the movements are made again (#274). Gives the balance removed. Refused while the
     * movement holds a receipt, which would go with it (#347).
     */
    readonly removeBalance: <E>(
      owner: string,
      accountId: string,
      decide: (account: AccountRecord) => Result.Result<string, E>,
    ) => Effect.Effect<
      DayBalance,
      E | AccountNotFound | BalanceNotNoted | MovementHoldsReceipts | QueryFailed
    >;
    /** What an account holds and the rules that name it, as its page asks before deleting it. */
    readonly deletion: (
      owner: string,
      accountId: string,
    ) => Effect.Effect<DeletionFacts, AccountNotFound | QueryFailed>;
    /**
     * Deletes the account if `decide` allows it from what it holds, in one transaction that first
     * locks its row, so that no line or import lands on it meanwhile; the rules that name it are
     * changed in the same transaction, each as its `fate` says. What refers to it goes as its
     * foreign keys say. Gives the facts it was deleted on.
     */
    readonly remove: <E>(
      owner: string,
      accountId: string,
      decide: (facts: DeletionFacts) => Result.Result<void, E>,
    ) => Effect.Effect<DeletionFacts, E | AccountNotFound | QueryFailed>;
    /** Sets the expiry `decide` gives a line from what it read, in one transaction. */
    readonly setLineExpiry: <E>(
      owner: string,
      lineId: string,
      decide: (line: LineFacts) => Result.Result<string | null, E>,
    ) => Effect.Effect<LineExpiry, E | LineNotFound | QueryFailed>;
  }
>()("@gousset/core/AccountStore") {}
