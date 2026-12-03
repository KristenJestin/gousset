import type {
  InstalmentPlan,
  MonthPlanned,
  MonthSubscription,
  MonthSubscriptionsRead,
  SubscriptionToPlan,
} from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { Button } from "@gousset/ui/components/button";
import { Dialog } from "@gousset/ui/components/dialog";
import { RecurringList } from "@gousset/ui/components/recurring-list";
import type { RecurringAction, RecurringRow } from "@gousset/ui/components/recurring-list";
import { TextField } from "@gousset/ui/components/text-field";
import { formatMoney } from "@gousset/ui/lib/money";
import { notify } from "@gousset/ui/lib/notify";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  clearInstalments,
  getSubscriptionToPlan,
  makePlanned,
  markInstalments,
  setSubscriptionDismissed,
} from "@/functions/subscriptions";
import type { PlannedRefusalCode, SubscriptionRefusalCode } from "@/functions/subscriptions";
import { shortDay } from "@/lib/account-day";
import { merchantAvatar } from "@/lib/merchant-logo";
import { whileBusy } from "@/lib/while-busy";
import { merchantKeys } from "@/queries/merchant-keys";
import { monthKeys } from "@/queries/month-keys";

// The review's subscriptions and instalment plans (#324, mockup A): each row answered from its
// menu, through the server functions that call the core as MCP's `merchants` `edit` does. Every
// answer is said in a toast with its Undo; the months and the merchants are read again after it.
// A subscription made planned (#280) leaves its group, as a series said no subscription does, and
// shows once in the planned group: no Undo there, since a planned payment is ended, never deleted.

/** An answer's outcome, as the server functions give it. */
type Answer =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: SubscriptionRefusalCode };

/** A call that failed outright, as a refusal: the React Compiler has no `try` in a component. */
const UNKNOWN = { ok: false, code: "UNKNOWN" } as const;

type Outcome = Answer | typeof UNKNOWN;

function outcomeOf(call: Promise<Answer>): Promise<Outcome> {
  return call.then(
    (answer) => answer,
    () => UNKNOWN,
  );
}

function refusalMessage(code: SubscriptionRefusalCode | "UNKNOWN"): string | undefined {
  switch (code) {
    case "MERCHANT_NOT_FOUND": {
      return m.reviewRecurringMerchantGone();
    }

    case "SERIES_NOT_FOUND": {
      return m.reviewRecurringSeriesGone();
    }

    case "UNKNOWN": {
      return undefined;
    }
  }
}

/** The months and the merchants, read again: what an answer changes. */
export async function readAgainAfterAnswer(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: monthKeys.all }),
    queryClient.invalidateQueries({ queryKey: merchantKeys.all }),
  ]);
}

/** An undo's call: a refusal throws, so that its toast says it could not undo. */
async function undone(call: Promise<Answer>, queryClient: QueryClient): Promise<void> {
  const answer = await call;

  if (!answer.ok) {
    throw new Error(answer.code);
  }

  await readAgainAfterAnswer(queryClient);
}

/** The series a row answers on: its merchant and a day it was paid. */
type Series = {
  readonly merchantId: string;
  readonly name: string;
  readonly paidOn: string;
  readonly firstOn: string;
};

/** The answer a series held before, to undo a new one: a plan's count, or null for none. */
type Before = { readonly count: number | null };

/** The call that brings a series back to what it was. */
function backTo(series: Series, before: Before | null): Promise<Answer> {
  const where = { merchantId: series.merchantId, paidOn: series.paidOn };

  if (before === null) {
    return clearInstalments({ data: where });
  }

  return markInstalments({ data: { ...where, count: before.count } });
}

/** The count dialog's subject: the series, and the count it opens on. */
type Counting = { readonly series: Series; readonly count: number; readonly before: Before | null };

const CADENCES = {
  weekly: () => m.reviewRecurringWeekly(),
  monthly: () => m.reviewRecurringMonthly(),
  yearly: () => m.reviewRecurringYearly(),
} satisfies { [Cadence in MonthSubscription["cadence"]]: () => string };

/** Every so many weeks, months or years, as a planned payment may be. */
const EVERY = {
  weekly: (every: number) => m.reviewRecurringEveryWeeks({ every }),
  monthly: (every: number) => m.reviewRecurringEveryMonths({ every }),
  yearly: (every: number) => m.reviewRecurringEveryYears({ every }),
} satisfies { [Cadence in MonthSubscription["cadence"]]: (every: number) => string };

/** A planned payment's rhythm, in the cadence's words when it is every one. */
function rhythmWords(schedule: MonthPlanned["schedule"]): string {
  return schedule.every === 1
    ? CADENCES[schedule.rhythm]()
    : EVERY[schedule.rhythm](schedule.every);
}

