import type { SubjectDetail, SubjectList, SubjectSaved } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { SubjectEditor } from "@gousset/ui/components/subject-editor";
import type {
  SubjectDraft,
  SubjectEditorErrors,
  SubjectPastView,
} from "@gousset/ui/components/subject-editor";
import { usePageLanguage } from "@gousset/ui/hooks/use-page-language";
import { formatMoney } from "@gousset/ui/lib/money";
import { notify } from "@gousset/ui/lib/notify";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { createSubject, editSubject } from "@/functions/subjects";
import type { getSubjectMerchantsPreview } from "@/functions/subjects";
import { subjectRefusalMessage } from "@/i18n/messages";
import { pathsOf } from "@/lib/subjects";
import { accountQueries } from "@/queries/accounts";
import { merchantQueries } from "@/queries/merchants";
import { invalidateSubjects, subjectQueries } from "@/queries/subjects";

/** A call that failed outright, as a refusal the sheet can say. */
const FAILED = { ok: false as const, code: "UNKNOWN", limit: null };

/** A failed call answers a refusal: the React Compiler has no `try` to handle in a component. */
function answerOf<Answer>(call: Promise<Answer>): Promise<Answer | typeof FAILED> {
  return call.then(
    (answer) => answer,
    () => FAILED,
  );
}

/** The field a refusal is said under, by its code; the form's foot for the others. */
function fieldOf(code: string): keyof SubjectEditorErrors {
  switch (code) {
    case "SUBJECT_NAME":
    case "SUBJECT_NAME_TAKEN":
      return "name";
    case "SUBJECT_PARENT_MISSING":
    case "SUBJECT_PARENT_ARCHIVED":
    case "SUBJECT_CYCLE":
      return "parent";
    case "SUBJECT_VALUE":
      return "value";
    case "SUBJECT_LOAN":
      return "loan";
    case "SUBJECT_ACCOUNT":
      return "accounts";
    case "SUBJECT_DATES":
      return "dates";
    case "SUBJECT_PAYBACK":
      return "payback";
    case "SUBJECT_PAYBACK_LINES":
      return "paybackOff";
    // An edit refuses an archived subject only for a merchant added to it.
    case "SUBJECT_ARCHIVED":
    case "MERCHANT_NOT_FOUND":
    case "TOO_MANY_RULES":
      return "merchants";
    default:
      return "form";
  }
}

/** A refusal, under the field it is about. */
function errorsOf(code: string, limit: number | null): SubjectEditorErrors {
  const errors: SubjectEditorErrors = {};

  errors[fieldOf(code)] = subjectRefusalMessage(code, limit);

  return errors;
}

/** The draft a subject's sheet opens with: the subject as it is, or a new one in `currency`. */
function draftOf(subject: SubjectDetail | null, currency: string): SubjectDraft {
  if (subject === null) {
    return {
      name: "",
      parentId: null,
      hasValue: false,
      valueMinor: null,
      valueCurrency: currency,
      loanAccountIds: [],
      hasDates: false,
      startsOn: null,
      endsOn: null,
      accountIds: [],
      merchantIds: [],
      // The user names the merchants: their past expenses are theirs too (docs/wireframes, 8).
      attachPast: true,
      archived: false,
      hasPayback: false,
      paybackFrom: "",
      paybackAskedOn: null,
      paybackSettledOn: null,
    };
  }

  return {
    name: subject.name,
    parentId: subject.parentId,
    hasValue: subject.value !== null || subject.loans.length > 0,
    valueMinor: subject.value?.minor ?? null,
    valueCurrency: subject.value?.currency ?? currency,
    loanAccountIds: subject.loans.map((loan) => loan.id),
    hasDates: subject.startsOn !== null,
    startsOn: subject.startsOn,
    endsOn: subject.endsOn,
    accountIds: subject.accounts.map((account) => account.id),
    merchantIds: subject.merchants.map((merchant) => merchant.id),
    attachPast: true,
    archived: subject.archived,
    hasPayback: subject.payback !== null,
    paybackFrom: subject.payback?.from ?? "",
    paybackAskedOn: subject.payback?.askedOn ?? null,
    paybackSettledOn: subject.payback?.settledOn ?? null,
  };
}

/**
 * What the sheet sends: what an option left unticked holds is sent as none ("paid back" unticked
 * clears who pays it back and both its days). The past is attached
 * only when a merchant is added to those it `had` and the draft is not archived, where the sheet
 * offers it.
 */
function inputOf(draft: SubjectDraft, had: ReadonlySet<string>) {
  const valued = draft.hasValue && draft.valueMinor !== null;

  return {
    name: draft.name,
    parentId: draft.parentId,
    valueMinor: valued ? draft.valueMinor : null,
    valueCurrency: valued ? draft.valueCurrency : null,
    loanAccountIds: draft.hasValue ? [...draft.loanAccountIds] : [],
    startsOn: draft.hasDates ? draft.startsOn : null,
    endsOn: draft.hasDates ? draft.endsOn : null,
    accountIds: [...draft.accountIds],
    merchantIds: [...draft.merchantIds],
    attachPast: draft.attachPast && !draft.archived && draft.merchantIds.some((id) => !had.has(id)),
    paybackFrom: draft.hasPayback ? draft.paybackFrom : null,
    paybackAskedOn: draft.hasPayback ? draft.paybackAskedOn : null,
    paybackSettledOn: draft.hasPayback ? draft.paybackSettledOn : null,
  };
}

