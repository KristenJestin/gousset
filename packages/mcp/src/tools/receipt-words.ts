import type { Receipt } from "@gousset/core";

// How a receipt (#217) is written where a tool lists one: `lines show` a line's, `subjects show` a
// subject's. Never its bytes, which MCP does not carry.

/** A receipt's kind, as people name it. */
export const RECEIPT_TYPES = {
  "application/pdf": "PDF",
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/heic": "HEIC",
} as const satisfies { readonly [Type in Receipt["mediaType"]]: string };

/** A file's size as people read it, in decimal units, as the receipts' limit is written. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} bytes`;
  }

  return bytes < 1_000_000
    ? `${(bytes / 1000).toFixed(1)} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`;
}
