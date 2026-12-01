import { Effect, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import type { ZippableFile } from "fflate";

import { logoExtension } from "../look";
import type { LogoMediaType } from "../look";
import { ZipTooLarge } from "../attachments/errors";
import { zipFits, zipFitsSizes, zipStream } from "../zip-stream";
import type { WeighedFile, ZipEntry } from "../zip-stream";
import {
  IMPORT_FILES_FOLDER,
  INSTITUTION_LOGOS_FOLDER,
  MERCHANT_LOGOS_FOLDER,
  RECEIPT_FILES_FOLDER,
} from "./tables";
import type { ExportTable } from "./tables";

// The archive an export gives (#22): one zip of JSON and CSV files and the files imported, with a
// manifest that says what each file holds, readable without Gousset. Pure: the rows come in
// (`./export.ts` reads them), the archive's bytes go out.

/** The manifest's `format`: what kind of archive this is. */
export const EXPORT_FORMAT = "gousset-export";

/**
 * The manifest's `version`. A later version of Gousset adds files and columns without changing it;
 * it changes only when a file or a column it names changes meaning or goes away.
 */
export const EXPORT_VERSION = 1;

export const MANIFEST = "manifest.json";

/** One row as Postgres writes it in JSON: its columns by name, with JSON's own values. */
export type ExportRow = Schema.JsonObject;

/** A table and every row of it. */
export type ExportedTable = {
  readonly table: ExportTable;
  readonly rows: ReadonlyArray<ExportRow>;
};

/** A file as it was imported. */
export type ImportedFile = {
  readonly importId: string;
  readonly fileName: string;
  readonly content: Uint8Array;
};

/** A merchant's logo, as the user uploaded it (#204). */
export type ExportedLogo = {
  readonly merchantId: string;
  readonly mediaType: LogoMediaType;
  readonly content: Uint8Array;
};

/** An institution's logo, as the user uploaded it (#209). */
export type ExportedInstitutionLogo = {
  readonly institutionId: string;
  readonly mediaType: LogoMediaType;
  readonly content: Uint8Array;
};

/** Everything of one user's an export writes. */
export type ExportData = {
  readonly tables: ReadonlyArray<ExportedTable>;
  readonly files: ReadonlyArray<ImportedFile>;
  readonly logos: ReadonlyArray<ExportedLogo>;
  readonly institutionLogos: ReadonlyArray<ExportedInstitutionLogo>;
};

/**
 * A receipt's file (#217), kept on disk rather than in a row: read when the archive comes to it,
 * so that an export of many never holds them all in memory.
 */
export type ExportedReceipt = {
  readonly receiptId: string;
  readonly fileName: string;
  readonly bytes: number;
  readonly open: () => Promise<ReadableStream<Uint8Array>>;
};

/** A file of the archive. */
export type ArchiveFile = { readonly path: string; readonly content: Uint8Array };

/** The archive, ready to download. */
export type ExportArchive = {
  readonly fileName: string;
  readonly content: Uint8Array<ArrayBuffer>;
};

/** The archive with its receipts, made as it is downloaded. */
export type ExportStream = {
  readonly fileName: string;
  readonly content: ReadableStream<Uint8Array>;
  /** How many receipts' files it leaves out, beyond what a zip holds: 0, or every one. */
  readonly receiptFilesLeftOut: number;
};

const ABOUT = [
  "Everything you keep in Gousset, as JSON and CSV files any program reads.",
  "Each table comes twice: <name>.json holds its rows as they are, <name>.csv the same rows for a spreadsheet (UTF-8, comma-separated, a header row).",
  "Amounts are whole numbers of minor units of their account's currency: -4217 in euros is -42.17 EUR, 1250 in yen is 1250 JPY.",
  "Days are YYYY-MM-DD; instants are ISO 8601 with their offset. Ids are uuids: a column ending in _id names a row of another file by its id.",
  `Each file you imported is in ${IMPORT_FILES_FOLDER}/<the import's id>/, as you dropped it.`,
  `Each merchant's logo you uploaded is ${MERCHANT_LOGOS_FOLDER}/<the merchant's id>.png, .jpg or .webp, as you uploaded it.`,
  `Each bank's logo you uploaded is ${INSTITUTION_LOGOS_FOLDER}/<the institution's id>.png, .jpg or .webp, as you uploaded it.`,
  `Each receipt you attached to a line is in ${RECEIPT_FILES_FOLDER}/<the receipt's id>/, as you attached it.`,
  "In the CSV files only, a text that starts with =, +, -, @, a tab or a carriage return is written after a single quote, so that a spreadsheet does not run it as a formula; the JSON files hold it as it is.",
].join(" ");

const isText = Schema.is(Schema.String);

/** A spreadsheet would run a cell that starts so as a formula (OWASP, "CSV injection"). */
const FORMULA_START = /^[=+\-@\t\r]/;

const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

function quoted(text: string): string {
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One cell of a CSV file (RFC 4180): empty for null, JSON for a nested value. */
export function csvCell(value: Schema.Json | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (isText(value)) {
    return quoted(FORMULA_START.test(value) ? `'${value}` : value);
  }

  return quoted(JSON.stringify(value));
}

/** A table's rows as CSV: the header row, then one row each, every line ended by CRLF. */
export function csvOf(table: ExportTable, rows: ReadonlyArray<ExportRow>): string {
  const names = table.columns.map((column) => column.name);
  const lines = [names.map(quoted).join(",")];

  for (const row of rows) {
    lines.push(names.map((name) => csvCell(row[name])).join(","));
  }

  return `${lines.join("\r\n")}\r\n`;
}

/** Names Windows keeps for its devices, whatever their extension (`NUL.txt`). */
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

const MAX_FILE_NAME = 120;

/** What a system opens a file by: a short run of letters and digits after its last dot. */
const EXTENSION = /\.[\p{L}\p{N}]{1,10}$/u;

/**
 * A name a file can have in any archive and on any system: no folder, no character a system
 * refuses, no leading dot (so never `.` nor `..`), no trailing dot or space, which Windows drops,
 * and no device name of Windows. A long name is cut before its extension, which it keeps. The
 * import's folder keeps two files of the same name apart.
 */
export function safeFileName(name: string): string {
  const cleaned = name.replaceAll(/[\p{Cc}/\\:*?"<>|]/gu, "_");
  const extension = cleaned.length > MAX_FILE_NAME ? (EXTENSION.exec(cleaned)?.[0] ?? "") : "";
  const stem = cleaned.slice(0, cleaned.length - extension.length);

  const safe = `${stem.slice(0, MAX_FILE_NAME - extension.length)}${extension}`
    .trim()
    .replace(/^\.+/, "_")
    .replace(/[. ]+$/, "");

  if (safe === "") {
    return "file";
  }

  return WINDOWS_DEVICE.test(safe) ? `_${safe}` : safe;
}

const json = (value: Schema.Json) => strToU8(`${JSON.stringify(value, null, 2)}\n`);

/** Where an institution's logo goes in the archive (#209). */
const institutionLogoPath = (logo: Pick<ExportedInstitutionLogo, "institutionId" | "mediaType">) =>
  `${INSTITUTION_LOGOS_FOLDER}/${logo.institutionId}.${logoExtension(logo.mediaType)}`;

/** Where a receipt's file goes in the archive. */
export const receiptPath = (receipt: Pick<ExportedReceipt, "receiptId" | "fileName">) =>
  `${RECEIPT_FILES_FOLDER}/${receipt.receiptId}/${safeFileName(receipt.fileName)}`;

/** What the receipts' files left out of an export are, and how the user gets them. */
const leftOutText = (count: number) =>
  `The files of ${count === 1 ? "1 receipt are" : `${count} receipts are`} left out: with them the archive would pass what a zip holds (65,534 files or 4 GiB). Their rows are in line-attachments.json; download the files in Gousset, a subject's in one zip from its page, or one by one from each line.`;

/**
 * The archive's files, the manifest first; the receipts' are only described in it. `leftOut`
 * receipts' files are not in it, which the manifest says.
 */
export function archiveFiles(
  data: ExportData,
  exportedAt: Date,
  receipts: ReadonlyArray<ExportedReceipt> = [],
  leftOut = 0,
): ReadonlyArray<ArchiveFile> {
  const files: Array<ArchiveFile> = [];
  const described: Array<Schema.JsonObject> = [];

  for (const { table, rows } of data.tables) {
    const columns = table.columns.map((column) => ({ name: column.name, holds: column.holds }));

    files.push(
      { path: `${table.file}.json`, content: json(rows) },
      { path: `${table.file}.csv`, content: strToU8(csvOf(table, rows)) },
    );
    described.push(
      { path: `${table.file}.json`, holds: table.holds, rows: rows.length, columns },
      {
        path: `${table.file}.csv`,
        holds: `the same rows as ${table.file}.json, for a spreadsheet`,
        rows: rows.length,
      },
    );
  }

  for (const file of data.files) {
    const path = `${IMPORT_FILES_FOLDER}/${file.importId}/${safeFileName(file.fileName)}`;

    files.push({ path, content: file.content });
    described.push({
      path,
      holds: `the file of import ${file.importId} (imports.id), as it was dropped`,
      bytes: file.content.byteLength,
    });
  }

  for (const logo of data.logos) {
    const path = `${MERCHANT_LOGOS_FOLDER}/${logo.merchantId}.${logoExtension(logo.mediaType)}`;

    files.push({ path, content: logo.content });
    described.push({
      path,
      holds: `the logo of merchant ${logo.merchantId} (merchants.id), as it was uploaded`,
      bytes: logo.content.byteLength,
    });
  }

  for (const logo of data.institutionLogos) {
    const path = institutionLogoPath(logo);

    files.push({ path, content: logo.content });
    described.push({
      path,
      holds: `the logo of institution ${logo.institutionId} (institutions.id), as it was uploaded`,
      bytes: logo.content.byteLength,
    });
  }

  for (const receipt of receipts) {
    described.push({
      path: receiptPath(receipt),
      holds: `the file of receipt ${receipt.receiptId} (line-attachments.id), as it was attached`,
      bytes: receipt.bytes,
    });
  }

  const manifest = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: exportedAt.toISOString(),
    about: leftOut === 0 ? ABOUT : `${ABOUT} ${leftOutText(leftOut)}`,
    files: described,
  };

  const written = leftOut === 0 ? manifest : { ...manifest, receipt_files_left_out: leftOut };

  return [{ path: MANIFEST, content: json(written) }, ...files];
}

/**
 * The export's files as a zip would hold them, by path and size: the files imported, the logos and
 * the receipts. The tables' JSON and CSV are weighed when the archive is made.
 */
export function exportFilesWeighed(held: {
  readonly files: ReadonlyArray<{
    readonly importId: string;
    readonly fileName: string;
    readonly bytes: number;
  }>;
  readonly logos: ReadonlyArray<{
    readonly merchantId: string;
    readonly mediaType: LogoMediaType;
    readonly bytes: number;
  }>;
  readonly institutionLogos: ReadonlyArray<{
    readonly institutionId: string;
    readonly mediaType: LogoMediaType;
    readonly bytes: number;
  }>;
  readonly receipts: ReadonlyArray<Pick<ExportedReceipt, "receiptId" | "fileName" | "bytes">>;
}): ReadonlyArray<WeighedFile> {
  return [
    ...held.files.map((file) => ({
      path: `${IMPORT_FILES_FOLDER}/${file.importId}/${safeFileName(file.fileName)}`,
      bytes: file.bytes,
    })),
    ...held.logos.map((logo) => ({
      path: `${MERCHANT_LOGOS_FOLDER}/${logo.merchantId}.${logoExtension(logo.mediaType)}`,
      bytes: logo.bytes,
    })),
    ...held.institutionLogos.map((logo) => ({
      path: institutionLogoPath(logo),
      bytes: logo.bytes,
    })),
    ...held.receipts.map((receipt) => ({ path: receiptPath(receipt), bytes: receipt.bytes })),
  ];
}

/**
 * Whether an export holds its receipts' files (#217): with them, its files must stay within what a
 * zip holds (`zip-stream.ts`); beyond it the export leaves them out, its rows exported all the same.
 */
export const receiptFilesFit = (weighed: ReadonlyArray<WeighedFile>) => zipFitsSizes(weighed);

/** `gousset-export-2026-11-23.zip`: the day of the export, in UTC. */
export function archiveName(exportedAt: Date): string {
  return `gousset-export-${exportedAt.toISOString().slice(0, 10)}.zip`;
}

/** The archive: a zip of every file, compressed, each dated the moment of the export. */
export function exportArchive(data: ExportData, exportedAt: Date): ExportArchive {
  const entries = archiveFiles(data, exportedAt).map((file): [string, ZippableFile] => [
    file.path,
    [file.content, { mtime: exportedAt }],
  ]);

  return {
    fileName: archiveName(exportedAt),
    // Its own buffer, as a response's body takes it.
    content: new Uint8Array(zipSync(Object.fromEntries(entries), { level: 6 })),
  };
}

/**
 * The archive with the receipts' files after the others, each read from its stream when the
 * download comes to it. When their files would pass what a zip holds, it leaves them out, the
 * manifest saying so; refused (`ZipTooLarge`) before a byte is written only when even its rows and
 * other files would.
 */
export function exportArchiveStream(
  data: ExportData,
  receipts: ReadonlyArray<ExportedReceipt>,
  exportedAt: Date,
): Effect.Effect<ExportStream, ZipTooLarge> {
  const weighed = exportFilesWeighed({
    files: data.files.map((file) => ({ ...file, bytes: file.content.byteLength })),
    logos: data.logos.map((logo) => ({ ...logo, bytes: logo.content.byteLength })),
    institutionLogos: data.institutionLogos.map((logo) => ({
      ...logo,
      bytes: logo.content.byteLength,
    })),
    receipts,
  });

  const withReceipts: Array<ZipEntry> = [
    ...archiveFiles(data, exportedAt, receipts),
    ...receipts.map((receipt) => ({
      path: receiptPath(receipt),
      bytes: receipt.bytes,
      open: receipt.open,
    })),
  ];

  const kept = receiptFilesFit(weighed) && zipFits(withReceipts);
  const leftOut = kept ? 0 : receipts.length;
  const entries = kept ? withReceipts : archiveFiles(data, exportedAt, [], leftOut);

  return zipFits(entries)
    ? Effect.succeed({
        fileName: archiveName(exportedAt),
        content: zipStream(entries, exportedAt),
        receiptFilesLeftOut: leftOut,
      })
    : Effect.fail(new ZipTooLarge());
}
