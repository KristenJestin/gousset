import type { PlannedOccurrence, PlannedPage } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { FigureBox } from "@gousset/ui/components/account-figures";
import { Block, Page, ScreenBlock } from "@gousset/ui/components/app-shell";
import { Button } from "@gousset/ui/components/button";
import { Chip } from "@gousset/ui/components/chip";
import { DatePicker } from "@gousset/ui/components/date-picker";
import { AlertDialog, Dialog } from "@gousset/ui/components/dialog";
import { EmptyState } from "@gousset/ui/components/empty-state";
import { IconButton } from "@gousset/ui/components/icon-button";
import { Menu, MenuItem } from "@gousset/ui/components/menu";
import { PlannedAmounts } from "@gousset/ui/components/planned-amounts";
import { PlannedOccurrences } from "@gousset/ui/components/planned-occurrences";
import type {
  PlannedOccurrenceAction,
  PlannedOccurrenceRow,
} from "@gousset/ui/components/planned-occurrences";
import { Select } from "@gousset/ui/components/select";
import { StatusMessage } from "@gousset/ui/components/status-message";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { formatMoney } from "@gousset/ui/lib/money";
import { notify } from "@gousset/ui/lib/notify";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { PlannedSheet } from "@/components/planned-sheet";
import {
  deletePlanned,
  endPlanned,
  getPlannedDeletion,
  linkPlanned,
  pausePlanned,
  resumePlanned,
  skipPlanned,
  unlinkPlanned,
} from "@/functions/planned";
import type { PlannedRefusalCode } from "@/functions/planned";
import { shortDay } from "@/lib/account-day";
import { categoryPath } from "@/lib/categories";
import { merchantAvatar } from "@/lib/merchant-logo";
import { amountWords, deletionWords, gapWords, rhythmWords, stateWords } from "@/lib/planned-words";
import { whileBusy } from "@/lib/while-busy";
import { invalidatePlanned, plannedQueries } from "@/queries/planned";
import { plannedKeys } from "@/queries/planned-keys";

/** An answer of the server, or a failure of the call itself. */
type Answer = { ok: true } | { ok: false; code: PlannedRefusalCode | "UNKNOWN" };

const UNKNOWN = { ok: false as const, code: "UNKNOWN" as const };

/** Waits for an action, whatever its outcome: a button stays busy until then. */
async function settled(action: Promise<boolean>): Promise<void> {
  await action;
}

/** A refusal of an action on the page, in its words; none for a failure of the server. */
function actionRefusal(code: PlannedRefusalCode | "UNKNOWN"): string | undefined {
  switch (code) {
    case "ended":
      return m.plannedRefusalEnded();
    case "paused":
      return m.plannedRefusalPaused();
    case "not_paused":
      return m.plannedRefusalNotPaused();
    case "day":
      return m.plannedRefusalDay();
    case "line":
      return m.plannedRefusalLine();
    case "line_taken":
      return m.plannedRefusalLineTaken();
    case "occurrence_paid":
      return m.plannedRefusalOccurrencePaid();
    case "not_paid":
    case "no_occurrence":
      return m.plannedRefusalOccurrenceGone();
    case "NOT_FOUND":
      return m.plannedRefusalGone();
    case "UNKNOWN":
      return undefined;
    default:
      return m.plannedRefusalOther();
  }
}

/**
 * A planned payment's page (#282; docs/wireframes, screen 15): its name and what it is (kind,
 * account, category, and who pays or is paid, by logo or initials, or the label it matches, #484),
 * its own actions alone (Edit opens the sheet of screen 13; Pause or Resume act
 * at once; End asks its day in a dialog), four figures (the amount, the rhythm and its span, the next
 * occurrence, what was paid this year), its amounts with the day each took effect when it changed
 * from a day (#449), then its occurrences, the next three to come on top, each
 * with its state, the line that paid it, its amount and what can be done with it: Skip one to come
 * or late, Link a line to a late one (a dialog of the account's lines near its day), Unlink a paid
 * one, Take back a skip. A "More" menu holds Delete (#531), for any payment, active, paused or
 * ended: its confirmation says how many linked lines it frees (they stay as they are), and the page
 * gives way to the list, which no longer has it. No way back: "Planned" stays current in the
 * navigation.
 *
 * Motion: none of its own. The screen fades in as any screen does (200 ms); the sheet slides in from
 * its edge (300 ms) and out (200 ms); the dialogs fade and grow from 96 % (200 ms) and leave in
 * 150 ms; an action's button is busy while it is sent; the menu fades and grows out of its button in
 * 150 ms; once deleted, the page gives way to the list as any screen does (200 ms fade); each cut
 * under reduced motion.
 */
