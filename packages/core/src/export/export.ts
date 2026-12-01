import {
  importFile,
  institutionLogo,
  lineAttachment,
  merchantLogo,
  statementImport,
} from "@gousset/db/schema/ledger";
import { UserData } from "@gousset/db/user-data";
import type { QueryFailed, UserTransaction } from "@gousset/db/user-data";
import { asc, eq, sql } from "drizzle-orm";
import { Clock, Context, Effect, Layer, Schema } from "effect";

import type { ReceiptStorageFailed, ZipTooLarge } from "../attachments/errors";
import { ReceiptStorage } from "../attachments/storage";
import { LogoMediaType } from "../look";
import { exportArchiveStream, exportFilesWeighed, receiptFilesFit } from "./archive";
import type {
  ExportData,
  ExportStream,
  ExportedInstitutionLogo,
  ExportedLogo,
  ExportedReceipt,
  ExportedTable,
} from "./archive";
import { EXPORT_TABLES } from "./tables";
import type { ExportTable } from "./tables";

// Exporting one's data (#22), as the settings page downloads it and the MCP door describes it.
// Every table is read whole by one query, in one snapshot, through `UserData`: row-level security
// keeps the export to the user's own rows (docs/data-model.md, "Ownership and isolation"). The
// receipts' files (#217) are on disk, read from the user's folder as the archive is downloaded.

/**
 * How many rows each file of an export holds, how many files imported it carries, how many
 * merchants' logos (#204), banks' logos (#209) and receipts (#217), and whether it leaves the
 * receipts' files out: with them, it would pass what a zip holds (`receiptFilesFit`), the banks'
 * logos weighed too.
 */
export type ExportContents = {
  readonly tables: ReadonlyArray<{ readonly table: ExportTable; readonly rows: number }>;
  readonly files: number;
  readonly logos: number;
  readonly institutionLogos: number;
  readonly receipts: number;
  readonly receiptFilesLeftOut: boolean;
};

/** Exporting the data of the user `owner` of each call. */
export class DataExport extends Context.Service<
  DataExport,
  {
    /**
     * The archive of every row of the user's, every file they imported and every receipt they
     * attached, the rows read at once, the receipts' files as it is downloaded; refused
     * (`ZipTooLarge`) when it would pass what a zip holds.
     */
    readonly archive: (
      owner: string,
    ) => Effect.Effect<ExportStream, QueryFailed | ReceiptStorageFailed | ZipTooLarge>;
    /** What the archive would hold, counted without reading it. */
    readonly contents: (owner: string) => Effect.Effect<ExportContents, QueryFailed>;
  }
>()("@gousset/core/DataExport") {}

const decodeRows = Schema.decodeUnknownSync(
  Schema.Struct({ rows: Schema.Array(Schema.Struct({ rows: Schema.Array(Schema.JsonObject) })) }),
);

const decodeCount = Schema.decodeUnknownSync(
  Schema.Struct({ rows: Schema.Array(Schema.Struct({ count: Schema.Number })) }),
);

/**
 * What a table's rows are read from: the table itself, every column, a later one included; or, for
 * a table with exact decimals (v0.6), its columns as the export describes them, those decimals as
 * their text, which JSON would otherwise give as numbers a reader may round.
 */
function sourceOf(table: ExportTable) {
  if (!table.columns.some((column) => column.exact === true)) {
    return sql`${sql.identifier(table.table)}`;
  }

  const columns = table.columns.map((column) =>
    column.exact === true
      ? sql`${sql.identifier(column.name)}::text as ${sql.identifier(column.name)}`
      : sql.identifier(column.name),
  );

  return sql`(select ${sql.join(columns, sql`, `)} from ${sql.identifier(table.table)})`;
}

/**
 * Every row of the table the transaction sees, in the order rows were made, as Postgres writes
 * them in JSON, by its columns' names.
 */
async function rowsOf(transaction: UserTransaction, table: ExportTable): Promise<ExportedTable> {
  const order = sql.join(
    (table.orderedBy ?? ["id"]).map((column) => sql`t.${sql.identifier(column)}`),
    sql`, `,
  );

  const result = await transaction.execute(
    sql`select coalesce(json_agg(t order by ${order}), '[]'::json) as rows from ${sourceOf(table)} t`,
  );

  return { table, rows: decodeRows(result).rows[0]?.rows ?? [] };
}

async function countOf(transaction: UserTransaction, table: string): Promise<number> {
  const result = await transaction.execute(
    sql`select count(*)::int as count from ${sql.identifier(table)}`,
  );

  return decodeCount(result).rows[0]?.count ?? 0;
}

