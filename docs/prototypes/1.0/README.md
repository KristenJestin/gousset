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

It is not code to copy: the screens are built in `packages/ui` and `apps/web`, with their stories
and tests, as AGENTS.md says.

## Credits

- Geist (`assets/geist-latin-wght-normal.woff2`), SIL Open Font License 1.1
  (`assets/geist-OFL.txt`), taken from `@fontsource-variable/geist` as the app uses it.
- Tabler Icons (MIT), outline, drawn from `@tabler/icons` 3.52.0 as CSS masks in `assets/icons.css`.