/** The make-planned dialog's subject: the series, and what it prefills. */
type Planning = {
  readonly series: Series;
  readonly toPlan: SubscriptionToPlan;
  /** The longest name a planned payment may take. */
  readonly most: number;
};

/**
 * The block's content: the month's subscriptions, then its instalment plans, and the dialog that
 * asks a plan's count. `today` words the days; `most`, the most instalments a plan may have.
 */
export function RecurringAnswers({
  read,
  planned,
  today,
  locale,
  most,
}: {
  read: MonthSubscriptionsRead;
  /** The month's planned expenses, beside the subscriptions (#280). */
  planned: ReadonlyArray<MonthPlanned>;
  today: string;
  locale: string;
  most: number;
}) {
  const queryClient = useQueryClient();
  const [counting, setCounting] = useState<Counting>();
  const [open, setOpen] = useState(false);
  // Each opening of the count's dialog starts afresh.
  const [opened, setOpened] = useState(0);
  const [planning, setPlanning] = useState<Planning>();
  const [planOpen, setPlanOpen] = useState(false);
  const day = (value: string) => shortDay(value, locale, today);

  /** Runs an answer, says it with its Undo, and reads the months again: false when refused. */
  async function answer(
    call: Promise<Answer>,
    title: string,
    undo: () => Promise<Answer>,
  ): Promise<boolean> {
    const outcome = await outcomeOf(call);

    if (!outcome.ok) {
      notify.failed({ description: refusalMessage(outcome.code) });
      await readAgainAfterAnswer(queryClient);

      return false;
    }

    notify.undo({ title, onUndo: () => undone(undo(), queryClient) });
    await readAgainAfterAnswer(queryClient);

    return true;
  }

  /** The count the dialog was given, as the series' answer. */
  function markCount({ series, before }: Counting, count: number) {
    const where = { merchantId: series.merchantId, paidOn: series.paidOn };

    return answer(
      markInstalments({ data: { ...where, count } }),
      m.reviewRecurringMarked({ name: series.name, count }),
      () => backTo(series, before),
    );
  }

  const askCount = (label: string, next: Counting): RecurringAction => ({
    label,
    leaves: false,
    onSelect: () => {
      setCounting(next);
      setOpened((before) => before + 1);
      setOpen(true);

      return Promise.resolve(true);
    },
  });

  /** Reads what the series prefills, then asks its name in the dialog; false when refused. */
  async function askPlan(series: Series): Promise<boolean> {
    const where = { merchantId: series.merchantId, paidOn: series.paidOn };
    const read = await getSubscriptionToPlan({ data: where }).catch(() => UNKNOWN);

    if (!read.ok) {
      notify.failed({ description: planRefusal(read.code) });
      await readAgainAfterAnswer(queryClient);

      return false;
    }

    setPlanning({ series, toPlan: read.toPlan, most: read.most });
    setOpened((before) => before + 1);
    setPlanOpen(true);

    return true;
  }

  function subscriptionRow(each: MonthSubscription): RecurringRow {
    const series: Series = {
      merchantId: each.merchantId,
      name: each.merchant,
      paidOn: each.lastOn,
      firstOn: each.charges[0]?.day ?? each.lastOn,
    };

    const before: Before | null = each.refusedPlan ? { count: null } : null;
    const isStopped = each.stoppedOn !== null;
    const where = { merchantId: each.merchantId };

    const notOne: RecurringAction = {
      label: m.reviewRecurringNotSubscription(),
      leaves: true,
      onSelect: () =>
        answer(
          setSubscriptionDismissed({ data: { ...where, dismissed: true } }),
          m.reviewRecurringDismissed({ name: each.merchant }),
          () => setSubscriptionDismissed({ data: { ...where, dismissed: false } }),
        ),
    };

    const inInstalments = askCount(m.reviewRecurringPaidInInstalments(), {
      series,
      count: Math.min(Math.max(each.charges.length, 2), most),
      before,
    });

    const takeBack: RecurringAction = {
      label: m.reviewRecurringTakeBack(),
      leaves: true,
      onSelect: () =>
        answer(
          clearInstalments({ data: { ...where, paidOn: series.paidOn } }),
          m.reviewRecurringTakenBack({ name: each.merchant }),
          () => backTo(series, before),
        ),
    };

    const makeIt: RecurringAction = {
      label: m.reviewRecurringMakePlanned(),
      leaves: false,
      onSelect: () => askPlan(series),
    };

    // A subscription seen stopping is not expected any more: nothing to plan.
    const actions = each.refusedPlan ? [notOne, inInstalments, takeBack] : [notOne, inInstalments];

    return {
      id: `subscription:${each.merchantId}:${series.firstOn}`,
      name: each.merchant,
      avatar: merchantAvatar({ id: each.merchantId, name: each.merchant, look: each.look }),
      line: isStopped
        ? m.reviewRecurringDidNotCome({ day: day(each.stoppedOn ?? each.nextOn) })
        : m.reviewRecurringNext({ cadence: CADENCES[each.cadence](), day: day(each.nextOn) }),
      amount: { minor: each.usualMinor, currency: each.currency },
      chip: isStopped
        ? m.reviewRecurringStopped()
        : each.refusedPlan
          ? m.reviewRecurringRefused()
          : undefined,
      actions: isStopped ? actions : [makeIt, ...actions],
    };
  }

  function plannedRow(each: MonthPlanned): RecurringRow {
    const cadence = rhythmWords(each.schedule);

    return {
      id: `planned:${each.id}`,
      name: each.name,
      avatar:
        each.merchant === null
          ? { name: each.name }
          : merchantAvatar({
              id: each.merchant.id,
              name: each.merchant.name,
              look: each.merchant.look,
            }),
      line:
        each.nextOn === null
          ? m.reviewRecurringPlannedPaid({ cadence, paid: each.paid })
          : m.reviewRecurringPlannedNext({ cadence, paid: each.paid, day: day(each.nextOn) }),
      amount: each.amount,
      actions: [],
    };
  }

  function planRow(plan: InstalmentPlan): RecurringRow {
    const series: Series = {
      merchantId: plan.merchantId,
      name: plan.merchant,
      paidOn: plan.lastOn,
      firstOn: plan.firstOn,
    };

    const where = { merchantId: plan.merchantId, paidOn: plan.lastOn };
    const before: Before | null = plan.confirmed ? { count: plan.count } : null;
    const count = Math.min(Math.max(plan.count ?? plan.paid + 1, 2), most);

    const confirmLabel = plan.confirmed
      ? m.reviewRecurringChangeCount()
      : plan.count === null
        ? m.reviewRecurringConfirm()
        : m.reviewRecurringConfirmCount({ count: plan.count });

    const confirm = askCount(confirmLabel, { series, count, before });

    // A plan the user marked is taken back; one only proposed is said to be none.
    const takeBack = () =>
      answer(
        clearInstalments({ data: where }),
        m.reviewRecurringTakenBack({ name: plan.merchant }),
        () => backTo(series, before),
      );

    const refuse = () =>
      answer(
        markInstalments({ data: { ...where, count: null } }),
        m.reviewRecurringNoPlanSaid({ name: plan.merchant }),
        () => backTo(series, null),
      );

    const notOne: RecurringAction = {
      label: plan.confirmed ? m.reviewRecurringTakeBack() : m.reviewRecurringNotPlan(),
      leaves: true,
      onSelect: plan.confirmed ? takeBack : refuse,
    };

    return {
      id: `plan:${plan.merchantId}:${plan.firstOn}`,
      name: plan.merchant,
      avatar: merchantAvatar({ id: plan.merchantId, name: plan.merchant, look: plan.look }),
      line: planLine(plan, day),
      amount: { minor: plan.amountMinor, currency: plan.currency },
      chip: plan.confirmed ? undefined : m.reviewRecurringProposed(),
      actions: [confirm, notOne],
    };
  }

  return (
    <>
      <RecurringList
        groups={[
          {
            id: "subscriptions",
            title: m.reviewRecurringSubscriptions(),
            emptyText: m.reviewRecurringNoSubscription(),
            // Those that go on, then those seen stopping in the month: never both.
            rows: [...read.recurring, ...read.stopped].map(subscriptionRow),
          },
          {
            id: "planned",
            title: m.reviewRecurringPlanned(),
            emptyText: m.reviewRecurringNoPlanned(),
            rows: planned.map(plannedRow),
          },
          {
            id: "plans",
            title: m.reviewRecurringPlans(),
            emptyText: m.reviewRecurringNoPlan(),
            rows: read.instalments.map(planRow),
          },
        ]}
      />
      {counting === undefined ? null : (
        <CountDialog
          key={opened}
          counting={counting}
          most={most}
          open={open}
          onOpenChange={setOpen}
          day={day}
          onAnswer={(count) => markCount(counting, count)}
        />
      )}
      {planning === undefined ? null : (
        <PlanDialog
          key={`plan:${opened}`}
          planning={planning}
          open={planOpen}
          onOpenChange={setPlanOpen}
          day={day}
          locale={locale}
          onPlanned={() => readAgainAfterAnswer(queryClient)}
        />
      )}
    </>
  );
}