async function readAll(transaction: UserTransaction) {
  const tables: Array<ExportedTable> = [];

  for (const table of EXPORT_TABLES) {
    tables.push(await rowsOf(transaction, table));
  }

  const files = await transaction
    .select({
      importId: importFile.importId,
      fileName: statementImport.fileName,
      content: importFile.content,
    })
    .from(importFile)
    .innerJoin(statementImport, eq(statementImport.id, importFile.importId))
    .orderBy(asc(importFile.importId));

  const logoRows = await transaction
    .select({
      merchantId: merchantLogo.merchantId,
      mediaType: merchantLogo.mediaType,
      content: merchantLogo.content,
    })
    .from(merchantLogo)
    .orderBy(asc(merchantLogo.merchantId));

  // The database checks the type is one of the three.
  const logos = logoRows.flatMap((row): ReadonlyArray<ExportedLogo> =>
    isLogoMediaType(row.mediaType)
      ? [{ merchantId: row.merchantId, mediaType: row.mediaType, content: row.content }]
      : [],
  );

  const institutionLogoRows = await transaction
    .select({
      institutionId: institutionLogo.institutionId,
      mediaType: institutionLogo.mediaType,
      content: institutionLogo.content,
    })
    .from(institutionLogo)
    .orderBy(asc(institutionLogo.institutionId));

  const institutionLogos = institutionLogoRows.flatMap(
    (row): ReadonlyArray<ExportedInstitutionLogo> =>
      isLogoMediaType(row.mediaType)
        ? [{ institutionId: row.institutionId, mediaType: row.mediaType, content: row.content }]
        : [],
  );

  const receipts = await transaction
    .select({
      receiptId: lineAttachment.id,
      fileName: lineAttachment.fileName,
      bytes: lineAttachment.size,
      storedName: lineAttachment.storedName,
    })
    .from(lineAttachment)
    .orderBy(asc(lineAttachment.id));

  return { data: { tables, files, logos, institutionLogos } satisfies ExportData, receipts };
}

const isLogoMediaType = Schema.is(LogoMediaType);

async function countAll(transaction: UserTransaction): Promise<ExportContents> {
  const tables: Array<{ table: ExportTable; rows: number }> = [];

  for (const table of EXPORT_TABLES) {
    tables.push({ table, rows: await countOf(transaction, table.table) });
  }

  // The files weighed as the archive weighs them, by their sizes, none read.
  const files = await transaction
    .select({
      importId: importFile.importId,
      fileName: statementImport.fileName,
      bytes: sql<number>`octet_length(${importFile.content})::int`,
    })
    .from(importFile)
    .innerJoin(statementImport, eq(statementImport.id, importFile.importId));

  const logoRows = await transaction
    .select({
      merchantId: merchantLogo.merchantId,
      mediaType: merchantLogo.mediaType,
      bytes: sql<number>`octet_length(${merchantLogo.content})::int`,
    })
    .from(merchantLogo);

  const institutionLogoRows = await transaction
    .select({
      institutionId: institutionLogo.institutionId,
      mediaType: institutionLogo.mediaType,
      bytes: sql<number>`octet_length(${institutionLogo.content})::int`,
    })
    .from(institutionLogo);

  const receipts = await transaction
    .select({
      receiptId: lineAttachment.id,
      fileName: lineAttachment.fileName,
      bytes: lineAttachment.size,
    })
    .from(lineAttachment);

  const logos = logoRows.flatMap((row) =>
    isLogoMediaType(row.mediaType) ? [{ ...row, mediaType: row.mediaType }] : [],
  );

  const institutionLogos = institutionLogoRows.flatMap((row) =>
    isLogoMediaType(row.mediaType) ? [{ ...row, mediaType: row.mediaType }] : [],
  );

  return {
    tables,
    files: files.length,
    logos: logoRows.length,
    institutionLogos: institutionLogoRows.length,
    receipts: receipts.length,
    receiptFilesLeftOut:
      receipts.length > 0 &&
      !receiptFilesFit(exportFilesWeighed({ files, logos, institutionLogos, receipts })),
  };
}

/** `DataExport` on the database (`UserData`) and the receipts' directory (`ReceiptStorage`). */
export const dataExportLayer = Layer.effect(
  DataExport,
  Effect.gen(function* () {
    const userData = yield* UserData;
    const storage = yield* ReceiptStorage;

    return {
      archive: (owner) =>
        Effect.gen(function* () {
          const { data, receipts } = yield* userData.snapshot(owner, readAll);
          const onDisk = new Set((yield* storage.list(owner)).map((file) => file.name));
          const now = yield* Clock.currentTimeMillis;

          // A receipt whose file is no longer on disk keeps its row in line-attachments, alone.
          const exported = receipts.flatMap((receipt): Array<ExportedReceipt> =>
            onDisk.has(receipt.storedName)
              ? [
                  {
                    receiptId: receipt.receiptId,
                    fileName: receipt.fileName,
                    bytes: receipt.bytes,
                    open: () => Effect.runPromise(storage.open(owner, receipt.storedName)),
                  },
                ]
              : [],
          );

          return yield* exportArchiveStream(data, exported, new Date(now));
        }),

      contents: (owner) => userData.snapshot(owner, countAll),
    };
  }),
);
