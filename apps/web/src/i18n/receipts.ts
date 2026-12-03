import {
  MEDIA_TYPES,
  MEGABYTE,
  RECEIPT_TYPES,
  TYPE_NAMES,
  megabytes,
} from "@gousset/core/attachments";
import type { ReceiptLimits, ReceiptUsage } from "@gousset/core/attachments";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";

import type { ReceiptRefusal } from "../lib/receipts";
import { errorMessage } from "./messages";

const lists = {
  en: new Intl.ListFormat("en", { type: "conjunction" }),
  fr: new Intl.ListFormat("fr", { type: "conjunction" }),
} satisfies { [Language in Locale]: Intl.ListFormat };

const sizes = {
  en: new Intl.NumberFormat("en", { maximumFractionDigits: 1 }),
  fr: new Intl.NumberFormat("fr", { maximumFractionDigits: 1 }),
} satisfies { [Language in Locale]: Intl.NumberFormat };

/** "PDF, JPEG, PNG, and HEIC", in the interface's language. */
const typesText = (types: ReadonlyArray<keyof typeof TYPE_NAMES>) =>
  lists[getLocale()].format(types.map((type) => TYPE_NAMES[type]));

/** A size in megabytes, as the interface writes numbers: "63", "50.1" or "50,1". */
const megabytesText = (bytes: number) => sizes[getLocale()].format(megabytes(bytes));

/** What the installation takes, as the attach dialog says it: "PDF and PNG, 50 MB at most." */
export const receiptHint = (limits: ReceiptLimits) =>
  m.receiptsHint({ types: typesText(limits.types), limit: megabytesText(limits.maxBytes) });

/**
 * What a user may still attach (#394), in one line: "Receipts left: 1,998, space left: 1,900 MB.",
 * or that there is none. The size is rounded down to a tenth, never more than is left.
 */
export function receiptRoom(room: ReceiptUsage): string {
  if (room.count === 0 || room.bytes === 0) {
    return m.receiptsRoomNone();
  }

  return m.receiptsRoom({
    count: sizes[getLocale()].format(room.count),
    size: sizes[getLocale()].format(Math.floor((room.bytes / MEGABYTE) * 10) / 10),
  });
}

/** A kilobyte, as a file manager shows it: a thousand bytes, as `MEGABYTE` is a million. */
const KILOBYTE = 1000;

/**
 * What a receipt is, under its name: "PDF · 1.2 MB"; under a megabyte in kilobytes, "PNG · 240
 * KB", 1 KB at least, never "0 MB".
 */
export function receiptSize(receipt: { readonly mediaType: string; readonly size: number }) {
  const found = RECEIPT_TYPES.find((each) => MEDIA_TYPES[each] === receipt.mediaType);
  const type = found === undefined ? receipt.mediaType : TYPE_NAMES[found];

  return receipt.size < MEGABYTE
    ? m.receiptsSizeKilobytes({
        type,
        size: sizes[getLocale()].format(Math.max(1, Math.round(receipt.size / KILOBYTE))),
      })
    : m.receiptsSize({ type, size: megabytesText(receipt.size) });
}

/** The receipts' kinds, as a file picker filters them (`<input accept>`). */
const EXTENSIONS = {
  pdf: ".pdf,application/pdf",
  jpeg: ".jpg,.jpeg,image/jpeg",
  png: ".png,image/png",
  heic: ".heic,image/heic",
} satisfies { [Type in (typeof RECEIPT_TYPES)[number]]: string };

/** What the file picker offers, for the kinds the installation takes. */
export const receiptAccept = (limits: ReceiptLimits) =>
  limits.types.map((type) => EXTENSIONS[type]).join(",");

/** Why a receipt was refused (`ReceiptRefusalCode`), naming the limit it passed. */
export function receiptRefusalMessage(refusal: ReceiptRefusal): string {
  switch (refusal.refused) {
    case "RECEIPT_TOO_LARGE": {
      const limit = megabytesText(refusal.limit ?? 0);

      return refusal.bytes === null || refusal.bytes === undefined
        ? m.receiptRefusalTooLargeUnsized({ limit })
        : m.receiptRefusalTooLarge({ size: megabytesText(refusal.bytes), limit });
    }

    case "RECEIPT_QUOTA":
      return refusal.kind === "bytes"
        ? m.receiptRefusalQuotaBytes({ limit: megabytesText(refusal.limit ?? 0) })
        : m.receiptRefusalQuotaCount({ limit: sizes[getLocale()].format(refusal.limit ?? 0) });
    case "RECEIPT_TYPE":
      return m.receiptRefusalType({ types: typesText(refusal.allowed ?? []) });
    case "RECEIPT_EMPTY":
      return m.receiptRefusalEmpty();
    case "LINE_NOT_FOUND":
      return m.receiptRefusalLineNotFound();
    case "LINE_FROM_BALANCE":
      return m.receiptRefusalFromBalance();
    case "SUBJECT_NOT_FOUND":
      return m.receiptRefusalSubjectNotFound();
    case "RECEIPT_NOT_FOUND":
      return m.receiptRefusalNotFound();
    case "RECEIPT_UNAVAILABLE":
      return m.receiptRefusalUnavailable();
    case "UPLOAD_FAILED":
      return m.receiptRefusalUploadFailed();
    case "SIGN_IN_REQUIRED":
    case "PASSWORD_CHANGE_REQUIRED":
      return errorMessage(refusal.refused);
  }
}
