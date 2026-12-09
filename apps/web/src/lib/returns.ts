import type {
  AccountReturns,
  Flow,
  HistoryPoint,
  Money,
  NoAccountGain,
  NoPositionGain,
  NoRate,
  PositionRead,
  PositionReturns,
} from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { periodBetween } from "@gousset/core";
import type {
  InvestmentHeadlineProps,
  OverallFigures,
  PositionGain,
} from "@gousset/ui/components/investments";
import { formatCount } from "@gousset/ui/lib/count";
import type { ValueDay } from "@gousset/ui/components/value-chart";

import type { ShownOverall } from "@/functions/investments";
import { longDay } from "@/lib/account-day";

// The net contributions, the gain and the annualised return (#252; docs/data-model.md, v0.6, "Gain
// and return") as the investments page shows them: an account's, each position's and the returns
// over all accounts, with why a figure is not told worded in the page's language.

/** Why no annualised return is told, in the page's words. */
function noRateReason(why: NoRate, locale: string): string {
  switch (why.none) {
    case "nothingPaidIn": {
      return m.investmentsRateNothingPaidIn();
    }

    case "tooShort": {
      return m.investmentsRateTooShort({ day: longDay(why.from, locale) });
    }

    case "noSingleRate": {
      return m.investmentsRateNoSingle();
    }
  }
}

/** Why an account's gain and return are not told, in the page's words. */
function noAccountGainReason(why: NoAccountGain<PositionRead>): string {
  switch (why.none) {
    case "noBalance": {
      return m.investmentsGainNoBalance();
    }

    case "incomplete": {
      return m.investmentsGainIncomplete();
    }

    case "noValue": {
      return m.investmentsGainNoValue();
    }
  }
}

/** Why a position's gain is not told, in the page's words. */
function noPositionGainReason(why: NoPositionGain): string {
  switch (why.none) {
    case "incomplete": {
      return m.investmentsPositionGainIncomplete();
    }

    case "noPrice": {
      return m.investmentsPositionGainNoPrice();
    }

    case "otherCurrency": {
      return m.investmentsPositionGainOtherCurrency({ currency: why.currency });
    }
  }
}

/** The first day money moved, the day an annualised return is read since. */
const firstDay = (flows: ReadonlyArray<Flow>): string =>
  flows.reduce(
    (first, each) => (each.minor !== 0 && (first === "" || each.day < first) ? each.day : first),
    "",
  );

/** A period as the page says it: "1 year and 11 months", "2 years", "8 months". */
export function periodText(from: string, to: string, locale: string): string {
  const { years, months } = periodBetween(from, to);
  const count = (value: number) => formatCount(value, locale);

  const yearsText =
    years === 1
      ? m.investmentsPeriodYearsOne({ count: count(years) })
      : m.investmentsPeriodYearsOther({ count: count(years) });

  const monthsText =
    months === 1
      ? m.investmentsPeriodMonthsOne({ count: count(months) })
      : m.investmentsPeriodMonthsOther({ count: count(months) });

  if (years === 0) {
    return monthsText;
  }

  return months === 0
    ? yearsText
    : m.investmentsPeriodBoth({ years: yearsText, months: monthsText });
}

/** The figures an account's returns give its headline (#511): its return over its period, its parts. */
type ReturnsFigures = Pick<InvestmentHeadlineProps, "annualised" | "parts">;

/**
 * An account's annualised return over the period from its first flow to the day its value is read
 * ("+13.6% a year, over 1 year and 11 months", #511, decision 2), and its gain on what it holds
 * and what it realised; a gain not told takes its return with it, for the same reason.
 */
export function accountReturnsOf(
  returns: AccountReturns<PositionRead>,
  locale: string,
): ReturnsFigures {
  const { figures } = returns;

  if ("none" in figures) {
    return { annualised: { missing: noAccountGainReason(figures) } };
  }

  const { annualised, gain } = figures;

  // Kept by its balance, an account's gain has no parts (#370): the headline gives no line for them.
  const parts =
    gain.realised === null || gain.latent === null
      ? undefined
      : { realised: gain.realised, latent: gain.latent };

  return {
    parts,
    annualised:
      "rate" in annualised
        ? {
            rate: annualised.rate,
            period: periodText(firstDay(figures.flows), figures.valuedOn, locale),
          }
        : { missing: noRateReason(annualised, locale) },
  };
}

/** A position's gain and its share of what was put in, or why it is not told. */
export function positionGainOf(returns: PositionReturns): PositionGain {
  const { figures } = returns;

  if ("none" in figures) {
    return { missing: noPositionGainReason(figures) };
  }

  return { total: figures.gain.total, percent: figures.gain.percent };
}

/** The returns over the accounts of one currency, naming those left out. */
/** What an employer paid in (#530), shown apart; nothing when it paid nothing. */
export const employerPaid = (employer: Money): Money | undefined =>
  employer.minor === 0 ? undefined : employer;

export function overallOf(overall: ShownOverall, locale: string): OverallFigures {
  const { annualised } = overall;

  return {
    currency: overall.currency,
    contributed: overall.contributed,
    employer: employerPaid(overall.employer),
    gain: { total: overall.gain.total, percent: overall.gain.percent },
    annualised:
      "rate" in annualised
        ? { rate: annualised.rate }
        : { missing: noRateReason(annualised, locale) },
    leftOut:
      overall.leftOut.length === 0
        ? undefined
        : m.investmentsOverallLeftOut({ names: overall.leftOut.join(", ") }),
    history: valueDaysOf(overall.history),
  };
}

/** A value over time as the charts draw it: each day a bank day, UTC midnight (#399). */
export const valueDaysOf = (points: ReadonlyArray<HistoryPoint>): Array<ValueDay> =>
  points.map((point) => ({
    date: new Date(`${point.day}T00:00:00Z`),
    valueMinor: point.valueMinor,
    contributedMinor: point.contributedMinor,
  }));
