import { DataExport } from "@gousset/core";
import { m } from "@gousset/i18n/messages";
import { createFileRoute } from "@tanstack/react-router";
import { Effect } from "effect";

import { usableSession } from "../../lib/session.server";
import { runCore } from "../../services";

const refused = (code: string, status: number) =>
  new Response(JSON.stringify({ refused: code }), {
    status,
    headers: { "Cache-Control": "no-store", "Content-Type": "application/json" },
  });

/**
 * The signed-in user's whole export (#22): a zip of their rows as JSON and CSV, the files they
 * imported, their receipts' files (#217), and a manifest, sent as it is made. Only Gousset's own pages
 * start it (`Sec-Fetch-Site`), and no other site can read it: it answers no CORS request. Past what a zip
 * holds it leaves the receipts' files out, the manifest saying so; one that would pass it even
 * without them is refused before it is written, with a sentence the browser shows in place of the
 * download.
 */
export const Route = createFileRoute("/api/export")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        // Started from another site, by a link or a navigation, the export would still be built
        // and land in the user's downloads: only Gousset's own pages start it. A client that is
        // no browser sends no such header, and an address typed by the user sends `none`.
        const site = request.headers.get("sec-fetch-site");

        if (site === "cross-site" || site === "same-site") {
          return refused("CROSS_SITE_REQUEST", 403);
        }

        const { session, refusal } = await usableSession(request.headers);

        // A temporary password exports nothing: someone else chose it (#70, #79).
        if (session === undefined) {
          return refused(refusal, refusal === "SIGN_IN_REQUIRED" ? 401 : 403);
        }

        return runCore(
          Effect.gen(function* () {
            const data = yield* DataExport;

            return yield* data.archive(session.user.id);
          }).pipe(
            Effect.map(
              (archive) =>
                new Response(archive.content, {
                  headers: {
                    "Cache-Control": "no-store",
                    "Content-Type": "application/zip",
                    "Content-Disposition": `attachment; filename="${archive.fileName}"`,
                  },
                }),
            ),
            Effect.catchTag("ZipTooLarge", () =>
              Effect.succeed(
                new Response(m.exportTooLarge(), {
                  status: 413,
                  headers: {
                    "Cache-Control": "no-store",
                    "Content-Type": "text/plain; charset=utf-8",
                  },
                }),
              ),
            ),
          ),
        );
      },
    },
  },
});