/** What a plan's row says under its name: how many are paid, of how many, and its last one. */
function planLine(plan: InstalmentPlan, day: (value: string) => string): string {
  if (plan.count === null || plan.endsOn === null) {
    return m.reviewRecurringPlanPaidUnknown({ paid: plan.paid });
  }

  return m.reviewRecurringPlanPaid({ paid: plan.paid, count: plan.count, day: day(plan.endsOn) });
}

/** Asks a plan's count, 2 to `most`, and gives it to `onAnswer`; closes once answered. */
function CountDialog({
  counting,
  most,
  open,
  onOpenChange,
  day,
  onAnswer,
}: {
  counting: Counting;
  most: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  day: (value: string) => string;
  onAnswer: (count: number) => Promise<boolean>;
}) {
  const [typed, setTyped] = useState(String(counting.count));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function send() {
    const count = Number(typed);

    if (!Number.isInteger(count) || count < 2 || count > most) {
      setError(m.reviewRecurringCountRefused({ most }));

      return;
    }

    if (await whileBusy(setBusy, () => onAnswer(count))) {
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      title={m.reviewRecurringCountTitle()}
      description={m.reviewRecurringCountDescription({
        name: counting.series.name,
        day: day(counting.series.firstOn),
      })}
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) {
          return;
        }

        onOpenChange(next);
      }}
      sending={busy}
      onInput={() => setError(undefined)}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {m.reviewRecurringCountSubmit()}
        </Button>
      }
    >
      <TextField
        label={m.reviewRecurringCountField()}
        description={m.reviewRecurringCountHint({ most })}
        type="number"
        inputMode="numeric"
        min={2}
        max={most}
        step={1}
        required
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        error={error}
      />
    </Dialog>
  );
}

