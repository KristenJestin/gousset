// Writes the third-party notices of the app's production dependencies (#427), and refuses a
// dependency whose licence is not recognised. Run by the Dockerfile, in the build stage, once the
// dependencies are installed:
//   node tools/write-licence-notices.ts <output file>
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { isRecognised, readProductionDependencies, renderNotices } from "./licence-notices.ts";

/** Says something on the error output. */
const complain = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

const output = process.argv[2];

if (output === undefined) {
  complain("usage: node tools/write-licence-notices.ts <output file>");
  process.exit(2);
}

const dependencies = readProductionDependencies(join(import.meta.dirname, ".."));
const refused = dependencies.filter(({ licence }) => !isRecognised(licence));

if (refused.length > 0) {
  complain("These production dependencies have no recognised licence:");

  for (const { name, version, licence } of refused) {
    complain(`  ${name} ${version}: ${licence === "" ? "(none)" : licence}`);
  }

  complain("Read each licence, then add it to RECOGNISED in tools/licence-notices.ts, or drop it.");
  process.exit(1);
}

mkdirSync(dirname(resolve(output)), { recursive: true });

writeFileSync(output, renderNotices(dependencies));

const withoutText = dependencies.filter(({ text }) => text === null);

process.stdout.write(
  `${output}: ${dependencies.length} packages, ${withoutText.length} without a licence file.\n`,
);
