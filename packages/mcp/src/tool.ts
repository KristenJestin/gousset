import type { McpServer, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { Cause, Data, Effect, Exit, Option, Schema } from "effect";

import { HELP_ACTION, helpAbout, helpCall, helpIndex, unknownAbout } from "./help";
import type { HelpTexts } from "./help";
import { listedInputSchema } from "./listing";
import { errorText, pageOf } from "./results";

/** What an action does to the user's data: a write needs the write scope. */
export type Access = "read" | "write";

/** Who calls, as the door verified it from their token. */
export type Caller = {
  readonly userId: string;
  /** The token was granted the write scope on the consent page. */
  readonly canWrite: boolean;
  /**
   * The user's own currency (`auth_user.currency`), an ISO 4217 code: the one fixed benchmarks are
   * written in. The door reads it with the grant, once per call.
   */
  readonly currency: string;
  /**
   * The grant (the user's consent to the client) the token came with: a file upload belongs to
   * it (#129). The door always gives it; a test of a tool that makes none may leave it out.
   */
  readonly grantId?: string;
  /** The app's own address (`https://gousset.example.com`), which a file upload's starts with. */
  readonly origin?: string;
};

/**
 * A refusal a tool answers with: what is wrong and what to do instead. `example` is a valid call
 * when the fix is a different argument.
 */
export class ToolRefusal extends Data.TaggedError("ToolRefusal")<{
  readonly message: string;
  readonly example?: string;
}> {}

/** How a call ended, for its span: never its arguments nor its result (docs/mcp.md, rule 16). */
export type CallOutcome = "ok" | "refused" | "invalid" | "forbidden" | "failed";

/**
 * Observes one call: the tool, the action (once the arguments name a valid one) and how it ended.
 * The door gives it a span per call; tests give it a recorder.
 */
export type CallObserver = <A>(
  call: { readonly tool: string },
  run: (report: (action: string, outcome: CallOutcome) => void) => Promise<A>,
) => Promise<A>;

export const unobserved: CallObserver = (_call, run) => run(() => undefined);

/**
 * Runs a tool's effect with the services it needs (`R`): the app's runtime, the same one its
 * server functions use, so that both read the same store.
 */
export type Runner<R> = <A, E>(effect: Effect.Effect<A, E, R>) => Promise<Exit.Exit<A, E>>;

/** Runs an effect that needs no service. */
export const runAlone: Runner<never> = (effect) => Effect.runPromiseExit(effect);

/**
 * A family tool (docs/mcp.md, "Tools"): one concept, its actions behind `action`.
 *
 * - `description` says what it does, when to use it rather than another tool, its effects and
 *   refusals, the important part first, with a valid call where an argument is easy to get wrong.
 * - `input` is an Effect `Schema.Struct` with an `action` field; fields named with an
 *   `identifier` annotation are listed once under `$defs`.
 * - `access` says, per action, whether it reads or writes: a write is refused to a token without
 *   the write scope, and the annotations follow from it.
 * - `run` calls the packages, no logic of its own, and answers text: names, not ids.
 * - `help` holds, per action and optionally per field, the detail the framework answers to
 *   `{"action":"help"}` (docs/mcp.md, §6): a text of the description may move there, never be lost.
 */
export type ToolSpec<Input extends { readonly action: string }, Encoded, R> = {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** Repeating a call with the same arguments changes nothing more. */
  readonly idempotent: boolean;
  readonly input: Schema.Codec<Input, Encoded>;
  /** A valid call, written in the errors that come from wrong arguments. */
  readonly example: Encoded;
  readonly access: { readonly [A in Input["action"]]: Access };
  readonly help: {
    readonly actions: { readonly [A in Input["action"]]: ActionHelpSpec<Encoded> };
    /** A field's details, read with `about` set to its name. */
    readonly fields?: { readonly [F in FieldOf<Encoded>]?: string };
  };
  readonly run: (input: Input, caller: Caller) => Effect.Effect<string, ToolRefusal, R>;
};

/** A field of a tool's arguments but `action`, in any of its shapes when they are a union. */
type FieldOf<Encoded> = Encoded extends Encoded
  ? Exclude<keyof Encoded & string, "action">
  : never;

/** One action's help, as a tool writes it. */
export type ActionHelpSpec<Encoded> = {
  /** What the action does, in one line: `{"action":"help"}` lists them. */
  readonly line: string;
  /** Its examples, edge cases and fields' details: `{"action":"help","about":"<action>"}`. */
  readonly detail?: string;
  /** A valid call of the action, written after its detail. */
  readonly example?: Encoded;
};

/** A tool as the server lists and calls it, its input's types erased; `R`, the services it needs. */
export type Tool<R = never> = {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: false;
  };
  readonly inputSchema: ReturnType<typeof listedInputSchema>;
  readonly register: (
    server: McpServer,
    caller: Caller,
    observe: CallObserver,
    run: Runner<R>,
  ) => void;
};

