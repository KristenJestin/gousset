// The third-party notices (#427): every production dependency of the shipped app, its licence and
// the text it ships, in one file (`THIRD-PARTY-NOTICES.txt` in the image, made by
// `tools/write-licence-notices.ts`). The build and `vp test` refuse a dependency whose licence is
// not in `RECOGNISED`.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";

/**
 * The licences reviewed and accepted for what the image ships (SPDX identifiers). A new one is added
 * here once someone has read what it asks of an AGPL-3.0 application that distributes it: the
 * notice, the attribution, or more.
 */
const RECOGNISED: ReadonlySet<string> = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC-BY-4.0",
  "CC-BY-SA-4.0",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MPL-2.0",
  "OFL-1.1",
  "PSF-2.0",
  "Python-2.0",
  "Unlicense",
  "Zlib",
]);

/** The files of a package that carry its licence or its notice: LICENSE, LICENCE-DATA.md, NOTICE… */
const NOTICE_FILE = /^(licen[cs]e|copying|notice|unlicen[cs]e)([.-].*)?$/i;

/** What `pnpm licenses list --json` says: the packages, by licence. */
const PnpmLicences = Schema.Record(
  Schema.String,
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      versions: Schema.Array(Schema.String),
      paths: Schema.Array(Schema.String),
      license: Schema.String,
      homepage: Schema.optionalKey(Schema.String),
    }),
  ),
);

const decodePnpmLicences = Schema.decodeUnknownSync(Schema.fromJsonString(PnpmLicences));

/** A package the app ships, one per version, with the licence text it ships (null: none). */
export type Dependency = {
  name: string;
  version: string;
  licence: string;
  homepage: string | null;
  text: string | null;
};

/**
 * Whether a licence expression (SPDX: `MIT`, `(MIT OR CC0-1.0)`, `ISC AND CC-BY-SA-4.0`) is
 * accepted: `AND` asks for every side, `OR` for one, a trailing `+` and a `WITH` exception are
 * ignored. A malformed expression is refused.
 */
export function isRecognised(expression: string): boolean {
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;

  const alternatives = (): boolean => {
    let result = conjunction();

    while (tokens[position] === "OR") {
      position += 1;
      const other = conjunction();
      result = result || other;
    }

    return result;
  };

  const conjunction = (): boolean => {
    let result = term();

    while (tokens[position] === "AND") {
      position += 1;
      const other = term();
      result = result && other;
    }

    return result;
  };

  const term = (): boolean => {
    const token = tokens[position];
    position += 1;

    if (token === "(") {
      const inside = alternatives();

      if (tokens[position] !== ")") {
        return false;
      }

      position += 1;

      return inside;
    }

    if (token === undefined || token === ")" || token === "AND" || token === "OR") {
      return false;
    }

    if (tokens[position] === "WITH") {
      position += 2;
    }

    return RECOGNISED.has(token.replace(/\+$/, ""));
  };

  const result = alternatives();

  return result && position === tokens.length;
}

/** The text of the licence and notice files at the top of a package's directory, null if none. */
export function licenceText(directory: string): string | null {
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && NOTICE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .toSorted();

  if (files.length === 0) {
    return null;
  }

  return files
    .map((file) => `${file}\n\n${readFileSync(join(directory, file), "utf8").trim()}`)
    .join("\n\n");
}

/**
 * The production dependencies of the app (`web`) and of the workspace packages it is built from,
 * read from the installed tree at `root`: what the build bundles or traces into the image.
 * Build tools Vite names as production dependencies come with them: the notices hold a little more
 * than the image runs, never less.
 */
export function readProductionDependencies(root: string): Array<Dependency> {
  const output = execFileSync(
    "pnpm",
    ["--filter", "web...", "licenses", "list", "--prod", "--json"],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );

  return Object.values(decodePnpmLicences(output)).flatMap((packages) =>
    packages.flatMap(({ name, versions, paths, license, homepage }) => {
      if (versions.length !== paths.length) {
        throw new Error(
          `pnpm lists ${name} with ${versions.length} versions and ${paths.length} paths.`,
        );
      }

      return versions.map((version, index): Dependency => ({
        name,
        version,
        licence: license,
        homepage: homepage ?? null,
        text: licenceText(paths[index] ?? ""),
      }));
    }),
  );
}

/** The notice file: a line of introduction, then each package by name and version. */
export function renderNotices(dependencies: ReadonlyArray<Dependency>): string {
  const sorted = dependencies.toSorted(
    (a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"),
  );

  const rule = "=".repeat(78);

  const sections = sorted.map(({ name, version, licence, homepage, text }) =>
    [
      rule,
      `${name} ${version}`,
      `Licence: ${licence}`,
      ...(homepage === null ? [] : [`Homepage: ${homepage}`]),
      "",
      text ?? "(this package ships no licence file: its licence is the one named above)",
    ].join("\n"),
  );

  return [
    "Gousset: third-party notices",
    "",
    "Gousset is released under AGPL-3.0-only (see LICENSE). It includes the software below, each",
    "under its own licence, whose text its package ships and which is reproduced here.",
    "",
    ...sections,
    "",
  ].join("\n");
}