/** A make-planned refusal, in the page's words. */
function planRefusal(code: PlannedRefusalCode | "UNKNOWN"): string | undefined {
  switch (code) {
    case "SERIES_NOT_FOUND": {
      return m.reviewRecurringSeriesGone();
    }

    case "NAME_TAKEN": {
      return m.reviewRecurringPlanNameTaken();
    }

    case "REFUSED": {
      return m.reviewRecurringPlanRefused();
    }

    case "UNKNOWN": {
      return undefined;
    }
  }
}

/**
 * Makes a subscription planned (#280): says what it prefills (its price, exact or about, its rhythm,
 * its account and its next day) and asks its name, the merchant's to begin with. The smallest form
 * that can do it; #282's create sheet replaces it. Closes once kept.
 */
function PlanDialog({
  planning,
  open,
  onOpenChange,
  day,
  locale,
  onPlanned,
}: {
  planning: Planning;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  day: (value: string) => string;
  locale: string;
  onPlanned: () => Promise<void>;
}) {
  const { series, toPlan, most } = planning;
  const { declaration } = toPlan;
  const [typed, setTyped] = useState(declaration.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const currency = toPlan.account.currency;
  const money = (minor: number) => formatMoney({ minor, currency }, { locale });

  const amount =
    declaration.tolerance.kind === "amount"
      ? m.reviewRecurringPlanAbout({
          amount: money(declaration.amountMinor),
          spread: money(declaration.tolerance.minor),
        })
      : money(declaration.amountMinor);

  async function send() {
    const name = typed.trim();

    if (name.length === 0 || name.length > most) {
      setError(m.reviewRecurringPlanRefusedName({ most }));

      return;
    }

    const where = { merchantId: series.merchantId, paidOn: series.paidOn };

    const outcome = await whileBusy(setBusy, () =>
      makePlanned({ data: { ...where, name } }).catch(() => UNKNOWN),
    );

    if (!outcome.ok) {
      if (outcome.code === "NAME_TAKEN") {
        setError(planRefusal(outcome.code));

        return;
      }

      notify.failed({ description: planRefusal(outcome.code) });
      onOpenChange(false);
      await onPlanned();

      return;
    }

    notify.saved({ description: m.reviewRecurringPlanDone({ name }) });
    onOpenChange(false);
    await onPlanned();
  }

  return (
    <Dialog
      title={m.reviewRecurringPlanTitle()}
      description={m.reviewRecurringPlanDescription({
        amount,
        cadence: CADENCES[declaration.rhythm](),
        account: toPlan.account.name,
        day: day(toPlan.nextOn),
      })}
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) {
          return;
        }

        onOpenChange(next);
      }}
      sending={busy}
      onInput={() => setError(undefined)}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {m.reviewRecurringPlanSubmit()}
        </Button>
      }
    >
      <TextField
        label={m.reviewRecurringPlanField()}
        maxLength={most}
        required
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        error={error}
      />
    </Dialog>
  );
}