const WRITE_REFUSED =
  "This action writes to your Gousset data, and this connection was allowed to read only. To allow writes, disconnect Gousset in your MCP client (or revoke the client in Gousset, Settings, Connected clients), connect again, and choose Read and write on Gousset's consent page.";

const FAILED =
  "Gousset could not answer this call: an error on its side. Try again; if it keeps failing, tell the administrator of this Gousset installation.";

const Cursor = Schema.Struct({ cursor: Schema.optional(Schema.String) });

/** A call that names an action, valid or not: a wrong one's error points to that action's help. */
const Named = Schema.Struct({ action: Schema.String });

/** A call of `help`, which every tool answers the same way, before its own arguments are read. */
const HelpInput = Schema.Struct({
  action: Schema.Literal(HELP_ACTION),
  about: Schema.optional(Schema.String),
  cursor: Schema.optional(Schema.String),
});

type CallResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

const text = (body: string): CallResult => ({ content: [{ type: "text", text: body }] });

const error = (body: string): CallResult => ({
  content: [{ type: "text", text: body }],
  isError: true,
});

/** What a decoding failure says, never a trace. */
function issueText<E>(cause: Cause.Cause<E>): string {
  const issue = Cause.squash(cause);

  return issue instanceof Error ? issue.message : "they do not match its input schema";
}

