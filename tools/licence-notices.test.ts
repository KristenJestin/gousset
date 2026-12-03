// The third-party notices (#427): which licences are recognised, what a notice holds, and the real
// production dependencies of the app, which `verify` runs through here: a dependency added with a
// licence no one reviewed fails this test, before the image is built.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  isRecognised,
  licenceText,
  readProductionDependencies,
  renderNotices,
} from "./licence-notices.ts";
import type { Dependency } from "./licence-notices.ts";

const ROOT = join(import.meta.dirname, "..");

const directories: Array<string> = [];

/** A package directory holding the files given, by name. */
function packageWith(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(join(tmpdir(), "gousset-notices-"));
  directories.push(directory);
  mkdirSync(join(directory, "dist"));

  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(directory, name), content);
  }

  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true });
  }
});

const dependency = (name: string, licence: string): Dependency => ({
  name,
  version: "1.0.0",
  licence,
  homepage: `https://example.com/${name}`,
  text: null,
});

describe("isRecognised", () => {
  it.each([
    "MIT",
    "ISC",
    "Apache-2.0",
    "(MIT OR CC0-1.0)",
    "(ISC AND CC-BY-SA-4.0)",
    "MIT AND (BSD-3-Clause OR GPL-3.0-only)",
    "GPL-3.0-only OR MIT",
    "Apache-2.0 WITH LLVM-exception",
    "BSD-3-Clause+",
  ])("accepts %s", (licence) => {
    expect(isRecognised(licence)).toBe(true);
  });

  it.each([
    "Unknown",
    "UNLICENSED",
    "SEE LICENSE IN LICENSE.txt",
    "",
    "MIT AND GPL-3.0-only",
    "(MIT",
    "MIT OR",
    "MIT MIT",
  ])("refuses %j", (licence) => {
    expect(isRecognised(licence)).toBe(false);
  });
});

describe("licenceText", () => {
  it("gathers the licence and notice files of a package, by name", () => {
    const directory = packageWith({
      LICENSE: "The licence.",
      "NOTICE.md": "The notice.",
      "licence-data.txt": "The data's licence.",
      "README.md": "Not a notice.",
    });

    const text = licenceText(directory);

    expect(text).toContain("LICENSE\n\nThe licence.");
    expect(text).toContain("NOTICE.md\n\nThe notice.");
    expect(text).toContain("licence-data.txt\n\nThe data's licence.");
    expect(text).not.toContain("Not a notice.");
  });

  it("is null for a package that ships none", () => {
    expect(licenceText(packageWith({ "README.md": "Hello." }))).toBeNull();
  });
});

describe("renderNotices", () => {
  const rendered = renderNotices([
    { ...dependency("zeta", "MIT"), text: "LICENSE\n\nCopyright the zeta authors." },
    dependency("alpha", "(ISC AND CC-BY-SA-4.0)"),
  ]);

  it("names each package, its version and its licence, in alphabetical order", () => {
    expect(rendered.indexOf("alpha 1.0.0")).toBeGreaterThan(-1);
    expect(rendered.indexOf("alpha 1.0.0")).toBeLessThan(rendered.indexOf("zeta 1.0.0"));
    expect(rendered).toContain("Licence: (ISC AND CC-BY-SA-4.0)");
    expect(rendered).toContain("https://example.com/alpha");
  });

  it("holds the text a package ships, and says when it ships none", () => {
    expect(rendered).toContain("Copyright the zeta authors.");
    expect(rendered).toContain("ships no licence file");
  });
});

describe("the production dependencies of the app", () => {
  const dependencies = readProductionDependencies(ROOT);

  it("include those of the workspace packages the app is built from", () => {
    // @gousset/ui's, not web's own: the image bundles them into the pages.
    expect(dependencies.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["react", "d3-array", "effect", "pg"]),
    );
  });

  it("all have a recognised licence", () => {
    const refused = dependencies
      .filter(({ licence }) => !isRecognised(licence))
      .map(({ name, version, licence }) => `${name} ${version}: ${licence}`);

    expect(refused).toEqual([]);
  });

  it("mostly ship a licence text, which the notices hold", () => {
    const rendered = renderNotices(dependencies);

    expect(dependencies.filter(({ text }) => text !== null).length).toBeGreaterThan(
      dependencies.length / 2,
    );
    expect(rendered).toContain("d3-array 3.");
  });
});