export type SubjectSheetProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The subject to edit, as its page read it; none for a new one. */
  subject: SubjectDetail | null;
  /** Every subject of the user's, in tree order: the open ones may hold it. */
  subjects: SubjectList["subjects"];
  /** The user's currency: a value's, unless another is chosen. */
  currency: string;
  /** Once accepted, as the sheet closes. */
  onSaved?: (saved: SubjectSaved) => void;
  /** Where focus goes once it closes, before what opened it (`Sheet`'s `finalFocus`). */
  finalFocus?: string;
  /** Today, an ISO day: what "Mark as paid back" proposes. */
  today?: string;
};

/**
 * A subject in its side sheet (#37; docs/wireframes, screen 8): a new one, or one of the user's to
 * change. It offers the subjects it may go inside (a cycle is the server's to refuse, under
 * "Inside"), the loan accounts, the accounts and the merchants; once a merchant is added, the past
 * expenses saving attaches are read: every merchant's the subject has not yet, a declined pair
 * aside. A refusal is said under its field; once accepted, the sheet closes and every subjects query
 * is read again.
 */
export function SubjectSheet({
  open,
  onOpenChange,
  subject,
  subjects,
  currency,
  onSaved,
  finalFocus,
  today,
}: SubjectSheetProps) {
  const queryClient = useQueryClient();
  const locale = usePageLanguage();
  const [initial] = useState(() => draftOf(subject, currency));
  const [merchantIds, setMerchantIds] = useState(initial.merchantIds);
  const [archived, setArchived] = useState(initial.archived);
  const [errors, setErrors] = useState<SubjectEditorErrors>({});
  const { data: accounts } = useQuery(accountQueries.list());
  const { data: merchants = [] } = useQuery(merchantQueries.choices());
  // A merchant added offers the past: saved, every merchant's is attached, those it had too. An
  // archived draft takes none: the past is offered once it is unticked.
  const had = new Set(initial.merchantIds);
  const adding = !archived && merchantIds.some((id) => !had.has(id));
  const preview = useQuery(subjectQueries.preview(adding ? merchantIds : [], subject?.id ?? null));

  const openAccounts = accounts?.groups.flatMap((group) => group.accounts) ?? [];
  // Its loans and linked accounts (#295): one closed since stays offered, to be unticked.
  const linked = [...(subject?.loans ?? []), ...(subject?.accounts ?? [])];
  const stillOpen = new Set(openAccounts.map((account) => account.id));

  // The accounts it may be linked to: the open ones, and those it has already.
  const offered = [
    ...openAccounts.map((account) => ({ id: account.id, name: account.name, kind: account.kind })),
    ...linked.flatMap((account) =>
      stillOpen.has(account.id) ? [] : [{ id: account.id, name: account.name, kind: account.kind }],
    ),
  ];

  const loans = offered.flatMap((account) =>
    account.kind === "loan" ? [{ id: account.id, name: account.name }] : [],
  );

  // A payment intermediary is never who was paid (#30): none is offered, but its own stay.
  const payees = new Set(merchants.flatMap((choice) => (choice.intermediary ? [] : [choice.id])));

  const offeredMerchants = [
    ...merchants.flatMap((choice) =>
      choice.intermediary ? [] : [{ id: choice.id, name: choice.name }],
    ),
    ...(subject?.merchants ?? []).filter((own) => !payees.has(own.id)),
  ];

  // It may go inside any open subject but itself; one of its own is the server's to refuse. Its
  // parent stays offered, archived since.
  const paths = pathsOf(subjects);

  const parents = subjects.flatMap((each) =>
    each.id === subject?.id || (each.archived && each.id !== subject?.parentId)
      ? []
      : [{ id: each.id, name: paths.get(each.id) ?? each.name }],
  );

  const past: SubjectPastView = archived
    ? { state: "archived" }
    : pastOf(adding, preview.data, locale);

  async function save(draft: SubjectDraft) {
    const input = inputOf(draft, had);

    const answer = await answerOf(
      subject === null
        ? createSubject({ data: input })
        : editSubject({ data: { subjectId: subject.id, ...input, archived: draft.archived } }),
    );

    if (!answer.ok) {
      setErrors(errorsOf(answer.code, answer.limit));

      return;
    }

    setErrors({});
    await invalidateSubjects(queryClient);
    notify.saved({
      description: (subject === null ? m.subjectsCreated : m.subjectsSaved)({
        name: answer.subject.name,
      }),
    });
    onOpenChange(false);
    onSaved?.(answer.subject);
  }

  return (
    <SubjectEditor
      open={open}
      onOpenChange={onOpenChange}
      editing={subject?.name ?? null}
      initial={initial}
      parents={parents}
      loans={loans}
      accounts={offered.map(({ id, name }) => ({ id, name }))}
      merchants={offeredMerchants}
      past={past}
      errors={errors}
      onDraftChange={(draft) => {
        setErrors({});
        setMerchantIds(draft.merchantIds);
        setArchived(draft.archived);
      }}
      onSave={save}
      locale={locale}
      finalFocus={finalFocus}
      today={today ?? subject?.today}
    />
  );
}

/** What the sheet says of the past expenses saving attaches, once a merchant is `adding`. */
function pastOf(
  adding: boolean,
  read: Awaited<ReturnType<typeof getSubjectMerchantsPreview>> | undefined,
  locale: string,
): SubjectPastView {
  if (!adding) {
    return { state: "none" };
  }

  if (read === undefined) {
    return { state: "loading" };
  }

  if (!read.ok) {
    return { state: "none" };
  }

  const amounts = [read.preview.total, ...read.preview.elsewhere].map((amount) =>
    formatMoney(amount, { locale }),
  );

  return {
    state: "known",
    expenses: read.preview.expenses,
    total: new Intl.ListFormat(locale, { type: "conjunction" }).format(amounts),
  };
}