export function defineTool<Input extends { readonly action: string }, Encoded, R = never>(
  spec: ToolSpec<Input, Encoded, R>,
): Tool<R> {
  const accesses: ReadonlyArray<Access> = Object.values(spec.access);
  const readOnly = accesses.every((access) => access === "read");
  const inputSchema = listedInputSchema(spec.input);
  const encode = Schema.encodeSync(spec.input);
  const callOf = (encoded: Encoded) => `${spec.name} ${JSON.stringify(encoded)}`;
  const example = callOf(spec.example);

  // The SDK gets the listed JSON Schema and a pass-through check: arguments are decoded below, so
  // that a wrong argument gets Gousset's own error, with a valid call.
  const sdkSchema: StandardSchemaWithJSON = {
    "~standard": {
      version: 1,
      vendor: "gousset",
      validate: (value) => ({ value }),
      jsonSchema: { input: () => inputSchema, output: () => inputSchema },
    },
  };

  const decode = Schema.decodeUnknownExit(spec.input);
  const cursorOf = Schema.decodeUnknownOption(Cursor);
  const namedOf = Schema.decodeUnknownOption(Named);
  const decodeHelp = Schema.decodeUnknownExit(HelpInput);

  // In the order the tool writes them, which the index keeps.
  const actions = Object.entries<ActionHelpSpec<Encoded>>(spec.help.actions);
  const fields = Object.entries<string | undefined>(spec.help.fields ?? {});

  const help: HelpTexts = {
    tool: spec.name,
    actions: actions.map(([name, action]) => ({
      name,
      line: action.line,
      detail: action.detail,
      call: action.example === undefined ? undefined : callOf(action.example),
    })),
    fields: fields.flatMap(([name, said]) => (said === undefined ? [] : [{ name, text: said }])),
  };

  const actionNames = new Set(help.actions.map((action) => action.name));

  /**
   * The answer to `help`: the framework's own, the same for every tool, a read whatever the
   * token's scope. Paged as any result, the next call written in full.
   */
  const answerHelp = (
    asked: typeof HelpInput.Type,
    report: (action: string, outcome: CallOutcome) => void,
  ): CallResult => {
    const answer = asked.about === undefined ? helpIndex(help) : helpAbout(help, asked.about);

    if (answer === undefined) {
      report(HELP_ACTION, "refused");

      const valid = helpCall(spec.name, help.actions[0]?.name);

      return error(errorText(unknownAbout(help, asked.about ?? ""), valid));
    }

    const nextCall = (next: string) =>
      `${spec.name} ${JSON.stringify({ action: HELP_ACTION, about: asked.about, cursor: next })}`;

    const page = pageOf(answer, asked.cursor, nextCall);

    if ("outOfRange" in page) {
      report(HELP_ACTION, "invalid");

      const message = `This cursor is past the end: the help has ${page.outOfRange} part(s). Make the call again without a cursor to start from the first.`;

      return error(errorText(message, helpCall(spec.name, asked.about)));
    }

    report(HELP_ACTION, "ok");

    return text(page.text);
  };

  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    annotations: {
      readOnlyHint: readOnly,
      destructiveHint: !readOnly,
      idempotentHint: spec.idempotent,
      openWorldHint: false,
    },
    inputSchema,
    register: (server, caller, observe, run) => {
      server.registerTool(
        spec.name,
        {
          title: spec.title,
          description: spec.description,
          inputSchema: sdkSchema,
          annotations: {
            readOnlyHint: readOnly,
            destructiveHint: !readOnly,
            idempotentHint: spec.idempotent,
            openWorldHint: false,
          },
        },
        (args) =>
          observe({ tool: spec.name }, async (report) => {
            const named = Option.getOrUndefined(namedOf(args))?.action;

            if (named === HELP_ACTION) {
              const asked = decodeHelp(args);

              if (Exit.isSuccess(asked)) {
                return answerHelp(asked.value, report);
              }

              report(HELP_ACTION, "invalid");

              const message = `The arguments of the help of ${spec.name} are not valid: ${issueText(asked.cause)}.`;

              return error(errorText(message, helpCall(spec.name, undefined)));
            }

            const decoded = decode(args);

            if (Exit.isFailure(decoded)) {
              report("unknown", "invalid");

              // That action's help, or the tool's when the call names none of its actions.
              const about = named !== undefined && actionNames.has(named) ? named : undefined;
              const message = `The arguments of ${spec.name} are not valid: ${issueText(decoded.cause)}.`;

              return error(errorText(message, example, helpCall(spec.name, about)));
            }

            const input = decoded.value;
            const action: Input["action"] = input.action;

            if (spec.access[action] === "write" && !caller.canWrite) {
              report(action, "forbidden");

              return error(errorText(WRITE_REFUSED, undefined));
            }

            const cursor = Option.flatMap(cursorOf(args), ({ cursor: given }) =>
              Option.fromUndefinedOr(given),
            );

            const answered = await run(spec.run(input, caller));

            if (Exit.isSuccess(answered)) {
              const page = pageOf(answered.value, Option.getOrUndefined(cursor), (next) =>
                callOf({ ...encode(input), cursor: next }),
              );

              if ("outOfRange" in page) {
                report(action, "invalid");

                return error(
                  errorText(
                    `This cursor is past the end: the result has ${page.outOfRange} part(s). Make the call again without a cursor to start from the first.`,
                    example,
                  ),
                );
              }

              report(action, "ok");

              return text(page.text);
            }

            const refusal = Cause.findErrorOption(answered.cause);

            if (Option.isSome(refusal)) {
              report(action, "refused");

              return error(errorText(refusal.value.message, refusal.value.example));
            }

            report(action, "failed");

            return error(FAILED);
          }),
      );
    },
  };
}
