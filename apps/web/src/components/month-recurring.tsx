import type { MonthOccurrence, SubscriptionCalendar } from "@gousset/core";
import { addMonths } from "@gousset/core/values";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import { Count } from "@gousset/ui/components/amount";
import { Folded } from "@gousset/ui/components/folded";
import { RecurringCalendar } from "@gousset/ui/components/recurring-calendar";
import type { RecurringItem } from "@gousset/ui/components/recurring-calendar";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";

import { RecurringAnswers } from "@/components/recurring-block";
import { merchantAvatar } from "@/lib/merchant-logo";
import { monthQueries } from "@/queries/month";

// The month's recurring payments: their calendar (#34, with the planned payments' occurrences,
// #281) and the subscriptions and instalment plans to answer on (#324). The Overview drew them
// until #508, which gives it one "Still to come" in their place; they stay on the planned
// payments' page, for the month its switch picks (#515).

/** A day of the calendar as the component draws it: a subscription with its merchant's face. */
function calendarItem(item: SubscriptionCalendar["items"][number]): RecurringItem {
  return {
    id: item.id,
    day: item.day,
    kind: item.kind,
    name: item.name,
    amount: item.amount,
    priceRise: item.kind === "expiring" ? null : item.priceRise,
    avatar:
      item.kind === "expiring"
        ? undefined
        : merchantAvatar({ id: item.merchantId, name: item.name, look: item.look }),
  };
}

/** The calendar's kind of a planned occurrence; a skipped or paused one is not drawn. */
function plannedKind(occurrence: MonthOccurrence): RecurringItem["kind"] | null {
  switch (occurrence.state) {
    case "to_come":
      return "planned";
    case "late":
      return "late";
    case "paid":
      return "paid";
    case "changed":
      return "changed";
    case "skipped":
    case "paused":
      return null;
  }
}

/**
 * A planned occurrence as the calendar draws it (#281): on its due day, at what paid it once paid,
 * else at what is planned. A subscription made planned is no detected one any more (its lines pay
 * the planned occurrences, #280), so it is drawn once.
 */
function plannedItem(occurrence: MonthOccurrence): ReadonlyArray<RecurringItem> {
  const kind = plannedKind(occurrence);

  if (kind === null) {
    return [];
  }

  return [
    {
      id: occurrence.id,
      day: occurrence.dueOn,
      kind,
      name: occurrence.name,
      amount: occurrence.paidBy?.amount ?? occurrence.amount,
      priceRise: null,
      planned: kind === "changed" ? { minor: occurrence.amount.minor } : undefined,
      income: occurrence.kind === "income",
    },
  ];
}

/**
 * The recurring payments of the month and the next (#34), read only, with the planned payments'
 * occurrences (#281). Today's month moves on to the next one; a month over is only named, the
 * page's switch moving between months (#515).
 */
export function MonthCalendar({ month }: { month: string }) {
  const locale = getLocale();
  const { calendar, plannedMonth } = useSuspenseQuery(monthQueries.recurring(month)).data;
  // The month may move on to the next one, which the calendar holds too: the month it moved from.
  const [movedFrom, setMovedFrom] = useState<string | null>(null);
  const current = plannedMonth.today.startsWith(month);
  const shownMonth = current && movedFrom === month ? addMonths(month, 1) : month;

  const items = [
    ...calendar.items.map(calendarItem),
    ...plannedMonth.occurrences.flatMap(plannedItem),
  ].toSorted((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));

  const inMonth = items.filter((item) => item.day.startsWith(`${shownMonth}-`));

  return (
    <Folded
      title={m.reviewCalendarTitle()}
      summary={<Count value={inMonth.length} locale={locale} />}
    >
      <RecurringCalendar
        month={shownMonth}
        today={plannedMonth.today}
        items={items}
        defaultView="agenda"
        onMonthChange={
          current ? (chosen) => setMovedFrom(chosen === month ? null : month) : undefined
        }
      />
    </Folded>
  );
}

/**
 * The month's subscriptions and instalment plans (#324), each answered from its menu: no
 * subscription, paid in instalments, no plan, the answer taken back, made planned (#280); and the
 * planned expenses beside them.
 */
export function MonthSubscriptions({ month }: { month: string }) {
  const locale = getLocale();
  const read = useSuspenseQuery(monthQueries.recurring(month)).data;
  const { subscriptions, planned, mostInstalments: most, plannedMonth } = read;
  const { recurring, stopped, instalments } = subscriptions;
  const count = recurring.length + stopped.length + planned.length + instalments.length;

  return (
    <Folded title={m.reviewRecurringTitle()} summary={<Count value={count} locale={locale} />}>
      <RecurringAnswers
        read={subscriptions}
        planned={planned}
        today={plannedMonth.today}
        locale={locale}
        most={most}
      />
    </Folded>
  );
}
