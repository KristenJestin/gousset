# Wireframes: the 1.0 screens to rethink

Grey wireframes of the four screens the inventory ([`docs/design/inventory.md`](../../design/inventory.md))
says to rethink whole, for the maintainer to validate before any look is chosen or any code is
changed (#496). Open [`index.html`](index.html) in a browser: no build, no server.

- Plain HTML and CSS. A small script (`assets/proto.js`, carried over from 0.2) switches the
  theme, the width (1440 or 390 px) and the states shown, and stamps each page's content, written
  once in a `<template>`, into the desktop and the phone frames, so both always show the same
  figures.
- **Greys only**: the theme's tokens, copied from `packages/ui/src/styles/globals.css`
  (`assets/proto.css`, as 0.2 did), and the wireframes' own pieces in `assets/wire.css`. The
  violet primary marks the one main action of a screen; no money colour, no palette.
- Every name, file, label and amount is invented, on the inventory's users (Morgan, Alex, Sam) and
  its day, Monday, December 7, 2026. The figures agree across the pages.
- Each page has a side panel: each decision numbered as on the screen, the inventory rows it
  answers, the alternatives rejected, and what is left for later. The index lists every "wrong" and
  "noise" row of the four screens and where it is answered.
- `shots/` holds previews of each page at 1440 and 390 px, full and empty, taken headless from
  these pages (`?shot&view=phone&state=empty` and the like).

## The look (#505)

The grey wireframes above were validated (Kris, 2026-12-08); #505 adds their look, without
moving a block. Every page's toolbar now has **Grey / Look** (Look by default; Grey is the
validated wireframe, pixel for pixel) and **Vision: Typical / Deuteranopia** (a filter over the
frames, Machado 2009, severity 1). Each page's side panel says, in Look, what each colour means
there and what was rejected. [`05-scale.html`](05-scale.html) lists every token, its meaning and
its contrast in light and dark, measured in the browser, and the distances that matter with
deuteranopia. `shots/look/` holds previews of each screen, light and dark, at 1440 and 390 px.

- `assets/look.css`: the proposed tokens, applied under `[data-look="look"]`, then the
  wireframes' grey pieces dressed by meaning (a page only gained classes such as `m-spent`,
  `pal-green`, `warn-pill`, which draw nothing in Grey).
- `assets/proto.js`: the two switches, `?look=grey|look` and `?vision=deutan` from the address,
  a threshold per measured pair (`data-min`), and the OKLab distances (`data-delta`).

### The palette, one colour one meaning

| Token | Light | Dark | Means, and only that |
| --- | --- | --- | --- |
| `--primary` | `#6a44c8` | `#b49af7` | what to do next (the brand, unchanged) |
| `--money-spent` | `#0d448e` | `#498bdc` | spent, money out for good: a deep blue (was orange) |
| `--money-saved` | `#107c73` | `#69d3c6` | set aside: a teal, lighter than spent |
| `--money-left` | `#919199` | `#717178` | left, what remains: a grey, no hue |
| `--amount-in` | `#0d7435` | `#67d283` | money in, on an amount with its + |
| `--money-income` | `#1d7d3e` | `#67d283` | income as a role (incomes to come) |
| `--warning` | `#fdce4e` | `#f0c551` | something waits for a look: a fill under `--warning-foreground` (the ink), never amber text |
| `--destructive` | `#c22826` | `#f2716a` | an error (unchanged) |
| `--success` | `#5f5f68` | `#a3a4ac` | done: quiet, the muted grey (was khaki) |
| `--chart-1` | `#18181e` | `#e7e7ed` | a chart's series: the ink (was spent) |
| `--chart-2` | `#5f5f68` | `#a3a4ac` | a reference, dotted: a cap, an average |
| `--money-restricted` | `#62626a` | `#9d9ea5` | money apart: the hatching's stroke |
| `--palette-*` | twelve keys | | a category's or a name's own; orange, amber, olive redrawn, grey cooled |
| `--background` · `--card` · `--muted` | `#f6f6f9` · `#ffffff` · `#ececf0` | `#0f0f12` · `#19191c` · `#242427` | surfaces, now cool greys (hue 285; were warm, hue 75) |
| `--foreground` · `--muted-foreground` | `#18181e` · `#5f5f68` | `#e7e7ed` · `#a3a4ac` | text |

Contrast, measured in the browser (the scale page): every text pair 4.5:1 or more in both
schemes (the lowest: `--palette-amber` on its tile in a band, 4.52:1, light); every mark 3:1 or more (the lowest: `--money-left` on a
block, 3.12:1, light); the amber fill carries the ink at 11.91:1 (light) and 11.66:1 (dark);
`--popover-border` keeps 1.74:1 or more. With deuteranopia (OKLab distance), the money roles stay
0.13 or more apart, the ink and what was put in 0.13 or more, spent and the primary 0.11; money
in and an error do not (0.07): they never meet, and an error has its icon and words.

