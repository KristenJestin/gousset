import { RECEIPT_TYPES } from "@gousset/core/attachments";
import type { ReceiptLimits } from "@gousset/core/attachments";
import { Option, Schema } from "effect";

// A line's receipts (#217) as the routes take and give them (`routes/api/lines/$lineId/receipts.ts`,
// `routes/api/receipts/$receiptId.ts`, `routes/api/subjects/$subjectId/receipts.ts`): the upload's
// answer, its refusals' codes, and the addresses, for the pages to call.

/** Where a line's receipt is uploaded: the body is the file's bytes, `name` its name. */
export const receiptUploadPath = (lineId: string, fileName: string) =>
  `/api/lines/${encodeURIComponent(lineId)}/receipts?${new URLSearchParams({ name: fileName }).toString()}`;

/** Where a receipt is downloaded. */
export const receiptPath = (receiptId: string) => `/api/receipts/${encodeURIComponent(receiptId)}`;

/** Where a subject's receipts are downloaded, in one zip. */
export const subjectReceiptsPath = (subjectId: string) =>
  `/api/subjects/${encodeURIComponent(subjectId)}/receipts`;

/**
 * Why a receipt's route refused, as a code the page translates (`i18n/receipts.ts`):
 * `RECEIPT_TOO_LARGE` comes with the file's size when known and the limit, both in bytes;
 * `RECEIPT_TYPE` with the kinds the installation takes. `LINE_FROM_BALANCE`: a noted balance's
 * movement takes no receipt (#347). `RECEIPT_QUOTA` (#394): the user keeps as many receipts, or as
 * many bytes, as is allowed: `kind` says which, `limit` the limit, a count or bytes.
 */
export type ReceiptRefusalCode =
  | "SIGN_IN_REQUIRED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "UPLOAD_FAILED"
  | "LINE_NOT_FOUND"
  | "LINE_FROM_BALANCE"
  | "SUBJECT_NOT_FOUND"
  | "RECEIPT_NOT_FOUND"
  | "RECEIPT_EMPTY"
  | "RECEIPT_TOO_LARGE"
  | "RECEIPT_TYPE"
  | "RECEIPT_QUOTA"
  | "RECEIPT_UNAVAILABLE";

const ReceiptType = Schema.Literals(RECEIPT_TYPES);

/** A refusal, as the routes answer it in JSON. */
export const ReceiptRefusal = Schema.Struct({
  refused: Schema.Literals([
    "SIGN_IN_REQUIRED",
    "PASSWORD_CHANGE_REQUIRED",
    "UPLOAD_FAILED",
    "LINE_NOT_FOUND",
    "LINE_FROM_BALANCE",
    "SUBJECT_NOT_FOUND",
    "RECEIPT_NOT_FOUND",
    "RECEIPT_EMPTY",
    "RECEIPT_TOO_LARGE",
    "RECEIPT_TYPE",
    "RECEIPT_QUOTA",
    "RECEIPT_UNAVAILABLE",
  ]),
  bytes: Schema.optional(Schema.NullOr(Schema.Number)),
  limit: Schema.optional(Schema.Number),
  allowed: Schema.optional(Schema.Array(ReceiptType)),
  kind: Schema.optional(Schema.Literals(["count", "bytes"])),
});

export type ReceiptRefusal = typeof ReceiptRefusal.Type;

/** A receipt kept, as the upload answers it. */
export const UploadedReceipt = Schema.Struct({
  receipt: Schema.Struct({
    id: Schema.String,
    lineId: Schema.String,
    fileName: Schema.String,
    mediaType: Schema.String,
    size: Schema.Number,
    createdAt: Schema.String,
  }),
});

export const ReceiptUploadAnswer = Schema.Union([UploadedReceipt, ReceiptRefusal]);

export type ReceiptUploadAnswer = typeof ReceiptUploadAnswer.Type;

const decodeAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(ReceiptUploadAnswer));

/** The statuses a refusal comes with, its code in JSON; any other failure says nothing readable. */
const REFUSAL_STATUSES = new Set([401, 403, 404, 413, 415, 422, 503]);

const answerOf = (body: string): ReceiptUploadAnswer =>
  Option.getOrElse(decodeAnswer(body), () => ({ refused: "UPLOAD_FAILED" as const }));

/** A refusal's code, read from its JSON; a proxy's page or a crash says nothing the page reads. */
async function refusalOf(refused: Response): Promise<ReceiptUploadAnswer> {
  return REFUSAL_STATUSES.has(refused.status)
    ? answerOf(await refused.text())
    : { refused: "UPLOAD_FAILED" };
}

/**
 * Attaches `file` to the line `lineId`. A file over the installation's limit is refused here, before
 * a byte is sent; the server refuses it again, and reads its bytes for its kind.
 */
export async function uploadReceipt(
  file: File,
  lineId: string,
  limits: ReceiptLimits,
): Promise<ReceiptUploadAnswer> {
  if (file.size > limits.maxBytes) {
    return { refused: "RECEIPT_TOO_LARGE", bytes: file.size, limit: limits.maxBytes };
  }

  try {
    const response = await fetch(receiptUploadPath(lineId, file.name), {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: file,
    });

    if (!response.ok) {
      return await refusalOf(response);
    }

    return answerOf(await response.text());
  } catch {
    return { refused: "UPLOAD_FAILED" };
  }
}
