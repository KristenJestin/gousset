import { Schema } from "effect";

import { RECEIPT_TYPES } from "./media";

// Why a receipt is refused (#217). Each names what a page and the MCP door need to say what to do,
// and nothing of the file: no name, no content.

/**
 * The file is larger than the installation takes: `bytes` its size when known (a body that kept
 * coming past the limit is cut there, its size never read), `limit` the limit, both in bytes.
 */
export class ReceiptTooLarge extends Schema.TaggedError<ReceiptTooLarge>()("ReceiptTooLarge", {
  bytes: Schema.NullOr(Schema.Number),
  limit: Schema.Number,
}) {}

/** The file's first bytes are none of the kinds the installation takes, `allowed`. */
export class ReceiptTypeRefused extends Schema.TaggedError<ReceiptTypeRefused>()(
  "ReceiptTypeRefused",
  { allowed: Schema.Array(Schema.Literals(RECEIPT_TYPES)) },
) {}

/**
 * A zip of receipts, a subject's or the whole export, would pass what a zip holds (`zip-stream.ts`:
 * 65,534 files, or 4 GiB): refused before it is written, never a corrupt archive.
 */
export class ZipTooLarge extends Schema.TaggedError<ZipTooLarge>()("ZipTooLarge", {}) {}

/**
 * The user keeps as many receipts, or as many bytes of them, as the installation allows (#394):
 * `kind` the one that is passed, `limit` its limit, a count or bytes. Refused, keeping nothing; the
 * receipts already kept stay, and deleting one makes room.
 */
export class ReceiptQuotaReached extends Schema.TaggedError<ReceiptQuotaReached>()(
  "ReceiptQuotaReached",
  { kind: Schema.Literals(["count", "bytes"]), limit: Schema.Number },
) {}

/** The file is empty. */
export class ReceiptEmpty extends Schema.TaggedError<ReceiptEmpty>()("ReceiptEmpty", {}) {}

/**
 * The line is a noted balance's movement (#347), which Gousset makes again with its balances and
 * deletes with them: it takes no receipt, which would go with it unsaid.
 */
export class ReceiptOnMovement extends Schema.TaggedError<ReceiptOnMovement>()(
  "ReceiptOnMovement",
  { lineId: Schema.String },
) {}

/** A receipt on a noted balance's movement line, as a refusal names it: the line's day, `bookedOn`. */
export const MovementReceipt = Schema.Struct({
  id: Schema.String,
  fileName: Schema.String,
  bookedOn: Schema.String,
});

export type MovementReceipt = typeof MovementReceipt.Type;

/**
 * A write would delete noted balances' movement lines that hold receipts, and the receipts with them
 * (#347): removing the balance, or keeping the account by its lines. Refused until the user deletes
 * them; `receipts` names them, the first attached first. Only a receipt attached before #347 can be
 * on a movement.
 */
export class MovementHoldsReceipts extends Schema.TaggedError<MovementHoldsReceipts>()(
  "MovementHoldsReceipts",
  { accountId: Schema.String, receipts: Schema.Array(MovementReceipt) },
) {}

/** No receipt of the user's has this id. */
export class ReceiptNotFound extends Schema.TaggedError<ReceiptNotFound>()("ReceiptNotFound", {
  receiptId: Schema.String,
}) {}

/**
 * The receipts' directory could not be written or read (a full disk, a volume not mounted, a file
 * gone from it): what the system said, as its code alone (`ENOSPC`, `ENOENT`), never a path.
 */
export class ReceiptStorageFailed extends Schema.TaggedError<ReceiptStorageFailed>()(
  "ReceiptStorageFailed",
  { code: Schema.String },
) {}
