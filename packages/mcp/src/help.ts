/**
 * The `help` action every family tool answers itself (docs/mcp.md, §6, lead 2): the detail a
 * description leaves out, read on demand. The texts are the tools' own; this file only lays them
 * out, so that `help` has no logic of its own.
 */

/** The action the framework adds to every tool. */
export const HELP_ACTION = "help";

/** One action's help, as a tool declares it. */
export type ActionHelp = {
  readonly name: string;
  /** What it does, in one line: `help` without `about` lists them. */
  readonly line: string;
  /** Its examples, edge cases and fields' details, read with `about` set to the action. */
  readonly detail: string | undefined;
  /** A valid call of the action, written in full. */
  readonly call: string | undefined;
};

/** A field's help: its details, read with `about` set to the field. */
export type FieldHelp = { readonly name: string; readonly text: string };

/** Everything a tool's `help` answers from. */
export type HelpTexts = {
  readonly tool: string;
  readonly actions: ReadonlyArray<ActionHelp>;
  readonly fields: ReadonlyArray<FieldHelp>;
};

/** The call that reads a tool's help, about one action or field when `about` is given. */
export function helpCall(tool: string, about: string | undefined): string {
  const call = about === undefined ? { action: HELP_ACTION } : { action: HELP_ACTION, about };

  return `${tool} ${JSON.stringify(call)}`;
}

/** `help` without `about`: the tool's actions, one line each, and how to read on. */
export function helpIndex(help: HelpTexts): string {
  const [first] = help.actions;
  const fields = help.fields.map((field) => field.name);
  const readOn = `For an action's or a field's detail and the call to make: ${helpCall(help.tool, first?.name)}`;

  const lines = [
    `${help.tool}: its actions, one line each.`,
    ...help.actions.map((action) => `- ${action.name}: ${action.line}`),
  ];

  if (fields.length > 0) {
    lines.push(`Fields with help: ${fields.join(", ")}.`);
  }

  return [...lines, readOn].join("\n");
}

/** The names `about` takes: the actions, then the fields with help. */
export function helpTopics(help: HelpTexts): ReadonlyArray<string> {
  return [...help.actions.map((action) => action.name), ...help.fields.map((field) => field.name)];
}

/** `help` with `about`: that action's or field's text, or undefined for a name it does not know. */
export function helpAbout(help: HelpTexts, about: string): string | undefined {
  const action = help.actions.find((candidate) => candidate.name === about);

  if (action !== undefined) {
    const parts = [`${help.tool} ${action.name}: ${action.line}`];

    if (action.detail !== undefined) {
      parts.push(action.detail);
    }

    if (action.call !== undefined) {
      parts.push(`A call: ${action.call}`);
    }

    return parts.join("\n\n");
  }

  const field = help.fields.find((candidate) => candidate.name === about);

  return field === undefined ? undefined : `${help.tool}, the field ${field.name}: ${field.text}`;
}

/** The refusal of an `about` the tool has no help for: the names it takes, and a valid call. */
export function unknownAbout(help: HelpTexts, about: string): string {
  return `${JSON.stringify(about)} is neither an action of ${help.tool} nor a field with help. about takes one of: ${helpTopics(help).join(", ")}.`;
}
