// What a receipt may be (#217): its type read from its first bytes, and the limits an installation
// sets. Pure, and free of Node's modules, so that a page can import it (`@gousset/core/attachments`)
// to refuse a file before sending it, as the server refuses it again.

/** The kinds of file a receipt may be, as an installation names them (`RECEIPT_TYPES`). */
export const RECEIPT_TYPES = ["pdf", "jpeg", "png", "heic"] as const;

export type ReceiptType = (typeof RECEIPT_TYPES)[number];

/** Each kind's media type, as the database keeps it and a download says it. */
export const MEDIA_TYPES = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
} as const satisfies { readonly [Type in ReceiptType]: string };

export type ReceiptMediaType = (typeof MEDIA_TYPES)[ReceiptType];

/** Each kind's name, as a refusal lists them: "PDF, JPEG, PNG and HEIC". */
export const TYPE_NAMES = {
  pdf: "PDF",
  jpeg: "JPEG",
  png: "PNG",
  heic: "HEIC",
} as const satisfies { readonly [Type in ReceiptType]: string };

/** A megabyte, as the limit counts it and a file manager shows it: a million bytes. */
export const MEGABYTE = 1_000_000;

/** The size a receipt may have when the installation says nothing (`RECEIPT_MAX_MB`). */
export const DEFAULT_MAX_MEGABYTES = 50;

/** The receipts one user may keep when the installation says nothing (`RECEIPT_QUOTA_COUNT`). */
export const DEFAULT_QUOTA_COUNT = 2000;

/** The megabytes of receipts one user may keep when it says nothing (`RECEIPT_QUOTA_MB`): 2 GB. */
export const DEFAULT_QUOTA_MEGABYTES = 2000;

/** What one user may keep (#394): never unlimited, a limit on both. */
export type ReceiptQuota = {
  /** How many receipts. */
  readonly maxCount: number;
  /** Their sizes added up, in bytes. */
  readonly maxBytes: number;
};

/** What a user keeps: how many receipts, and their sizes added up in bytes. */
export type ReceiptUsage = {
  readonly count: number;
  readonly bytes: number;
};

/** What an installation takes as a receipt. */
export type ReceiptLimits = {
  /** In bytes. */
  readonly maxBytes: number;
  /** In the order `RECEIPT_TYPES` gives them. */
  readonly types: ReadonlyArray<ReceiptType>;
  /** What each user may keep. */
  readonly quota: ReceiptQuota;
};

/** The quota when the installation sets none: 2,000 receipts, 2 GB. */
export const DEFAULT_RECEIPT_QUOTA: ReceiptQuota = {
  maxCount: DEFAULT_QUOTA_COUNT,
  maxBytes: DEFAULT_QUOTA_MEGABYTES * MEGABYTE,
};

/** The limits when the installation sets none: 50 MB a receipt, every kind, the default quota. */
export const DEFAULT_RECEIPT_LIMITS: ReceiptLimits = {
  maxBytes: DEFAULT_MAX_MEGABYTES * MEGABYTE,
  types: RECEIPT_TYPES,
  quota: DEFAULT_RECEIPT_QUOTA,
};

/**
 * What a user may still attach under `quota`, `used` being what they keep: never below nothing,
 * for a quota lowered under what a user already holds leaves their receipts where they are.
 */
export function receiptRoomLeft(quota: ReceiptQuota, used: ReceiptUsage): ReceiptUsage {
  return {
    count: Math.max(0, quota.maxCount - used.count),
    bytes: Math.max(0, quota.maxBytes - used.bytes),
  };
}

/** The quota a receipt would pass: its count or its bytes, with the limit that is passed. */
export type QuotaReached = {
  readonly kind: "count" | "bytes";
  readonly limit: number;
};

/**
 * What one more receipt of `incomingBytes` would pass, a user keeping `used` under `quota`; nothing
 * when it fits. The count is told first.
 */
export function quotaReached(
  quota: ReceiptQuota,
  used: ReceiptUsage,
  incomingBytes: number,
): QuotaReached | undefined {
  if (used.count >= quota.maxCount) {
    return { kind: "count", limit: quota.maxCount };
  }

  return used.bytes + incomingBytes > quota.maxBytes
    ? { kind: "bytes", limit: quota.maxBytes }
    : undefined;
}

/** How many first bytes the type is read from. */
export const SNIFF_BYTES = 64;

const startsWith = (bytes: Uint8Array, prefix: Uint8Array, at = 0) =>
  bytes.length >= at + prefix.length && prefix.every((byte, index) => bytes[at + index] === byte);