export const Route = createFileRoute("/_authed/planned/$plannedId")({
  loader: async ({ context: { queryClient }, params }) => {
    await queryClient.ensureQueryData(plannedQueries.detail(params.plannedId));
  },
  component: PlannedPaymentPage,
});

function PlannedPaymentPage() {
  const { plannedId } = Route.useParams();
  const { data } = useSuspenseQuery(plannedQueries.detail(plannedId));

  if (!data.ok) {
    return (
      <Page title={m.plannedTitle()}>
        <ScreenBlock>
          <EmptyState icon="planned" title={m.plannedGoneTitle()} description={m.plannedGone()} />
        </ScreenBlock>
      </Page>
    );
  }

  return <Shown page={data.page} />;
}

/** What a dialog of the page is open on. */
type Opened =
  | { readonly kind: "end"; readonly key: number }
  | { readonly kind: "link"; readonly key: number; readonly occurrence: PlannedOccurrence };

/** What an occurrence's state says besides: the gap of a changed one, nothing matched a late one. */
function noteOf(occurrence: PlannedOccurrence, locale: string): string | undefined {
  switch (occurrence.state) {
    case "changed":
      return gapWords(occurrence, locale);
    case "late":
      return m.plannedNothingMatched();
    default:
      return undefined;
  }
}

