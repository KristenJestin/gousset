import { motion } from "motion/react";

import { useFillingPercent } from "../hooks/use-filling-percent";
import { usePageLanguage } from "../hooks/use-page-language";
import { useUiMessages } from "../hooks/use-ui-messages";
import type { UiMessages } from "../lib/messages";
import { formatMoney } from "../lib/money";
import type { Money } from "../lib/money";
import { cn } from "../lib/utils";
import { Skeleton, SkeletonFrame } from "./skeleton";

/** Which tax envelope an account is under: what it implies is written from it. */
export type EnvelopeKind = "pea" | "life_insurance" | "livret_a" | "other" | "per";

/** How long until a day: whole years, then whole months, then days. */
export type TimeLeft = { years: number; months: number; days: number };

export type EnvelopeRulesProps = {
  /** The envelope's name, already worded ("PEA", "Life insurance", or the user's own: "LDDS"). */
  name: string;
  envelope: EnvelopeKind;
  /** What counts against the cap: the money paid in (an investment account), or the balance. */
  measure: "deposits" | "balance";
  /** What counts against the cap; `null` when unknown (an investment account kept by balance). */
  counted: Money | null;
  /**
   * The day, already worded, what counts is known since when earlier deposits may be missing (an
   * investment account kept by its balance, #397): the room left is then at most what it says.
   * `null` when it is all known.
   */
  knownSince: string | null;
  /** The cap; `null` for none, which leaves its row without a bar. */
  cap: Money | null;
  /**
   * The key date, already worded ("3 February 2031"); `null` for none, which hides its row. A PER's
   * is the retirement day (#530): its row says how long its money stays locked.
   */
  keyDate: string | null;
  /** The opening day, already worded; `null` when unknown. */
  openedOn: string | null;
  /** How long until the key date; `null` once it is reached. */
  untilKey: TimeLeft | null;
  /** How far today is from the opening to the key date, 0 to 1; `null` without both days. */
  ageShare: number | null;
};

type EnvelopeMessages = UiMessages["envelopes"];

/**
 * A row of the block, every text written: its label and figure, a share to fill (or `"unknown"`:
 * an empty bar), a line.
 */
type GaugeRow = { label: string; figure: string; share: number | "unknown" | null; line: string };

/**
 * The cap's row: what counts against it and the cap, a bar of the cap used, the room left (and
 * what is over the cap, a Livret A's interest). With no cap, what counts without a bar; with no
 * cap and nothing known, no row.
 */
function capRowOf(
  messages: EnvelopeMessages,
  written: (value: Money) => string,
  facts: Pick<EnvelopeRulesProps, "measure" | "counted" | "knownSince" | "cap">,
): GaugeRow | null {
  const { measure, counted, knownSince, cap } = facts;
  const label = measure === "deposits" ? messages.paidIn : messages.balance;

  if (cap === null) {
    return counted === null
      ? null
      : { label, figure: written(counted), share: null, line: messages.noCap };
  }

  // Unknown, it says so beside the cap, over an empty bar of its own: never a bar of another row
  // under it to read as the share paid in (#399).
  if (counted === null) {
    const figure = messages.unknownOfCap(written(cap));

    return { label, figure, share: "unknown", line: messages.roomUnknown };
  }

  const over = counted.minor - cap.minor;
  const room = written({ minor: Math.max(-over, 0), currency: cap.currency });
  const left = knownSince === null ? messages.left(room) : messages.leftAtMost(room);
  const overCap = messages.overCap(written({ minor: over, currency: cap.currency }));
  const since = knownSince === null ? [] : [messages.knownSince(knownSince)];

  return {
    label,
    figure: messages.countedOfCap(written(counted), written(cap)),
    share: cap.minor > 0 ? counted.minor / cap.minor : 1,
    line: [left, ...(over > 0 ? [overCap] : []), ...since].join(" · "),
  };
}

/** "4 years and 3 months", "2 months and 5 days", "12 days": the two largest parts. */
function timeLeftText(messages: EnvelopeMessages, time: TimeLeft): string {
  if (time.years > 0) {
    return time.months > 0
      ? messages.twoParts(messages.years(time.years), messages.months(time.months))
      : messages.years(time.years);
  }

  if (time.months > 0) {
    return time.days > 0
      ? messages.twoParts(messages.months(time.months), messages.days(time.days))
      : messages.months(time.months);
  }

  return messages.days(time.days);
}

/**
 * The key date's row: the day, a bar of the time gone since the opening, the time left (or that it
 * is reached) and the opening day. No key date, no row. A PER's is its retirement day, its money
 * locked until then (#530).
 */
