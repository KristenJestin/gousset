import { Effect, Schema } from "effect";
import { describe, expect, test } from "vite-plus/test";

import { listedInputSchema } from "./listing";
import { ERROR_LIMIT, RESULT_LIMIT } from "./results";
import { callText, connectInProcess } from "./test-client";
import type { Revision } from "./test-client";
import { ToolRefusal, defineTool, runAlone } from "./tool";
import type { CallOutcome, CallObserver, Caller } from "./tool";

// A tool made for these tests only: one read, one write, a long read, a refusal and a failure, so
// that the framework's rules are proved before the real tools need each of them.
const NoteTitle = Schema.String.check(Schema.isMinLength(1)).annotate({
  identifier: "NoteTitle",
  description: "A note's title, as written.",
});

const NotesInput = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({ action: Schema.Literal("long") }),
  Schema.Struct({ action: Schema.Literal("add"), title: NoteTitle }),
  Schema.Struct({ action: Schema.Literal("refuse"), title: NoteTitle }),
  Schema.Struct({ action: Schema.Literal("break") }),
]);

const notes = defineTool({
  name: "notes",
  title: "Notes",
  description: "Test notes.",
  idempotent: false,
  input: NotesInput,
  example: { action: "add", title: "Groceries" },
  access: { list: "read", long: "read", add: "write", refuse: "read", break: "read" },
  help: {
    actions: {
      list: { line: "the notes." },
      long: { line: "a long result.", detail: "x\n".repeat(15_000) },
      add: {
        line: "adds a note (writes).",
        detail: "A title is one line, as written.",
        example: { action: "add", title: "Groceries" },
      },
      refuse: { line: "a refusal." },
      break: { line: "a failure." },
    },
    fields: { title: "A note's title, one line." },
  },
  run: (input) => {
    switch (input.action) {
      case "list": {
        return Effect.succeed("Groceries\nRent");
      }

      case "long": {
        return Effect.succeed(
          Array.from({ length: 2000 }, (_, line) => `Line ${line}: ${"x".repeat(20)}`).join("\n"),
        );
      }

      case "add": {
        return Effect.succeed(`Added ${input.title}.`);
      }

      case "refuse": {
        return Effect.fail(
          new ToolRefusal({
            message: `No note is called ${input.title}.`,
            example: 'notes {"action":"list"}',
          }),
        );
      }

      case "break": {
        return Effect.die(new Error("a database connection broke at /srv/secret/path"));
      }
    }
  },
});

const timer = defineTool({
  name: "timer",
  title: "Timer",
  description: "Test timer.",
  idempotent: true,
  input: Schema.Struct({
    action: Schema.Literal("show"),
    label: Schema.optional(Schema.String.annotate({ description: "A label." })),
  }),
  example: { action: "show" },
  access: { show: "read" },
  help: { actions: { show: { line: "shows nothing." } } },
  run: () => Effect.succeed("Nothing."),
});

function connect(caller: Caller, revision: Revision, observe?: CallObserver) {
  return connectInProcess(
    { tools: [notes, timer], instructions: "Test instructions.", version: "0.0.0" },
    { run: runAlone, observe },
    caller,
    revision,
  );
}

const reader: Caller = { userId: "user-1", canWrite: false, currency: "EUR" };
const writer: Caller = { userId: "user-1", canWrite: true, currency: "EUR" };

type Connected = Awaited<ReturnType<typeof connect>>;

function call(client: Connected, args: { [key: string]: string }) {
  return callText(client, "notes", args);
}

describe("both protocol revisions", () => {
  test("list the same tools in the same order", async () => {
    const legacy = await connect(reader, "2025-11-25");
    const modern = await connect(reader, "2026-07-28");

    expect(legacy.getNegotiatedProtocolVersion()).toBe("2025-11-25");
    expect(modern.getNegotiatedProtocolVersion()).toBe("2026-07-28");

    const legacyTools = (await legacy.listTools()).tools;
    const modernTools = (await modern.listTools()).tools;

    expect(legacyTools.map((tool) => tool.name)).toStrictEqual(["notes", "timer"]);
    expect(modernTools).toStrictEqual(legacyTools);
  });

  test("carry the instructions", async () => {
    const legacy = await connect(reader, "2025-11-25");

    expect(legacy.getInstructions()).toBe("Test instructions.");
  });
});