const ascii = (text: string) => new TextEncoder().encode(text);

const PDF = ascii("%PDF-");
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff);
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const FTYP = ascii("ftyp");

/** The brands of HEIF holding HEVC images: what a phone's camera writes. */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx"]);

/** HEIF's own brands, which AVIF files carry too: HEIC only when no AVIF brand comes with them. */
const HEIF_BRANDS = new Set(["mif1", "msf1"]);
const AVIF_BRANDS = new Set(["avif", "avis"]);

/** An ISO media file's brands (`ftyp`: its major brand, then its compatible ones), within `bytes`. */
function brandsOf(bytes: Uint8Array): ReadonlyArray<string> {
  if (!startsWith(bytes, FTYP, 4)) {
    return [];
  }

  // The box's size, big-endian, its own eight bytes of header included.
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  const end = Math.min(bytes.length, boxSize);
  const brand = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  const brands: Array<string> = [];

  if (end >= 12) {
    brands.push(brand(8));
  }

  // Past the major brand comes its version (4 bytes), then the compatible brands.
  for (let at = 16; at + 4 <= end; at += 4) {
    brands.push(brand(at));
  }

  return brands;
}

function isHeic(bytes: Uint8Array): boolean {
  const brands = brandsOf(bytes);

  if (brands.some((brand) => HEIC_BRANDS.has(brand))) {
    return true;
  }

  return (
    brands.some((brand) => HEIF_BRANDS.has(brand)) &&
    !brands.some((brand) => AVIF_BRANDS.has(brand))
  );
}

/**
 * The kind of file `head` (its first bytes, `SNIFF_BYTES` are enough) starts, whatever its name or
 * the browser says: a PDF's `%PDF-`, JPEG's and PNG's signatures, a HEIC's `ftyp` box. `undefined`
 * for anything else.
 */
export function sniffReceiptType(head: Uint8Array): ReceiptType | undefined {
  if (startsWith(head, PDF)) {
    return "pdf";
  }

  if (startsWith(head, JPEG)) {
    return "jpeg";
  }

  if (startsWith(head, PNG)) {
    return "png";
  }

  return isHeic(head) ? "heic" : undefined;
}

const isReceiptType = (name: string): name is ReceiptType =>
  RECEIPT_TYPES.some((type) => type === name);

/** The installation's settings, as its environment gives them: each may be left unset. */
export type ReceiptSettings = {
  /** A whole number of megabytes, from 1. */
  readonly maxMegabytes: number | undefined;
  /** Kinds separated by commas, as `pdf,jpeg`, in any case. */
  readonly types: string | undefined;
  /** Receipts a user may keep: 0, or none, is the default, never "unlimited" (#394). */
  readonly quotaCount: number | undefined;
  /** Megabytes of receipts a user may keep: 0, or none, is the default. */
  readonly quotaMegabytes: number | undefined;
};

/** A setting that is a whole number from 1, else its default: 0 and what is no number say none. */
const positiveOr = (setting: number | undefined, fallback: number) =>
  setting !== undefined && Number.isSafeInteger(setting) && setting > 0 ? setting : fallback;

/**
 * The limits an installation's settings give, each one's default where it is unset; or the words
 * of `RECEIPT_TYPES` that name no kind Gousset can tell from a file's bytes.
 */
export function receiptLimitsOf(
  settings: ReceiptSettings,
): { readonly limits: ReceiptLimits } | { readonly unknownTypes: ReadonlyArray<string> } {
  const words = (settings.types ?? "")
    .split(",")
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word !== "");

  const unknownTypes = words.filter((word) => !isReceiptType(word));

  if (unknownTypes.length > 0) {
    return { unknownTypes };
  }

  return {
    limits: {
      maxBytes: (settings.maxMegabytes ?? DEFAULT_MAX_MEGABYTES) * MEGABYTE,
      types:
        words.length === 0 ? RECEIPT_TYPES : RECEIPT_TYPES.filter((type) => words.includes(type)),
      quota: {
        maxCount: positiveOr(settings.quotaCount, DEFAULT_QUOTA_COUNT),
        maxBytes: positiveOr(settings.quotaMegabytes, DEFAULT_QUOTA_MEGABYTES) * MEGABYTE,
      },
    },
  };
}

/** A size in megabytes, as a refusal says it: rounded up to a tenth, the tenth left out when 0. */
export function megabytes(bytes: number): number {
  return Math.ceil((bytes / MEGABYTE) * 10) / 10;
}