function Shown({ page }: { page: PlannedPage }) {
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const { payment } = page;
  const day = (value: string) => shortDay(value, locale, page.today);
  const navigate = useNavigate();
  const [sheet, setSheet] = useState({ key: 0, open: false });

  const [deletion, setDeletion] = useState<{ open: boolean; lines: number }>({
    open: false,
    lines: 0,
  });

  const [dialog, setDialog] = useState<{ opened: Opened | null; open: boolean }>({
    opened: null,
    open: false,
  });

  const ended = payment.endedOn !== null;
  const paused = payment.pausedSince !== null;

  /** Runs an action, says its refusal, and reads the planned payments again. */
  async function act(call: Promise<Answer>, done: string): Promise<boolean> {
    const answer = await call.catch(() => UNKNOWN);

    if (!answer.ok) {
      notify.failed({ description: actionRefusal(answer.code) });
      await invalidatePlanned(queryClient);

      return false;
    }

    notify.saved({ description: done });
    await invalidatePlanned(queryClient);

    return true;
  }

  // What it frees is read first, so that the question names it.
  async function handleAskDelete() {
    const answer = await getPlannedDeletion({ data: { plannedId: payment.id } }).catch(
      () => UNKNOWN,
    );

    if (!answer.ok) {
      notify.failed({ description: actionRefusal(answer.code) });

      return;
    }

    setDeletion({ open: true, lines: answer.lines });
  }

  async function handleDelete() {
    const answer = await deletePlanned({ data: { plannedId: payment.id } }).catch(() => UNKNOWN);

    if (!answer.ok) {
      notify.failed({ description: actionRefusal(answer.code) });
      await invalidatePlanned(queryClient);

      return;
    }

    await navigate({ to: "/planned" });
    // Gone: its page is never read again, and the list and the lines' marks are.
    queryClient.removeQueries({ queryKey: plannedKeys.detail(payment.id) });
    notify.saved({ description: m.plannedDeleted({ name: payment.name }) });
    await invalidatePlanned(queryClient);
  }

  const where = (occurrence: PlannedOccurrence) => ({
    plannedId: payment.id,
    day: occurrence.occursOn,
  });

  function actionsOf(occurrence: PlannedOccurrence): Array<PlannedOccurrenceAction> {
    const on = day(occurrence.dueOn);

    const skip: PlannedOccurrenceAction = {
      label: m.plannedSkip(),
      name: m.plannedSkipNamed({ day: on }),
      onSelect: () =>
        settled(
          act(
            skipPlanned({ data: { ...where(occurrence), skip: true } }),
            m.plannedSkipped({ day: on }),
          ),
        ),
    };

    switch (occurrence.state) {
      case "to_come":
        return [skip];
      case "late":
        return [
          {
            label: m.plannedLink(),
            name: m.plannedLinkNamed({ day: on }),
            onSelect: () =>
              setDialog({
                opened: { kind: "link", key: (dialog.opened?.key ?? 0) + 1, occurrence },
                open: true,
              }),
          },
          skip,
        ];
      case "paid":
      case "changed":
        return [
          {
            label: m.plannedUnlink(),
            name: m.plannedUnlinkNamed({ day: on }),
            onSelect: () =>
              settled(
                act(unlinkPlanned({ data: where(occurrence) }), m.plannedUnlinked({ day: on })),
              ),
          },
        ];
      case "skipped":
        return [
          {
            label: m.plannedTakeBack(),
            name: m.plannedTakeBackNamed({ day: on }),
            onSelect: () =>
              settled(
                act(
                  skipPlanned({ data: { ...where(occurrence), skip: false } }),
                  m.plannedTakenBack({ day: on }),
                ),
              ),
          },
        ];
      case "paused":
        return [];
    }
  }

  const rowOf = (occurrence: PlannedOccurrence): PlannedOccurrenceRow => {
    const line = occurrence.paidBy;

    return {
      id: occurrence.occursOn,
      day: day(occurrence.dueOn),
      state: stateWords(occurrence.state),
      note: noteOf(occurrence, locale),
      line:
        line === null ? undefined : m.plannedLineOf({ label: line.label, day: day(line.bookedOn) }),
      amount: formatMoney(line?.amount ?? occurrence.amount, { locale }),
      actions: ended && occurrence.state === "to_come" ? [] : actionsOf(occurrence),
    };
  };

  const facts = [
    payment.kind === "income" ? m.plannedIncome() : m.plannedExpense(),
    payment.account.name,
    ...(payment.category === null ? [] : [categoryPath(payment.category)]),
    // What its lines are matched on when no merchant is set (#484).
    ...(payment.merchant !== null || payment.labelPattern === null
      ? []
      : [m.plannedLabelHolding({ label: payment.labelPattern })]),
  ];

  const actions = (
    <HeaderActions
      payment={payment}
      onEdit={() => setSheet({ key: sheet.key + 1, open: true })}
      onEnd={() =>
        setDialog({ opened: { kind: "end", key: (dialog.opened?.key ?? 0) + 1 }, open: true })
      }
      onDelete={() => void handleAskDelete()}
      act={act}
    />
  );

  const { schedule } = payment;

  return (
    <Page
      title={payment.name}
      description={facts.join(" · ")}
      who={payment.merchant === null ? undefined : merchantAvatar(payment.merchant)}
      actions={actions}
    >
      {ended ? (
        <StatusMessage message={m.plannedEndedOn({ day: day(payment.endedOn ?? page.today) })} />
      ) : paused ? (
        <StatusMessage
          message={m.plannedPausedSince({ day: day(payment.pausedSince ?? page.today) })}
        />
      ) : null}
      <Figures page={page} locale={locale} day={day} />
      {payment.amounts.length > 1 ? (
        <Block title={m.plannedAmounts()}>
          <PlannedAmounts
            label={m.plannedAmounts()}
            rows={payment.amounts.map((each) => ({
              id: each.from,
              from: m.plannedAmountFromDay({ day: day(each.from) }),
              amount: amountWords({ kind: payment.kind, ...each }, locale),
            }))}
          />
        </Block>
      ) : null}
      <Block title={m.plannedOccurrences()}>
        <PlannedOccurrences
          label={m.plannedOccurrences()}
          rows={[...page.upcoming, ...page.past].map(rowOf)}
        />
      </Block>
      {sheet.key === 0 ? null : (
        <PlannedSheet
          key={sheet.key}
          open={sheet.open}
          onOpenChange={(open) => setSheet({ ...sheet, open })}
          subject={{ kind: "edit", payment }}
        />
      )}
      <AlertDialog
        open={deletion.open}
        onOpenChange={(open) => setDeletion({ ...deletion, open })}
        title={m.plannedDeleteTitle({ name: payment.name })}
        description={deletionWords(deletion.lines, locale)}
        confirmLabel={m.plannedDeleteSubmit()}
        destructive
        onConfirm={handleDelete}
      />
      {dialog.opened?.kind === "end" ? (
        <EndDialog
          key={dialog.opened.key}
          open={dialog.open}
          onOpenChange={(open) => setDialog({ ...dialog, open })}
          today={page.today}
          startsOn={schedule.startsOn}
          past={page.past.length}
          onEnd={(on) =>
            act(
              endPlanned({ data: { plannedId: payment.id, day: on } }),
              m.plannedEnded({ name: payment.name }),
            )
          }
        />
      ) : null}
      {dialog.opened?.kind === "link" ? (
        <LinkDialog
          key={dialog.opened.key}
          open={dialog.open}
          onOpenChange={(open) => setDialog({ ...dialog, open })}
          plannedId={payment.id}
          occurrence={dialog.opened.occurrence}
          day={day}
          locale={locale}
          onLink={(occurrence, lineId) =>
            act(
              linkPlanned({ data: { ...where(occurrence), lineId } }),
              m.plannedLinked({ day: day(occurrence.dueOn) }),
            )
          }
        />
      ) : null}
    </Page>
  );
}

