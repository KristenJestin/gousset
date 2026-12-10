import { runImageCommand } from "./image-command";
import type { CommandRun } from "./image-command";

/** The demonstration user's address, invented: `example.com` is reserved. */
export const DEMO_EMAIL = "demo@example.com";

/**
 * Runs `demo [password]` against a worker's database, as whoever runs an installation does on the
 * server (docs/releases.md, "Trying Gousset with invented data"; `src/image-command.ts`).
 */
export function createDemoUser(database: string, password?: string): Promise<CommandRun> {
  return runImageCommand("demo", database, password === undefined ? [] : [password]);
}

/** The password a successful run printed, on a line of its own, indented. */
export function passwordIn(stdout: string): string {
  const printed = /^ {2}(\S+)$/m.exec(stdout)?.[1];

  if (printed === undefined) {
    throw new Error("demo printed no password.");
  }

  return printed;
}
