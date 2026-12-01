import { Predicate, Schema } from "effect";

import { HELP_ACTION } from "./help";

type JsonObject = { readonly [key: string]: Schema.Json };

/** The keywords a listed input schema keeps: what the model needs to write a valid call. */
const KEPT = new Set(["type", "description", "enum", "const", "required", "default", "$ref"]);

/** Keywords whose value is a schema, or a list of schemas, compacted in turn. */
const NESTED = new Set(["items", "anyOf", "oneOf", "allOf"]);

function isJsonArray(value: Schema.Json): value is Schema.JsonArray {
  return Array.isArray(value);
}

function isJsonObject(value: Schema.Json): value is JsonObject {
  return Predicate.isObject(value) && !isJsonArray(value);
}

const isNullType = (value: Schema.Json) =>
  isJsonObject(value) && value["type"] === "null" && Object.keys(value).length === 1;

/**
 * The schema an optional field is listed with. Effect describes its JSON codec, which reads `null`
 * as a missing optional field (`anyOf: [T, null]`); tools decode with the schema itself, which
 * refuses `null`, so the listing shows `T` alone and `required` says it may be left out.
 */
function withoutNull(value: JsonObject) {
  const choices = value["anyOf"];

  if (choices === undefined || !isJsonArray(choices) || choices.length !== 2) {
    return value;
  }

  const [kept] = choices.filter((choice) => !isNullType(choice));

  if (kept === undefined || !isJsonObject(kept) || !choices.some(isNullType)) {
    return value;
  }

  const outer = Object.entries(value).filter(([key]) => key !== "anyOf");

  return Object.fromEntries([...Object.entries(kept), ...outer]);
}

function compactNested(value: Schema.Json): Schema.Json {
  return isJsonArray(value) ? value.map(compactSchema) : compactSchema(value);
}

/**
 * One JSON Schema, compacted for the listing: types, enums, required fields and descriptions are
 * kept; bounds, lengths, patterns and titles are left to the checks, whose errors say them.
 */
function compactSchema(value: Schema.Json): Schema.Json {
  if (!isJsonObject(value)) {
    return value;
  }

  const kept: { [key: string]: Schema.Json } = {};

  for (const [key, entry] of Object.entries(withoutNull(value))) {
    if (key === "properties" && isJsonObject(entry)) {
      kept[key] = Object.fromEntries(
        Object.entries(entry).map(([name, property]) => [name, compactSchema(property)]),
      );
    } else if (NESTED.has(key)) {
      kept[key] = compactNested(entry);
    } else if (KEPT.has(key)) {
      kept[key] = entry;
    }
  }

  return kept;
}

/**
 * The pagination argument every tool accepts (results.ts). It is described once, in the server
 * instructions' paragraph on long results, rather than in every tool's schema (#327).
 */
const CURSOR_PROPERTY = { type: "string" };

/**
 * What `help` reads about (tool.ts): an action or a field. Described once, in the server
 * instructions, like `cursor`, rather than in every tool's schema (#328).
 */
const ABOUT_PROPERTY = { type: "string" };

/** A schema with one of its keys given another value, in its place. */
function withEntry(value: JsonObject, key: string, entry: Schema.Json): JsonObject {
  return Object.fromEntries(
    Object.entries(value).map(([name, kept]) => [name, name === key ? entry : kept]),
  );
}

/** A choice's values with `help` among them, when the choice lists its values in an `enum`. */
function choiceWithHelp(choice: Schema.Json): Schema.Json | undefined {
  if (!isJsonObject(choice)) {
    return undefined;
  }

  const values = choice["enum"];

  return values === undefined || !isJsonArray(values)
    ? undefined
    : withEntry(choice, "enum", [...values, HELP_ACTION]);
}

/** `help` as one more choice of a list of choices, in the form of the first: its type and value. */
function helpChoice(first: Schema.Json): Schema.Json | undefined {
  if (!isJsonObject(first)) {
    return undefined;
  }

  const type = first["type"] ?? "string";

  return first["const"] === undefined ? undefined : { type, const: HELP_ACTION };
}

/**
 * The `action` field as listed, with `help`, which every tool answers, among its values, in the
 * form its values already take: an `enum`, a `const`, or choices.
 */
function withHelp(action: Schema.Json): Schema.Json {
  if (!isJsonObject(action)) {
    return action;
  }

  const values = action["enum"];

  if (values !== undefined && isJsonArray(values)) {
    return withEntry(action, "enum", [...values, HELP_ACTION]);
  }

  for (const key of ["anyOf", "oneOf"]) {
    const choices = action[key];

    if (choices !== undefined && isJsonArray(choices)) {
      // One more value of a choice that lists them, as Effect lists one literal (data's export).
      const withValue = choices.map((choice) => choiceWithHelp(choice));
      const listing = withValue.findIndex((choice) => choice !== undefined);
      const updated = withValue[listing];

      if (updated !== undefined) {
        const before = choices.slice(0, listing);
        const after = choices.slice(listing + 1);

        return withEntry(action, key, [...before, updated, ...after]);
      }

      const added = choices[0] === undefined ? undefined : helpChoice(choices[0]);

      return added === undefined ? action : withEntry(action, key, [...choices, added]);
    }
  }

  const single = action["const"];

  if (single === undefined) {
    return action;
  }

  const others = Object.entries(action).filter(([key]) => key !== "const");

  return Object.fromEntries([...others, ["enum", [single, HELP_ACTION]]]);
}

/**
 * A tool's input schema as `tools/list` shows it: the Effect schema's JSON Schema, compacted,
 * with the parts it names (an `identifier` annotation) written once under `$defs`, `help` among
 * the actions with the `about` it reads, and the `cursor` that pages long results.
 */
export function listedInputSchema(input: Schema.Top): JsonObject {
  const document = Schema.toJsonSchemaDocument(input);
  const root = compactSchema(Schema.decodeUnknownSync(Schema.Json)(document.schema));

  if (!isJsonObject(root)) {
    throw new Error("A tool's input must be an object schema (a Schema.Struct).");
  }

  const declared = root["properties"];
  const properties = declared !== undefined && isJsonObject(declared) ? declared : {};

  const definitions = Object.entries(document.definitions).map(
    ([name, definition]): [string, Schema.Json] => [
      name,
      compactSchema(Schema.decodeUnknownSync(Schema.Json)(definition)),
    ],
  );

  const listed: { [key: string]: Schema.Json } = Object.fromEntries(Object.entries(root));

  listed["properties"] = Object.fromEntries([
    ...Object.entries(properties).map(([name, property]): [string, Schema.Json] => [
      name,
      name === "action" ? withHelp(property) : property,
    ]),
    ["about", ABOUT_PROPERTY],
    ["cursor", CURSOR_PROPERTY],
  ]);

  if (definitions.length > 0) {
    listed["$defs"] = Object.fromEntries(definitions);
  }

  return listed;
}