### The diff of `globals.css`, _proposed_

Not applied: `packages/ui` changes once the look is validated, with `contrast.test.ts`.

```diff
--- a/packages/ui/src/styles/globals.css
+++ b/packages/ui/src/styles/globals.css
@@ -40,7 +40,8 @@
   }
 }
 
-/* The palette. Each token is `light-dark(light, dark)`. Text and surfaces are warm greys; colour
+/* The palette. Each token is `light-dark(light, dark)`. Text and surfaces are cool greys, the
+   violet's hue at a trace of chroma (#505: warm greys read as beige and taupe beside the data); colour
    is for data (docs/design.md, "Colour"). Every text pair is 4.5:1 or more in both schemes:
    `src/lib/contrast.test.ts` measures them from this file, and the "Theme/Tokens" story lists
    the figures. */
@@ -50,45 +51,45 @@
   --brand-dark: #b49af7;
 
   /* Interface: shadcn's names. Blocks sit one step above the background. */
-  --background: light-dark(oklch(0.975 0.003 85), oklch(0.17 0.006 75));
-  --foreground: light-dark(oklch(0.21 0.01 75), oklch(0.93 0.012 85));
-  --card: light-dark(oklch(1 0 0), oklch(0.215 0.006 75));
+  --background: light-dark(oklch(0.975 0.003 285), oklch(0.17 0.006 285));
+  --foreground: light-dark(oklch(0.21 0.012 285), oklch(0.93 0.008 285));
+  --card: light-dark(oklch(1 0 0), oklch(0.215 0.006 285));
   --card-foreground: var(--foreground);
-  --popover: light-dark(oklch(1 0 0), oklch(0.24 0.006 75));
+  --popover: light-dark(oklch(1 0 0), oklch(0.24 0.006 285));
   --popover-foreground: var(--foreground);
   /* Floating surfaces (menus, popovers, lists, tooltips, toasts, dialogs) stand out from the page
      (docs/design.md, "Floating surfaces"): an edge darker than the blocks' border in light and
      lighter in dark, 1.7:1 or more on the page, the blocks, the sidebar and their own inside
      (`src/lib/contrast.test.ts`); and a shadow that is deeper in dark, where a soft one is lost
      on the near-black page. */
-  --popover-border: light-dark(oklch(0.8 0.008 85), oklch(0.4 0.008 75));
+  --popover-border: light-dark(oklch(0.8 0.008 285), oklch(0.4 0.008 285));
   --popover-shadow:
-    0 1px 2px light-dark(oklch(0.21 0.01 75 / 0.08), oklch(0 0 0 / 0.4)),
-    0 10px 28px -6px light-dark(oklch(0.21 0.01 75 / 0.18), oklch(0 0 0 / 0.7));
+    0 1px 2px light-dark(oklch(0.21 0.012 285 / 0.08), oklch(0 0 0 / 0.4)),
+    0 10px 28px -6px light-dark(oklch(0.21 0.012 285 / 0.18), oklch(0 0 0 / 0.7));
   /* The scrim behind a sheet or a dialog: it dims the page, darker in both schemes, so the page
      behind never reads as disabled; a white sheet stands out on it by its fill (#121). */
-  --overlay: light-dark(oklch(0.21 0.01 75 / 0.3), oklch(0.05 0 0 / 0.62));
+  --overlay: light-dark(oklch(0.21 0.012 285 / 0.3), oklch(0.05 0 0 / 0.62));
   --primary: light-dark(var(--brand-light), var(--brand-dark));
-  --primary-foreground: light-dark(oklch(1 0 0), oklch(0.17 0.006 75));
-  --secondary: light-dark(oklch(0.945 0.005 85), oklch(0.26 0.006 75));
+  --primary-foreground: light-dark(oklch(1 0 0), oklch(0.17 0.006 285));
+  --secondary: light-dark(oklch(0.945 0.005 285), oklch(0.26 0.006 285));
   --secondary-foreground: var(--foreground);
-  --muted: light-dark(oklch(0.945 0.005 85), oklch(0.26 0.006 75));
-  --muted-foreground: light-dark(oklch(0.49 0.012 75), oklch(0.72 0.012 80));
+  --muted: light-dark(oklch(0.945 0.005 285), oklch(0.26 0.006 285));
+  --muted-foreground: light-dark(oklch(0.49 0.014 285), oklch(0.72 0.012 285));
   /* Three text levels: `--foreground` for what a row is (a file's name), `--soft-foreground` for
      its facts (format, account, period), `--muted-foreground` for what labels or explains. */
-  --soft-foreground: light-dark(oklch(0.38 0.011 75), oklch(0.83 0.012 85));
-  /* A state that went well (an import done). A state, not a money role: never on an amount, and
-     its hue kept 45° or more from every money colour (`contrast.test.ts`), between spent and
-     income, so that it is never read as income. */
-  --success: light-dark(oklch(0.5 0.1 100), oklch(0.78 0.12 100));
-  --accent: light-dark(oklch(0.945 0.005 85), oklch(0.26 0.006 75));
+  --soft-foreground: light-dark(oklch(0.38 0.014 285), oklch(0.83 0.01 285));
+  /* A state that went well (an import done). Quiet: no hue of its own, the muted grey, so that a
+     done check is never read as money in (#505). */
+  --success: var(--muted-foreground);
+  --accent: light-dark(oklch(0.945 0.005 285), oklch(0.26 0.006 285));
   --accent-foreground: var(--foreground);
   --destructive: light-dark(oklch(0.53 0.19 27), oklch(0.7 0.16 25));
-  /* A state to heed (what write would allow an MCP client). A state, not a money role: never on
-     an amount, so that it is never read as spent. */
-  --warning: light-dark(oklch(0.52 0.11 70), oklch(0.82 0.12 80));
-  --border: light-dark(oklch(0.905 0.006 85), oklch(0.29 0.006 75));
-  --input: light-dark(oklch(0.87 0.008 85), oklch(0.34 0.008 75));
+  /* A state to heed (what write would allow an MCP client, a statement behind). A fill under the
+     ink, never a text colour: amber at 4.5:1 on white is brown (#505). Never on an amount. */
+  --warning: light-dark(oklch(0.87 0.15 88), oklch(0.84 0.14 88));
+  --warning-foreground: light-dark(oklch(0.21 0.012 285), oklch(0.17 0.006 285));
+  --border: light-dark(oklch(0.905 0.006 285), oklch(0.29 0.006 285));
+  --input: light-dark(oklch(0.87 0.008 285), oklch(0.34 0.008 285));
   --ring: var(--primary);
   /* 12 px corners on blocks: `rounded-lg`. */
   --radius: 0.75rem;
@@ -101,18 +102,19 @@
   --sidebar-border: var(--border);
   --sidebar-ring: var(--ring);
 
-  /* Money, Gousset's own: one colour per role, everywhere. Hues kept apart from each other, from
-     the destructive red and from the violet accent, so none reads as another. */
-  --money-spent: light-dark(oklch(0.545 0.14 50), oklch(0.75 0.13 55));
-  --money-saved: light-dark(oklch(0.52 0.11 235), oklch(0.75 0.1 235));
-  --money-left: light-dark(oklch(0.52 0.08 195), oklch(0.77 0.09 195));
-  --money-income: light-dark(oklch(0.52 0.12 150), oklch(0.77 0.14 150));
+  /* Money, Gousset's own: one colour per role, everywhere. Spent a deep blue, set aside a teal,
+     money in the green, kept apart by lightness too so that they read apart without hue
+     (deuteranopia); left is what remains, a grey (#505). */
+  --money-spent: light-dark(oklch(0.4 0.135 258), oklch(0.63 0.14 255));
+  --money-saved: light-dark(oklch(0.53 0.09 185), oklch(0.8 0.1 185));
+  --money-left: light-dark(oklch(0.66 0.012 285), oklch(0.55 0.012 285));
+  --money-income: light-dark(oklch(0.52 0.13 150), oklch(0.78 0.15 150));
   /* Amounts by direction (the operations, #127): money in is the income hue, a shade darker in
      light, so that it keeps 4.5:1 on the muted band of a hovered or open row too; money out stays
      in the text's colour. */
-  --amount-in: light-dark(oklch(0.5 0.12 150), oklch(0.77 0.14 150));
+  --amount-in: light-dark(oklch(0.49 0.13 150), oklch(0.78 0.15 150));
   /* Money apart (restricted, expiring, refunded) is hatched, not coloured: a neutral stroke. */
-  --money-restricted: light-dark(oklch(0.5 0.01 75), oklch(0.7 0.01 80));
+  --money-restricted: light-dark(oklch(0.5 0.012 285), oklch(0.7 0.01 285));
 
   /* The palette a user tints their own data with (a category's colour, #205): data, not a state
      nor a money role. Its keys are packages/core's (`category-looks.ts`), never renamed. Hues
@@ -121,9 +123,9 @@
      row), in both schemes (`src/lib/contrast.test.ts`; the "Theme/Tokens" story lists the
      figures). */
   --palette-red: light-dark(oklch(0.49 0.17 25), oklch(0.76 0.13 25));
-  --palette-orange: light-dark(oklch(0.485 0.13 50), oklch(0.76 0.13 50));
-  --palette-amber: light-dark(oklch(0.48 0.1 75), oklch(0.76 0.12 75));
-  --palette-olive: light-dark(oklch(0.475 0.095 105), oklch(0.76 0.11 105));
+  --palette-orange: light-dark(oklch(0.485 0.15 42), oklch(0.76 0.14 48));
+  --palette-amber: light-dark(oklch(0.48 0.1 85), oklch(0.82 0.13 85));
+  --palette-olive: light-dark(oklch(0.465 0.1 118), oklch(0.8 0.13 118));
   --palette-green: light-dark(oklch(0.46 0.13 145), oklch(0.76 0.14 145));
   --palette-teal: light-dark(oklch(0.465 0.085 180), oklch(0.76 0.1 180));
   --palette-cyan: light-dark(oklch(0.465 0.085 215), oklch(0.76 0.1 215));
@@ -131,16 +133,18 @@
   --palette-indigo: light-dark(oklch(0.485 0.15 275), oklch(0.76 0.12 275));
   --palette-violet: light-dark(oklch(0.49 0.15 305), oklch(0.76 0.13 305));
   --palette-pink: light-dark(oklch(0.495 0.16 350), oklch(0.76 0.13 350));
-  --palette-grey: light-dark(oklch(0.48 0.01 75), oklch(0.76 0.01 75));
+  --palette-grey: light-dark(oklch(0.47 0.012 285), oklch(0.76 0.01 285));
 
-  /* Charts: Bklit's names. Series follow the money roles, the rest follows the interface. */
-  --chart-1: var(--money-spent);
-  --chart-2: var(--money-saved);
-  --chart-3: var(--money-left);
-  --chart-4: var(--money-income);
-  --chart-5: var(--muted-foreground);
-  --chart-positive: var(--money-income);
-  --chart-negative: var(--destructive);
+  /* Charts: Bklit's names. A series is drawn in the ink, a second one dotted in the muted grey;
+     a money role's colour only for a series that is that role (#505: `--chart-1` was spent, so
+     every balance and value read as spending). */
+  --chart-1: var(--foreground);
+  --chart-2: var(--muted-foreground);
+  --chart-3: var(--money-spent);
+  --chart-4: var(--money-saved);
+  --chart-5: var(--money-income);
+  --chart-positive: var(--amount-in);
+  --chart-negative: var(--foreground);
   --chart-background: var(--card);
   --chart-foreground: var(--foreground);
   --chart-foreground-muted: var(--muted-foreground);
@@ -160,8 +164,8 @@
   --chart-marker-badge-foreground: var(--background);
   --chart-indicator-color: var(--foreground);
   --chart-indicator-secondary-color: var(--muted);
-  --chart-segment-background: light-dark(oklch(0.5 0.01 75 / 0.06), oklch(0.7 0.01 80 / 0.12));
-  --chart-segment-line: light-dark(oklch(0.5 0.01 75 / 0.25), oklch(0.93 0.012 85 / 0.25));
+  --chart-segment-background: light-dark(oklch(0.5 0.012 285 / 0.06), oklch(0.7 0.01 285 / 0.12));
+  --chart-segment-line: light-dark(oklch(0.5 0.012 285 / 0.25), oklch(0.93 0.008 285 / 0.25));
   --chart-scale-mix: var(--card);
   --chart-scale-01: var(--muted);
   --chart-scale-02: color-mix(in oklab, var(--chart-1) 35%, var(--chart-scale-mix));
@@ -198,6 +202,7 @@
   --color-accent-foreground: var(--accent-foreground);
   --color-destructive: var(--destructive);
   --color-warning: var(--warning);
+  --color-warning-foreground: var(--warning-foreground);
   --color-border: var(--border);
   --color-input: var(--input);
   --color-ring: var(--ring);
```

It is not code to copy: the screens are built in `packages/ui` and `apps/web`, with their stories
and tests, as AGENTS.md says.

## Credits

- Geist (`assets/geist-latin-wght-normal.woff2`), SIL Open Font License 1.1
  (`assets/geist-OFL.txt`), taken from `@fontsource-variable/geist` as the app uses it.
- Tabler Icons (MIT), outline, drawn from `@tabler/icons` 3.52.0 as CSS masks in `assets/icons.css`.
