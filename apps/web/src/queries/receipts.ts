import { queryOptions } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import {
  getExportReceipts,
  getReceiptLimits,
  getReceiptRoom,
  getSubjectReceipts,
} from "@/functions/receipts";

import { lineKeys } from "./line-keys";
import { subjectKeys } from "./subject-keys";

/** The receipts' queries (#217): the installation's limits, and a subject's receipts. */
export const receiptQueries = {
  /** What a receipt may be, the same for the whole session. */
  limits: () =>
    queryOptions({
      queryKey: ["receipts", "limits"] as const,
      queryFn: () => getReceiptLimits(),
      staleTime: Number.POSITIVE_INFINITY,
    }),
  /** What the user may still attach (#394): read again once a receipt is attached or deleted. */
  room: () =>
    queryOptions({
      queryKey: ["receipts", "room"] as const,
      queryFn: () => getReceiptRoom(),
    }),
  /** Whether the export leaves the receipts' files out, past what a zip holds. */
  inExport: () =>
    queryOptions({
      queryKey: ["receipts", "export"] as const,
      queryFn: () => getExportReceipts(),
    }),
  /** Every receipt of a subject's lines; one the user does not have comes back as a refusal. */
  ofSubject: (subjectId: string) =>
    queryOptions({
      queryKey: subjectKeys.receipts(subjectId),
      queryFn: () => getSubjectReceipts({ data: { subjectId } }),
    }),
};

/**
 * After a receipt is attached or deleted: its line's detail lists it, and every subject's page its
 * lines' (a line's subjects are read on the server, so all of them), and the export may leave their
 * files out, or no longer.
 */
export async function invalidateReceipts(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: lineKeys.all }),
    queryClient.invalidateQueries({ queryKey: subjectKeys.all }),
    queryClient.invalidateQueries({ queryKey: receiptQueries.inExport().queryKey }),
    queryClient.invalidateQueries({ queryKey: receiptQueries.room().queryKey }),
  ]);
}