describe("the listing", () => {
  test("states every annotation, openWorldHint false", async () => {
    const client = await connect(reader, "2025-11-25");
    const [listed, shown] = (await client.listTools()).tools;

    expect(listed?.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });

    expect(shown?.annotations).toStrictEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  test("writes named parts once under $defs and leaves bounds to the checks", async () => {
    const client = await connect(reader, "2025-11-25");
    const [listed] = (await client.listTools()).tools;
    const schema = JSON.stringify(listed?.inputSchema);

    expect(listed?.inputSchema.$defs).toHaveProperty("NoteTitle");
    expect(schema).not.toContain("minLength");
    expect(schema).toContain("A note's title, as written.");
    expect(listed?.inputSchema.properties).toHaveProperty("cursor");
  });

  test("lists an optional argument as its own type, without null", async () => {
    const client = await connect(reader, "2025-11-25");
    const [, shown] = (await client.listTools()).tools;

    expect(shown?.inputSchema.properties?.["label"]).toStrictEqual({
      type: "string",
      description: "A label.",
    });
    expect(shown?.inputSchema.required).toStrictEqual(["action"]);
  });

  test("lists help as one more value of an action of a single value, as data's", () => {
    const listed = listedInputSchema(
      Schema.Struct({
        action: Schema.Literals(["export"]).annotate({ description: "See the description." }),
      }),
    );

    expect(JSON.stringify(listed.properties)).toContain('"enum":["export","help"]');
  });

  test("grows by help among the actions and the about it reads, nothing more", async () => {
    const client = await connect(reader, "2025-11-25");
    const [, shown] = (await client.listTools()).tools;

    expect(shown?.inputSchema.properties).toStrictEqual({
      action: { type: "string", enum: ["show", "help"] },
      label: { type: "string", description: "A label." },
      about: { type: "string" },
      cursor: { type: "string" },
    });
  });
});

describe("help", () => {
  test("without about lists the actions, one line each, and the call that reads one", async () => {
    const client = await connect(reader, "2025-11-25");
    const { text, isError } = await call(client, { action: "help" });

    expect(isError).toBe(false);
    expect(text).toContain("- list: the notes.");
    expect(text).toContain("- add: adds a note (writes).");
    expect(text).toContain("Fields with help: title.");
    expect(text).toContain('notes {"action":"help","about":"list"}');
  });

  test("about an action answers its text and a call, to a read-only token", async () => {
    const client = await connect(reader, "2025-11-25");

    expect(await call(client, { action: "help", about: "add" })).toStrictEqual({
      text: 'notes add: adds a note (writes).\n\nA title is one line, as written.\n\nA call: notes {"action":"add","title":"Groceries"}',
      isError: false,
    });
  });

  test("about a field answers its text", async () => {
    const client = await connect(reader, "2025-11-25");

    expect(await call(client, { action: "help", about: "title" })).toStrictEqual({
      text: "notes, the field title: A note's title, one line.",
      isError: false,
    });
  });

  test("an unknown about is refused with the names it takes and a valid call", async () => {
    const client = await connect(reader, "2025-11-25");
    const wrong = await call(client, { action: "help", about: "delete" });

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("list, long, add, refuse, break, title");
    expect(wrong.text).toContain('A valid call: notes {"action":"help","about":"list"}');
    expect(wrong.text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("a long help is paged, the next call written in full", async () => {
    const client = await connect(reader, "2025-11-25");
    const first = await call(client, { action: "help", about: "long" });

    expect(first.text.length).toBeLessThanOrEqual(RESULT_LIMIT);
    expect(first.text).toContain(
      'Read on with: notes {"action":"help","about":"long","cursor":"2"}',
    );

    const second = await call(client, { action: "help", about: "long", cursor: "2" });

    expect(second.isError).toBe(false);
    expect(second.text).toContain("the last.");
  });
});

describe.each(["2025-11-25", "2026-07-28"] as const)("a call under %s", (revision) => {
  test("a read-only token is refused a write, and told how to get it", async () => {
    const client = await connect(reader, revision);
    const refused = await call(client, { action: "add", title: "Groceries" });

    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("allowed to read only");
    expect(refused.text).toContain("Read and write");
  });

  test("a read and write token writes", async () => {
    const client = await connect(writer, revision);

    expect(await call(client, { action: "add", title: "Groceries" })).toStrictEqual({
      text: "Added Groceries.",
      isError: false,
    });
  });

  test("a read-only token reads", async () => {
    const client = await connect(reader, revision);

    expect(await call(client, { action: "list" })).toStrictEqual({
      text: "Groceries\nRent",
      isError: false,
    });
  });
});

describe("errors", () => {
  test("wrong arguments say what is wrong, with a valid call", async () => {
    const client = await connect(writer, "2025-11-25");
    const wrong = await call(client, { action: "add", title: "" });

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("The arguments of notes are not valid");
    expect(wrong.text).toContain('A valid call: notes {"action":"add","title":"Groceries"}');
    expect(wrong.text).toContain('Help: notes {"action":"help","about":"add"}');
    expect(wrong.text.length).toBeLessThan(ERROR_LIMIT);
  });

  test("an unknown action is refused with a valid call and the tool's help", async () => {
    const client = await connect(writer, "2025-11-25");
    const wrong = await call(client, { action: "delete" });

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("A valid call:");
    expect(wrong.text).toContain('Help: notes {"action":"help"}');
  });

  test("a refusal keeps the tool's own words and example", async () => {
    const client = await connect(reader, "2025-11-25");
    const refused = await call(client, { action: "refuse", title: "Taxes" });

    expect(refused).toStrictEqual({
      text: 'No note is called Taxes.\nA valid call: notes {"action":"list"}',
      isError: true,
    });
  });

  test("a failure carries no trace nor detail", async () => {
    const client = await connect(reader, "2025-11-25");
    const failed = await call(client, { action: "break" });

    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("an error on its side");
    expect(failed.text).not.toContain("/srv/secret/path");
    expect(failed.text).not.toContain("at ");
  });
});

describe("a long result", () => {
  test("is paged, each part under the limit, with the next call written in full", async () => {
    const client = await connect(reader, "2025-11-25");
    const parts: Array<string> = [];
    let next: { [key: string]: string } | undefined = { action: "long" };

    while (next !== undefined) {
      const { text, isError } = await call(client, next);

      expect(isError).toBe(false);
      expect(text.length).toBeLessThanOrEqual(RESULT_LIMIT);
      parts.push(text);

      const written = /Read on with: notes (\{.*\})\)$/.exec(text)?.[1];

      next =
        written === undefined
          ? undefined
          : Schema.decodeUnknownSync(
              Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
            )(written);
    }

    expect(parts.length).toBeGreaterThan(1);
    expect(parts.at(-1)).toContain("the last.");
    expect(parts.join("\n")).toContain("Line 1999:");
  });

  test("a cursor past the end is refused, saying how to start again", async () => {
    const client = await connect(reader, "2025-11-25");
    const wrong = await call(client, { action: "long", cursor: "99" });

    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("without a cursor");
  });
});

describe("telemetry", () => {
  test("observes the tool, the action and the outcome, never an argument nor a result", async () => {
    const seen: Array<{ tool: string; action: string; outcome: CallOutcome }> = [];

    const observe: CallObserver = (call, run) =>
      run((action, outcome) => {
        seen.push({ tool: call.tool, action, outcome });
      });

    const client = await connect(reader, "2025-11-25", observe);

    await call(client, { action: "list" });
    await call(client, { action: "add", title: "Groceries" });
    await call(client, { action: "refuse", title: "Taxes" });
    await call(client, { action: "break" });
    await call(client, { action: "nope" });
    await call(client, { action: "help" });
    await call(client, { action: "help", about: "nope" });

    expect(seen).toStrictEqual([
      { tool: "notes", action: "list", outcome: "ok" },
      { tool: "notes", action: "add", outcome: "forbidden" },
      { tool: "notes", action: "refuse", outcome: "refused" },
      { tool: "notes", action: "break", outcome: "failed" },
      { tool: "notes", action: "unknown", outcome: "invalid" },
      { tool: "notes", action: "help", outcome: "ok" },
      { tool: "notes", action: "help", outcome: "refused" },
    ]);
  });
});
