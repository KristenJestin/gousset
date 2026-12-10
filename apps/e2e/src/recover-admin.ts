import { runImageCommand } from "./image-command";
import type { CommandRun } from "./image-command";

export type { CommandRun } from "./image-command";

/**
 * Runs `recover-admin <email>` against a worker's database, as whoever runs an installation does
 * on the server (docs/releases.md, "Recovering the administrator"; `src/image-command.ts`).
 */
export function recoverAdministrator(database: string, email: string): Promise<CommandRun> {
  return runImageCommand("recover-admin", database, [email]);
}

/** The temporary password a successful run printed, on a line of its own, indented. */
export function temporaryPasswordIn(stdout: string): string {
  const printed = /^ {2}(\S+)$/m.exec(stdout)?.[1];

  if (printed === undefined) {
    throw new Error("recover-admin printed no temporary password.");
  }

  return printed;
}