/**
 * The page's own actions: Edit, then Pause or Resume and End while it is not ended, and the menu
 * of Delete, which any payment has.
 */
function HeaderActions({
  payment,
  onEdit,
  onEnd,
  onDelete,
  act,
}: {
  payment: PlannedPage["payment"];
  onEdit: () => void;
  onEnd: () => void;
  onDelete: () => void;
  act: (call: Promise<Answer>, done: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const where = { data: { plannedId: payment.id } };

  const more = (
    <Menu align="end" trigger={<IconButton icon="more" label={m.plannedMore()} />}>
      <MenuItem icon="delete" destructive onSelect={onDelete}>
        {m.plannedDelete()}
      </MenuItem>
    </Menu>
  );

  if (payment.endedOn !== null) {
    return (
      <>
        <Button variant="secondary" icon="edit" onClick={onEdit}>
          {m.plannedEdit()}
        </Button>
        {more}
      </>
    );
  }

  const paused = payment.pausedSince !== null;

  return (
    <>
      <Button variant="secondary" icon="edit" onClick={onEdit}>
        {m.plannedEdit()}
      </Button>
      <Button
        variant="secondary"
        loading={busy}
        onClick={() =>
          void whileBusy(setBusy, () =>
            paused
              ? act(resumePlanned(where), m.plannedResumed({ name: payment.name }))
              : act(pausePlanned(where), m.plannedPaused({ name: payment.name })),
          )
        }
      >
        {paused ? m.plannedResume() : m.plannedPause()}
      </Button>
      <Button variant="secondary" onClick={onEnd}>
        {m.plannedEnd()}
      </Button>
      {more}
    </>
  );
}

/** Four figures: the amount, the rhythm and its span, the next occurrence, what was paid this year. */
function Figures({
  page,
  locale,
  day,
}: {
  page: PlannedPage;
  locale: string;
  day: (value: string) => string;
}) {
  const { payment } = page;
  const { schedule } = payment;

  const span =
    schedule.endsOn === null
      ? m.plannedSinceNoEnd({ day: day(schedule.startsOn) })
      : m.plannedSinceUntil({ day: day(schedule.startsOn), end: day(schedule.endsOn) });

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-slot="planned-figures">
      <FigureBox label={m.plannedFigureAmount()}>
        <span className="flex items-center gap-2 font-medium tabular-nums">
          {amountWords(payment, locale)}
          {payment.tolerance.kind === "exact" ? <Chip>{m.plannedExact()}</Chip> : null}
        </span>
      </FigureBox>
      <FigureBox label={m.plannedFigureRhythm()}>
        <span className="font-medium">
          {rhythmWords({ ...schedule, endsOn: null, count: null }, locale)}
        </span>
        <span className="text-xs text-muted-foreground">{span}</span>
      </FigureBox>
      <FigureBox label={m.plannedFigureNext()}>
        <span className="font-medium tabular-nums">
          {page.next === null ? m.plannedNoNext() : day(page.next.dueOn)}
        </span>
      </FigureBox>
      <FigureBox label={m.plannedFigurePaid({ year: page.today.slice(0, 4) })}>
        <span className="font-medium tabular-nums">{formatMoney(page.year.paid, { locale })}</span>
        <span className="text-xs text-muted-foreground">
          {m.plannedPaidOf({ paid: page.year.paidCount, due: page.year.dueCount })}
        </span>
      </FigureBox>
    </div>
  );
}

/**
 * Ends a planned payment on a day, today by default, and says what stays: no occurrence after it,
 * its past ones and their lines kept; it moves to "Ended".
 */
function EndDialog({
  open,
  onOpenChange,
  today,
  startsOn,
  past,
  onEnd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  today: string;
  startsOn: string;
  past: number;
  onEnd: (day: string) => Promise<boolean>;
}) {
  const [on, setOn] = useState<string | null>(today < startsOn ? startsOn : today);
  const [busy, setBusy] = useState(false);

  async function send() {
    if (on === null) {
      return;
    }

    if (await whileBusy(setBusy, () => onEnd(on))) {
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      title={m.plannedEndTitle()}
      description={m.plannedEndDescription({ past })}
      open={open}
      onOpenChange={onOpenChange}
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      actions={
        <Button type="submit" loading={busy}>
          {m.plannedEndSubmit()}
        </Button>
      }
    >
      <DatePicker
        label={m.plannedEndsOn()}
        value={on}
        min={startsOn}
        onValueChange={setOn}
        required
      />
    </Dialog>
  );
}

/**
 * Links a line by hand to a late occurrence: the account's lines near its day that may pay it, the
 * nearest first, to choose from.
 */
function LinkDialog({
  open,
  onOpenChange,
  plannedId,
  occurrence,
  day,
  locale,
  onLink,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plannedId: string;
  occurrence: PlannedOccurrence;
  day: (value: string) => string;
  locale: string;
  onLink: (occurrence: PlannedOccurrence, lineId: string) => Promise<boolean>;
}) {
  const lines = useQuery(plannedQueries.linkable(plannedId, occurrence.occursOn));
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offered = lines.data?.ok === true ? lines.data.lines : [];

  async function send() {
    if (chosen === null) {
      return;
    }

    if (await whileBusy(setBusy, () => onLink(occurrence, chosen))) {
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      title={m.plannedLinkTitle({ day: day(occurrence.dueOn) })}
      description={
        lines.isPending
          ? m.plannedLinkLoading()
          : offered.length === 0
            ? m.plannedLinkNone()
            : m.plannedLinkDescription()
      }
      open={open}
      onOpenChange={onOpenChange}
      sending={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      actions={
        <Button type="submit" loading={busy} disabled={chosen === null}>
          {m.plannedLinkSubmit()}
        </Button>
      }
    >
      {offered.length === 0 ? null : (
        <Select
          label={m.plannedLinkLine()}
          items={offered.map((line) => ({
            value: line.id,
            label: m.plannedLinkOption({
              day: day(line.bookedOn),
              label: line.label,
              amount: formatMoney(line.amount, { locale }),
            }),
          }))}
          value={chosen}
          onValueChange={setChosen}
          required
        />
      )}
    </Dialog>
  );
}
