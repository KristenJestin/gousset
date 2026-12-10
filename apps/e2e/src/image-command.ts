import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { harness } from "./config";
import { databaseUrl } from "./database";

/** How a command ended: its exit code (`null` when a signal ended it) and what it wrote. */
export type CommandRun = { code: number | null; stdout: string; stderr: string };

/**
 * Runs one of the image's commands (`recover-admin`, `demo`) against a worker's database, as whoever
 * runs an installation does on the server: the command as `pnpm build` bundles it into
 * `packages/auth/dist/<name>.mjs`, or the image named by `E2E_APP_IMAGE` through its entry point.
 * It is given the owner's URL, as the image is, through the environment, never the command line,
 * where any local user could read its password.
 */
export async function runImageCommand(
  name: string,
  database: string,
  args: ReadonlyArray<string>,
): Promise<CommandRun> {
  const built = fileURLToPath(new URL(`../../../packages/auth/dist/${name}.mjs`, import.meta.url));

  if (harness.appImage === undefined && !existsSync(built)) {
    throw new Error(
      `packages/auth is not built: run \`pnpm build\` first (the harness runs its ${name}).`,
    );
  }

  const [program, programArgs] =
    harness.appImage === undefined
      ? [process.execPath, [built, ...args]]
      : [
          "docker",
          [
            "run",
            "--rm",
            "--network",
            "host",
            "--env",
            "DATABASE_URL",
            harness.appImage,
            name,
            ...args,
          ],
        ];

  const command = spawn(program, programArgs, {
    env: { ...process.env, DATABASE_URL: databaseUrl(database) },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });

  let stdout = "";
  let stderr = "";

  command.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  command.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });

  const code = await new Promise<number | null>((resolve, reject) => {
    command.once("error", reject);
    command.once("close", resolve);
  });

  return { code, stdout, stderr };
}
