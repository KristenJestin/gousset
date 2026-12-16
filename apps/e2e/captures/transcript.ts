import type { Schema } from "effect";

// The agent transcript of the README's pictures (#585): calls a real MCP client made to the app,
// each followed by the server's own text answer, laid out as a page in the app's dark theme (its
// own stylesheet, so its fonts and colours). Nothing in it is written here but the layout and a
// one-word label per step: an answer is cut to its first lines, with a visible "…", never edited.

/** One call of the agent's and what the server answered. */
export type Step = {
  /** One word, in the picture's language. */
  readonly label: string;
  readonly tool: string;
  readonly args: { readonly [key: string]: Schema.Json };
  /** The server's text, as the MCP client read it. */
  readonly answer: string;
  /** How many of its lines the picture shows. */
  readonly lines: number;
};

/** What the page is drawn from. */
export type Transcript = {
  /** The `lang` of the page: `en` or `fr`. */
  readonly language: string;
  /** The app's own stylesheets, absolute. */
  readonly stylesheets: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<Step>;
};

/** A line's or a rule's handle: a UUID, drawn anew on every run. */
const HANDLE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const escaped = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * The text, escaped, each handle kept in the page but drawn as a blank of its own width: the
 * database draws a new one on every run, and the two runs must draw the same pixels.
 */
const withHandles = (text: string) =>
  escaped(text).replaceAll(HANDLE, (handle) => `<span class="handle">${handle}</span>`);

/** The first `count` lines of an answer, and whether some were left out. */
function firstLines(answer: string, count: number) {
  const lines = answer.split("\n");

  return { text: lines.slice(0, count).join("\n"), cut: lines.length > count };
}

function stepHtml(step: Step, index: number): string {
  const shown = firstLines(step.answer, step.lines);
  const more = shown.cut ? `\n<span class="more">…</span>` : "";

  return `<section class="step">
  <p class="label">${String(index + 1)} · ${escaped(step.label)}</p>
  <pre class="call"><span class="tool">${escaped(step.tool)}</span> ${withHandles(JSON.stringify(step.args))}</pre>
  <pre class="answer">${withHandles(shown.text)}${more}</pre>
</section>`;
}

/** The page: every step in order, in the app's dark theme. */
export function transcriptHtml(transcript: Transcript): string {
  const links = transcript.stylesheets
    .map((href) => `<link rel="stylesheet" href="${escaped(href)}">`)
    .join("\n");

  return `<!doctype html>
<html lang="${transcript.language}" data-color-scheme="dark" class="dark">
<head>
<meta charset="utf-8">
<title>MCP</title>
${links}
<style>
  body { margin: 0; background: var(--background); color: var(--foreground); font-family: var(--font-sans); }
  main { box-sizing: border-box; width: 1440px; padding: 48px 120px; display: flex; flex-direction: column; gap: 20px; }
  .step { border: 1px solid var(--border); border-radius: 12px; background: var(--card); padding: 20px 24px; display: flex; flex-direction: column; gap: 12px; }
  .label { margin: 0; font-size: 13px; font-weight: 500; color: var(--muted-foreground); }
  pre { margin: 0; font-family: var(--font-mono, ui-monospace, monospace); font-size: 13px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
  .call { color: var(--primary); }
  .tool { font-weight: 600; }
  .answer { color: var(--soft-foreground); border-top: 1px solid var(--border); padding-top: 12px; }
  .handle { white-space: nowrap; color: transparent; background: var(--muted); border-radius: 4px; }
  .more { color: var(--muted-foreground); }
</style>
</head>
<body><main>
${transcript.steps.map(stepHtml).join("\n")}
</main></body>
</html>`;
}