function keyRowOf(
  messages: EnvelopeMessages,
  facts: Pick<EnvelopeRulesProps, "envelope" | "keyDate" | "openedOn" | "untilKey" | "ageShare">,
): GaugeRow | null {
  const { keyDate, openedOn, untilKey, ageShare } = facts;

  if (keyDate === null) {
    return null;
  }

  const retirement = facts.envelope === "per";
  const left = untilKey === null ? null : timeLeftText(messages, untilKey);

  const when = retirement
    ? left === null
      ? messages.unlocked
      : messages.lockedFor(left)
    : left === null
      ? messages.reached
      : messages.until(left);

  return {
    label: retirement ? messages.retirementDay : messages.keyDate,
    figure: keyDate,
    share: ageShare,
    line: openedOn === null ? when : `${when} · ${messages.openedOn(openedOn)}`,
  };
}

/**
 * A thin bar of `share` (0 to 1, more is full), a meter its row names. It fills from zero when it
 * appears; the width is an SVG attribute that Motion writes: no style attribute, no reflow.
 */
function Bar({ row, share }: { row: GaugeRow; share: number }) {
  const percent = Math.min(Math.max(share, 0), 1) * 100;
  const width = useFillingPercent(percent);

  return (
    <div
      role="meter"
      aria-label={row.label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-valuetext={row.figure}
      className="h-2 overflow-hidden rounded-full bg-muted"
    >
      <svg className="block size-full" aria-hidden="true">
        <motion.rect
          data-slot="envelope-bar-fill"
          x="0"
          y="0"
          width={width}
          height="100%"
          className="fill-primary"
        />
      </svg>
    </div>
  );
}

/** What counts, not known: the bar's track alone, dashed, which no screen reader reads as a value. */
function UnknownBar() {
  return (
    <div
      aria-hidden="true"
      data-slot="envelope-bar-unknown"
      className="h-2 rounded-full border border-dashed"
    />
  );
}

/** A row's bar: filled to its share, empty when what it measures is unknown, none without one. */
function RowBar({ row }: { row: GaugeRow }) {
  if (row.share === null) {
    return null;
  }

  if (row.share === "unknown") {
    return <UnknownBar />;
  }

  return <Bar row={row} share={row.share} />;
}

/** One row with its bar; `apart`, a rule above it: the second bar never reads as the first's. */
function Gauge({ slot, row, apart }: { slot: string; row: GaugeRow; apart: boolean }) {
  return (
    <div data-slot={slot} className={cn("flex flex-col gap-1.5", apart && "border-t pt-4")}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{row.label}</span>
        <span className="text-end font-medium tabular-nums text-foreground">{row.figure}</span>
      </div>
      <RowBar row={row} />
      <p className="text-xs text-muted-foreground">{row.line}</p>
    </div>
  );
}

/**
 * An account's tax envelope (#253; docs/wireframes, screen 4, "Envelope rules"): its name, then
 * what counts against its cap (the money paid in, or the balance) against the cap with a bar and
 * the room left, then its key date with a bar of the time gone since the opening and the time
 * left, and last what the envelope implies. A row without its object goes: with no cap, what
 * counts shows without a bar; with no key date, its row is not drawn. What counts unknown (an
 * investment account kept by its balance that no transfer is paired to) says so beside the cap,
 * over an empty dashed bar, and that the room left is unknown; known since a day only (its
 * deposits before its first transfer may be missing, #397), the room left is at most what it says,
 * and the line says since when. The two rows stand apart, a rule between them (#399): the key
 * date's bar, the time gone, never reads as the cap's.
 *
 * Motion: each bar fills from zero when the block appears, in 200 ms, ease-out, and moves to a new
 * value the same way; cut under reduced motion (the bars are drawn at their value at once).
 */
export function EnvelopeRules(props: EnvelopeRulesProps) {
  const messages = useUiMessages().envelopes;
  const locale = usePageLanguage();
  const written = (value: Money) => formatMoney(value, { locale, whole: true });
  const capRow = capRowOf(messages, written, props);
  const keyRow = keyRowOf(messages, props);

  return (
    <div data-slot="envelope-rules" className="flex flex-col gap-4">
      <p className="text-lg font-semibold text-foreground">{props.name}</p>
      {capRow === null ? null : <Gauge slot="envelope-cap" row={capRow} apart={false} />}
      {keyRow === null ? null : (
        <Gauge slot="envelope-key-date" row={keyRow} apart={capRow !== null} />
      )}
      <p className="border-t pt-3 text-sm text-foreground">{messages.implies[props.envelope]}</p>
    </div>
  );
}

/** `EnvelopeRules` on its way: the name, two rows with their bars, the sentence. */
export function EnvelopeRulesSkeleton() {
  return (
    <SkeletonFrame>
      <div className="flex flex-col gap-4">
        <div className="flex h-7 items-center">
          <Skeleton className="h-5 w-24" />
        </div>
        {Array.from({ length: 2 }, (_, row) => (
          <div key={row} className="flex flex-col gap-1.5">
            <div className="flex h-5 items-center justify-between gap-3">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
            <div className="flex h-4 items-center">
              <Skeleton className="h-3 w-40" />
            </div>
          </div>
        ))}
        <div className="flex h-8 items-end border-t">
          <Skeleton className="h-3.5 w-full" />
        </div>
      </div>
    </SkeletonFrame>
  );
}
