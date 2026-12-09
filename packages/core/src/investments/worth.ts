import { Effect } from "effect";

import { listAccounts, showAccount } from "../accounts";
import type { AccountDetail, AccountSummary, AccountView } from "../accounts";
import { groupAccounts, groupByInstitution } from "../balances";
import type { InstitutionGroup } from "../balances";
import type { AccountGroup } from "../account-values";
import type { Money } from "../month";
import { Investments } from "./investments";
import type { PositionRead } from "./rows";
import { accountTotal } from "./total";

// What each account is worth on the accounts page, an investment account's page and the MCP door's
// `accounts` (#491; docs/data-model.md, "An account's value"): its balance, but an investment
// account's open positions at their value with its cash, as the investments page reads it
// (`accountTotal`), never its cash alone as if it were the whole. While one of its positions has no
// value in its currency its value is unknown: its cash counts in the totals, and they say so.

/** A position that keeps an account from a value: no price, or a price in another currency. */
export type UnvaluedPosition = {
  readonly security: string;
  /** The currency it is valued in; null when it has no price. */
  readonly currency: string | null;
};

/** What an account is worth today, or why it is unknown. */
export type AccountWorth =
  | {
      /** Its balance; an investment account's positions at their value and its cash. */
      readonly value: Money;
    }
  | {
      /** Its positions that have no value in its currency, in the order of its positions. */
      readonly unvalued: ReadonlyArray<UnvaluedPosition>;
    };

/** An account as the accounts page lists it, with what it is worth. */
export type ValuedAccount = AccountSummary & {
  readonly worth: AccountWorth;
  /** What the totals count of it: its value, or its cash while its value is unknown. */
  readonly counted: Money;
};

/** The accounts page, every account at its worth, the totals counting it. */
export type ValuedAccountList = {
  readonly day: string;
  readonly groups: ReadonlyArray<{
    readonly group: AccountGroup;
    readonly accounts: ReadonlyArray<ValuedAccount>;
    /** One total per currency, never converted; an account of unknown value at its cash. */
    readonly totals: ReadonlyArray<Money>;
  }>;
  readonly byInstitution: ReadonlyArray<InstitutionGroup<ValuedAccount>>;
  readonly closed: ReadonlyArray<ValuedAccount>;
};

type Held = { readonly accountId: string; readonly position: PositionRead };

/** What `account` is worth, `held` being every investment account's positions. */
function worthOf(
  account: Pick<AccountSummary, "id" | "kind" | "currency" | "balance">,
  held: ReadonlyArray<Held>,
): AccountWorth {
  if (account.kind !== "investment") {
    return { value: account.balance };
  }

  const positions = held.flatMap((each) =>
    each.accountId === account.id && each.position.open ? [each.position] : [],
  );

  const total = accountTotal({ currency: account.currency, cash: account.balance, positions });

  if (!("missing" in total)) {
    return { value: total.withCash };
  }

  return {
    unvalued: total.missing.map((missing) => ({
      security: missing.position.security.name,
      currency: missing.reason === "otherCurrency" ? missing.currency : null,
    })),
  };
}

const countedOf = (account: ValuedAccount): Money => account.counted;

/**
 * The user's accounts as `listAccounts` gives them, each at its worth today, the groups' and the
 * banks' totals counting it.
 */
export const valuedAccounts = (owner: string) =>
  Effect.gen(function* () {
    const investments = yield* Investments;
    const list = yield* listAccounts(owner);
    const held = yield* investments.positions(owner, list.day);

    const valued = [...list.groups.flatMap((group) => group.accounts), ...list.closed].map(
      (account): ValuedAccount => {
        const worth = worthOf(account, held);

        return { ...account, worth, counted: "value" in worth ? worth.value : account.balance };
      },
    );

    const { groups, closed } = groupAccounts(valued, countedOf);

    return {
      day: list.day,
      groups,
      byInstitution: groupByInstitution(valued, countedOf),
      closed,
    } satisfies ValuedAccountList;
  });

/** An account's page as `showAccount` gives it, with what the account is worth today. */
export const showAccountAtValue = (owner: string, accountId: string, view: AccountView = {}) =>
  Effect.gen(function* () {
    const detail = yield* showAccount(owner, accountId, view);

    if (detail.account.kind !== "investment") {
      return { ...detail, worth: { value: detail.balance } } satisfies AccountDetail & {
        readonly worth: AccountWorth;
      };
    }

    const investments = yield* Investments;
    const held = yield* investments.positions(owner, detail.day);
    const worth = worthOf({ ...detail.account, balance: detail.balance }, held);

    // A closed investment account still holding positions: what is left on it is their value too.
    const closing =
      detail.closing === null || !("value" in worth)
        ? detail.closing
        : { ...detail.closing, left: worth.value };

    return { ...detail, closing, worth } satisfies AccountDetail & {
      readonly worth: AccountWorth;
    };
  });
