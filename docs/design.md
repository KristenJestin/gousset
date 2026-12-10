# Gousset: design

Where each element sits is fixed by the validated wireframes ([`wireframes/`](wireframes/index.html), one screen per `?s=<id>`). This file says what they look like.

The 0.2 finishing pass ([`prototypes/0.2/`](prototypes/0.2/index.html)) is validated after them and wins where the two differ, except for a line's detail on the operations screen, which opens in the side sheet over the list rather than in a column beside it (#182, "Actions and forms"). The import screen follows the 1.0 wireframe since #510 ([`prototypes/1.0/03-import.html`](prototypes/1.0/03-import.html)): the files waiting for an answer first, a finished file on one line, the earlier months folded to a line each, and beside them how far each account is imported.

Status: the naming of CSS variables is validated. The rest of the visual direction is the starting point: the first screen built in the real stack (the monthly review, on made-up data, with its motion) is checked by the maintainer and then serves as the reference for the other screens.

## References

- **[bklit.com](https://bklit.com)**: the basis of the look. Carefully drawn charts on white surfaces, hatched fills, few colours.
- **[ui-sdk.dev](https://ui-sdk.dev)**: everything is built on it. Behaviours (popups, selection, autocomplete, keyboard focus, reordering, virtualised lists) and the components made with them.
- **[motion.dev](https://motion.dev)**: polished, smooth motion wherever it helps.
- **[pug.sh](https://pug.sh)** and its demo: for the **chart rendering only**, not for layout or behaviour. Pug draws its charts with Bklit: its demo uses Bklit's theme variables (`--chart-line-primary`, `--chart-crosshair`, `--chart-scale-01`…). It is an example of Bklit dressed in a real app.

## Interface stack

- **React.** Bklit exists only for React, and Motion covers React, JavaScript and Vue, not Solid. ui-sdk works with React, Vue, Svelte, Solid and Web Components. Solid would lose Bklit and Motion's layout animations.
- **ui-sdk** for behaviours and base components.
- **Bklit UI** for charts. It is built on shadcn/ui, Tailwind and visx.
- **Motion for React** for animation.
- **Tailwind**, **Geist** (typeface) and **Tabler** (icons, see [Icons](#icons)). Geist sets every text of the app, headings included; the logo's wordmark is drawn in Instrument Sans and converted to paths, so the app never loads that font.
- **Calendar views** (recurring payments, issue #34) are Gousset's own, over ui-sdk (`RecurringCalendar` in `packages/ui`), read only. kloq was weighed and not taken: its month and agenda views alone pull in about 11,000 of its 40,600 lines (drag physics, recurrence rules, time zones, ICS), with `@base-ui/react`, which duplicates ui-sdk, lucide, `clsx` and `tailwind-merge`; ours is about 500 lines with no new dependency.

The rest of the stack is in [`architecture.md`](architecture.md).

## Light and dark

- **A light theme and a dark theme, both first-class.** The system chooses by default; a setting forces one or the other.
- Every colour, every hatching and every chart is checked in both.

## Colour

### Neutral interface, coloured data

The interface stays neutral and the data carries the colour. Text and surfaces are **cool greys**: the same lightness steps as before, the violet's hue (285) at a trace of chroma (#505: warm greys read as beige and taupe beside blue and teal). Colour is used only for the money roles, for a few states, and for the colours the user gives their own data: **one colour, one meaning**, and no orange or brown in a role.

| Token | Light | Dark | Means, and only that |
|---|---|---|---|
| `--primary` | `#6a44c8` | `#b49af7` | what to do next: the one main action, a link, the import's progress, the focus ring (the brand) |
| `--money-spent` | `#0d448e` | `#498bdc` | spent, money out for good: a deep blue |
| `--money-saved` | `#107c73` | `#69d3c6` | set aside (to savings, to investments, a loan's capital repaid): a teal, lighter than spent |
| `--money-left` | `#919199` | `#717178` | left, what remains of the month: a grey, no hue; a mark only, never text |
| `--amount-in` | `#0d7435` | `#67d283` | money in, on an amount with its + |
| `--money-income` | `#1d7d3e` | `#67d283` | income as a role (incomes to come) |
| `--warning` | `#fdce4e` | `#f0c551` | something waits for a look: an amber **fill** under `--warning-foreground` (the ink), never amber text |
| `--destructive` | `#c22826` | `#f2716a` | an error, what failed |
| `--success` | `#5f5f68` | `#a3a4ac` | done: quiet, the muted grey (`var(--muted-foreground)`), so that a done mark is never read as money in |
| `--chart-1` | `#18181e` | `#e7e7ed` | a chart's series: the ink |
| `--chart-2` | `#5f5f68` | `#a3a4ac` | a reference, dotted: a cap, an average, the month before |
| `--money-restricted` | `#62626a` | `#9d9ea5` | money apart: the hatching's stroke |
| `--palette-*` | twelve keys | | a category's or a name's own colour |
| `--background` · `--card` · `--muted` | `#f6f6f9` · `#ffffff` · `#ececf0` | `#0f0f12` · `#19191c` · `#242427` | the page, a block, a band (a track, a hovered row) |
| `--foreground` · `--soft-foreground` · `--muted-foreground` | `#18181e` · `#41414a` · `#5f5f68` | `#e7e7ed` · `#c6c6ce` · `#a3a4ac` | text: what a row is, its facts, what labels or explains |

**Contrast**, measured from `globals.css` by `src/lib/contrast.test.ts`, in both schemes, and listed by the "Theme/Tokens" story: every **text** pair 4.5:1 or more on what it is set on, a block, the page or a muted band (the text levels, the primary, money in, income, spent and set aside as an amount, an error, the primary's and the warning's ink on their fill: 11.91:1 light, 11.66:1 dark); every **mark** (a bar, a key, a chart's line, the hatching's stroke) 3:1 or more on what it is drawn on (the lowest, `--money-left` on a block, 3.12:1 light); the colours that meet (the three money roles, a series and what was put in, a series and its reference, spent and the primary, money in and the ink or an error) 0.1 or more apart in OKLab. With deuteranopia (the scale page, `docs/prototypes/1.0/05-scale.html`, measures it in the browser) money in and an error are one colour: they never meet, and an error has its icon and its words.

### States

- **A warning is a fill**: the amber `--warning` under `--warning-foreground`, with its words beside or on it (a changed amount, a late or stopped payment in the planned payments' calendar, the review's warnings beside their rows, what write would allow an MCP client). Amber as text is brown at 4.5:1 on white; it is never used so, and never on an amount.
- **Done is quiet**: `--success` is the muted grey; a done import's mark, a balance check that agrees, a subject paid back.
- **An error is red**, `--destructive`, with its icon and its words.

### The user's colours

A category's colour (#205) is the user's data: it tints the category's own tile and icon, and its bar in the review's breakdown, wherever the category is named. It is chosen in a fixed palette of twelve, `--palette-<key>` (red, orange, amber, olive, green, teal, cyan, blue, indigo, violet, pink, grey), whose keys are `packages/core`'s (`category-looks.ts`). Each colour holds 4.5:1 or more on the page, a block, a muted band, a floating surface and its own tile (15 % of it), in both schemes, which `src/lib/contrast.test.ts` measures and the "Theme/Tokens" story lists. A child without a colour of its own takes its parent's. The rest of the page keeps the theme's colours: the month bar keeps its money roles, never split by category. `ColorSwatches` is the one way to choose a colour, for whatever else the user tints.

### One colour per role

One colour per role, the same across the whole app:

| Role | Variable |
|---|---|
| spent | `--money-spent` |
| set aside | `--money-saved` |
| left | `--money-left` |
| income | `--money-income` |

These roles hold for the month bar, the breakdowns and the accounts. Spent, set aside and money in are kept apart by lightness too, so that they read apart without hue; left is what remains, so it has none. As a figure (`Amount`'s `left` tone) left is the ink: its grey is a mark.

A list of amounts by direction (the operations) colours money in with `--amount-in`, the income hue a shade darker in light so that it keeps 4.5:1 on a hovered or open row, and leaves money out in the text's colour. Its sign is always written (a plus, a true minus), so the direction reads without the colour. A **change in value** (#411, a noted balance's movement on an investment account or a loan) is money neither in nor out, so it takes neither: its amount is in the muted text's colour (`Amount`'s `value` tone), its sign written, with a "Change in value" chip beside its label and no category. No motion is added.

### Hatching for money apart

Restricted money in benefit accounts, credits that expire and the refunded part of an expense are **hatched**, like Bklit's patterns (`--money-restricted`). They read as "yours, but not the same" without adding a colour.

### A colour for a name: the palette

One more use of colour, the user's own: a name's **avatar** (`Avatar` in `packages/ui`), its logo or, without one, its initials in a colour of the palette. It stands beside a merchant's name wherever one is named (the operations list and a line's detail, the merchants list and a merchant's page, the review's breakdown by merchant, the subscriptions, the planned payments' list and a planned payment's header, #484), and will beside a category's (#205) and a bank's (#209).

A line reads by its **merchant's name** when it has one (#413): in the operations list, as the title of its detail and in the review's lines, with the bank's label under it, smaller and muted (in the review, in its fixed-width font); a line with no merchant (a transfer, a fee) reads by its label alone. The search still matches the label. No motion is added: the bank's label comes and goes with its row.

What a line shows can be clicked (#415): its **merchant** (its name, when it has one: a bank's, which names no merchant, is no link), its **category**, its **account** and its **subjects** are links, in the list and in the line's detail, each to the operations with that filter added to those set (`?merchant=`, `?category=`, `?account=`, `?subject=`; the open line closes). A merchant's filter lists the lines of every label it holds; a parent category's lists its children's. The merchant and the category set show as a chip each under the filter bar (its kind and name, with a button that removes it), cleared with "Clear filters"; the merchant's page and a category's menu ("Show its lines") lead there too. In the list a row is one box that opens its line on a press anywhere but on a link; its button is the day, named by every cell, with the focus ring around the whole row, so that no link sits inside a button. A row links only what it shows: a narrow list gives up the subjects, then the category, then the account, so on a phone a row links its merchant alone, and the line's detail links the rest (#468). A link has no motion of its own (its underline comes at once; the rows move as they do for any filter), nor has a chip.

On a **narrow row of the operations list** (#474: a phone) the **badge yields first**, never the name: while the line's column is under 256 px, "To review", "Maybe a refund" and "Change in value" are their icon alone in a small pill, their words kept for screen readers, and the name keeps 48 px at least, then its ellipsis; the row keeps its height. The list also gives the amounts their own width rather than a column's, below 576 px, their right edge still aligned. Motion: none, all of it is static.

A line that **paid a planned payment's occurrence** (#454) says so in the operations list and in an account's lines, by a small mark after its name and chips: the icon of planned payments, muted. On hover and on keyboard focus it shows, and is named for screen readers by, the planned payment's name and the day the occurrence was due ("Planned: Phone - Mobileco, Mar 1"), with the gap and what was planned when the amount differs ("· +€53.40 on €2,150.00"). The row keeps its height; a press on the mark is the row's. Motion: none, the mark is static.

A **trade's cash line** (#455: a purchase, a sale, a dividend, a fee on an investment account, none of the month's) reads as the trade: "Purchase · 20 units" (a dividend and a fee by their word alone), the security's name beneath, the **broker's** avatar (the account's bank) before it, and, in place of a category, **"Investment"**, muted, which a tooltip and screen readers complete: it counts in no month's figure. It is no category: no icon, no filter link. The operations list says it under the name while it is too narrow for the category column, first on that line, so that it starts where the name does on every row; an account's lines say it after the name, and give up it and the avatar on a phone. The line's detail has the same title and security, "Investment" with its reason and a link to the position (the investments page of that account), and a "Broker" row; it offers no merchant and no transfer. Motion: none, all of it is static.

A **deposit's or a withdrawal's cash line** (#482) reads the same way, "Deposit" or "Withdrawal" at the broker, in place of its label. Beneath it, the other account of its transfer ("from Everyday account", "to Everyday account"), or "No transfer paired yet". Paired, **"Transfer"**, muted, stands in place of a category (after the name in an account's lines, given up on a phone); unpaired it keeps its category, as it counts in its month. The line's detail has that title and those words, a "Broker" row, and the category and transfer blocks of any line; it offers a merchant only when one was found in the label. Motion: none.

A line carries **the user's own note** (#457): their words, never translated. In the operations list it is under the line's name (and under the bank's label), muted, on one line, cut; a row that already has a second line grows by one (64 px) to hold it. In the line's detail, a "Note" row shows it whole, with "Edit" or "Add a note", which opens a dialog; saved empty, it is removed. Every line has that row: the note is the bank line's own, so a purchase and its linked refund each show theirs. Motion: none beyond the detail's existing sheet and its dialog; the note comes and goes with its row.

A line that names no one by its operation (#418: a loan's instalment, a bank fee, interest) reads by **its bank** (#209): the bank's avatar, its logo or its initials on its colour, before its name, the bank's label under it, in the operations list; a line paying a loan's instalment reads "Instalment of Mortgage" and shows the loan's bank. In the line's detail, a "Bank" row names it with its avatar. It is no merchant: nothing of it counts in a merchant's figures. No motion is added: the avatar and the name come and go with their row or the detail.

- **One palette, the categories' (#205)**: twelve keys, which core stores and never renames (`packages/core/src/category-looks.ts`), each a `--palette-<key>` token in `globals.css` and the classes of `packages/ui/src/lib/palette.ts`. A name's avatar and a category take the same colours; nothing else, no colour typed by hand.
- **The initials are the palette's tile** (`paletteTile`): the colour itself on its 15 % tint, which holds 4.5:1 or more in both schemes, over a block, a floating surface and the muted band of a hovered or open row (`src/lib/contrast.test.ts`; the "Theme/Tokens" story lists the figures).
- **An automatic colour until one is picked**: a stable hash of the name over the palette (`automaticColorOf`, `src/lib/automatic-color.ts`), so a name keeps its colour on every screen and every visit, never at random.
- **A logo** is a PNG, JPEG or WebP the user uploads, stored by Gousset (`docs/data-model.md`); Gousset ships and fetches no logo. It is decorative (`alt=""`), the name sits beside it; if it fails to load, the initials take its place.

A palette colour is a name's, never a money role nor a state, and never on an amount.

### Nothing cut where there is room

At 1440 and 1024 px, in either language, a text of these is never cut (#494). The operations' **filter bar** keeps its search at least as wide as its placeholder and its account and subject fields as wide as their choice (up to 240 px); what one row cannot hold goes to a second. A **category** in the operations list stays on one line (#558, which reverses #494 here): a name too long for its column, 192 px on a list of 1,024 px or more, is cut at its start, "…ing out › Takeaway", so that the child category stays whole; its whole name is its `title`, and the row keeps its height. A **security's name** in an investment account's positions wraps, on a phone too, its row growing. Motion: none, all of it is static.

### An investment account on the accounts page

An investment account counts at its **value** (#491): its row, its group's total, its tile and its bank's total read its positions at their latest prices with its cash, as the investments page does, and its page's headline reads "Value on Dec 7" in place of "Balance on". While one of its positions has no price in its currency, its row says **"Value unknown"**, muted, in the amount's place, never its cash as if it were the whole; its page's headline says the same, large and muted, with why under it ("1 position has no price in EUR"); and the totals count its cash alone, which one muted sentence under the tiles says ("Northbank PEA counts at its cash alone in the totals: 1 position has no price in EUR."), naming its bank too when another account has its name. Motion: none of its own; the row and the tiles move as before.

### The investments screen

The investments screen (#511, `docs/prototypes/1.0/04-investments.html`) answers "how much is it worth, and what did it earn me?" with **one headline, the value**, the same as on Accounts, and one sentence against what was put in ("€1,098.81 more than the €8,050.00 you put in"). Under it one line: the return a year **over its period** ("+13.6% a year, over 1 year and 11 months", in years and months to the nearest), the gain on what is held and what was realised, the day of the prices. No figure at cost and no tile of cash: the positions' table has each. The **chart** draws the value in the ink over its area and what was put in **dashed in the set-aside teal**, with euros on its axis, the months and the year where it turns, each line named with its last figure. The **positions** give each security's name whole, its ISIN, units, average cost to the cent, price and its day ("Dec 4, by hand"), its value with its **share of the account's value as a small bar in the ink**, and its gain; the cash is a row with its share; on a phone the table keeps the position, its value and its gain. The **operations** are folded by month: the month under way says "none yet" while it has none, the latest month with operations is open, the two before it are a row each, the rest of their year one row, each older year one row; each opens in place, read when it first opens; a row reads "Purchase · 2.7731 units", the security whole under it. **Without a price** no value is drawn: the headline is what was put in, said so, why the value is not known and **"Enter prices"** (the primary), and the chart draws what was put in alone with "The value line starts once each position has a price."; a position with no price says "No price" on the warning's fill, never its cost as a value. The tax envelope is the account's page's. Motion: hovering the chart, a crosshair follows the pointer (cut under reduced motion: it jumps); the headline's amounts roll when a figure changes; the rest is static, a fold opening at once.

An account's page (#509, `docs/prototypes/1.0/02-account.html`) answers "what is this account at, and is it right?" with a **first block of the kind's own**, its headline first: a current account's "Balance today", a card's "To be debited" from its current account with its last debits, a savings account's "Balance" under its cap, a loan's "Capital owed" with what was borrowed and repaid (the repaid part a bar in the set-aside teal), its next instalment split in capital, interest and insurance, its cost so far and its end; a benefit account's "Usable", hatched, and when its money expires, said once; an investment account's value as Investments heads it, then its positions; a closed account's "Closed on" and, when money was left on it, the question of where it went with "Find its transfer" (the primary); an account just added what will fill it. **In and out of the month** only where money moves through the account (current, card, benefit). The **chart** is the last 12 months in steps, never a curve between two days, in the ink over its area, with euros on its axis and the year where it turns; a Livret A's cap dotted in the muted grey; a loan's capital owed to its end, today marked; a card has none. The **lines** read as Operations reads them (the merchant, the bank's label or the category under it, "To review" on the warning's fill, the amount with its sign, money in in the green), the latest month open and each older month a row saying how many lines and their sum, read when it opens; a savings account's by year. The **credits** are one table of dates and what is left; the **details** fold to one row at the bottom (bank, currency, opening date, how it is kept), with Edit and a credit's expiry inside. Close and delete are in the header's menu. Motion: the details unfold in place in 250 ms (cut under reduced motion); the rest is static but the chart's crosshair and the rolling figures.

### The list of planned payments

The **name comes first** (#485): after the merchant's avatar, it is never cut (it wraps), with an income's chip whole beside it. Under it, small and muted, its account (only while every account is shown) and its rhythm. Then the next occurrence, the amount on one line ("≈ €640.00 ±5%", the word "about" kept for screen readers) and the latest occurrence's state as its chip alone, whose detail a tooltip shows on hover and when the row has the keyboard's focus, and which the payment's page shows too; the chip keeps the card behind it, so that a hovered row does not lower its contrast. While the list is narrower than 672 px (a phone), a row is its name, its next date and its amount. Motion: none of its own.

A planned payment's page has, after its other actions, a **More** menu (#531) with **Delete**, for any payment, active, paused or ended, as an account's page has (#287). Its confirmation, an alert dialog, names the lines it frees ("Its 3 linked lines are freed: they stay as they are, only no longer marked as paying it"), and that its skips, earlier amounts and refused lines go too. Motion: the menu fades and grows out of its button in 150 ms and the dialog as every dialog does (200 ms, 300 ms from the bottom on a phone); once deleted, the page gives way to the list as any screen does, 200 ms, and the row is no longer there; each cut under reduced motion.

## Charts

- Charts have **Bklit's rendering**, as in Pug: thin strokes, a crosshair on hover, sober tooltips, flat fills and hatching. Their layout stays the one of the validated wireframes.
- **The previous month and the average are dotted** on line charts.
- **A series is the ink** (`--chart-1`), a reference dotted in the muted grey (`--chart-2`). A money role's colour only for a series that is that role: a spending chart's month in `--chart-3` (spent), what was put in in `--chart-4` (set aside), income in `--chart-5`. A balance, a capital owed or a value is no role: the ink.

## Numbers

Geist, with **tabular numerals** wherever amounts line up.

## Surfaces

- Blocks sit one step above the background: white on very light grey in light, grey on near-black in dark.
- A soft shadow **or** a border, never both.
- 12 px corners.
- No block inside a block.

### Floating surfaces

What floats above the page (menus, popovers, a select's or a combobox's list, the calendar, tooltips, toasts, dialogs and sheets) must never be mistaken for it, over the page, a block or the sidebar, in either scheme. It takes **all three**, never one alone, unlike blocks:

- **Its own surface**: `--popover`. White in light, like the blocks: the edge and the shadow set it off. In dark, a step above the blocks (nearer is lighter).
- **A visible edge**: a 1 px border in `--popover-border`, darker than the blocks' `--border` in light and lighter in dark. It keeps **1.7:1 or more** against the page, the blocks, the sidebar and its own inside, in both schemes (the blocks' `--border` gives 1.2 to 1.4:1). `src/lib/contrast.test.ts` measures it from `globals.css`, and the "Theme/Tokens" story lists the figures: 1.74:1 on the page and 1.87:1 on a block or the sidebar in light; 2.07:1 on the page, 1.90:1 on a block or the sidebar and 1.79:1 on its inside in dark.
- **An elevation shadow**: `--popover-shadow` (`shadow-popover`), a tight contact shadow and a wide soft one. Deeper in dark, where a soft shadow is lost on the near-black page.

The classes live once in `packages/ui` (`floatingSurfaceClasses`); a floating component uses them and adds only its size and spacing. A sheet keeps its edge on the side that faces the page. The charts' tooltip is Bklit's own panel, vendored: it takes the same edge and shadow (`border-popover-border`, `shadow-popover`) as a recorded local change (`charts/UPSTREAM.md`), its surface being `--chart-tooltip-background`, which is `--popover`.

Behind a dialog or a sheet, a **backdrop** dims the page: the scrim `--overlay`, dark in both schemes, so the page behind never reads as disabled. Over it the sheet or the dialog stands out by its own surface and its shadow: in light the white fill against the dimmed page (about 2.1:1), in dark its edge (about 2.2:1). The 1.7:1 rule of the edge holds for what floats over the page itself, not over the scrim, where the light edge is about 1.1:1 and the fill carries it. A press on it closes what it is behind, as Escape and the close button do, except while a form there is being sent.

### The focus ring

2 px in `--ring`, 2 px away from the element, on everything that takes focus. It is **never clipped**: a container that scrolls keeps 4 px of padding inside the scroller on every side where a field can sit, and as much scroll padding, so a field scrolled into view keeps its ring whole (a sheet's body, a dialog). A row of a list, whose neighbours touch it, draws its ring 2 px inside instead.

## Actions and forms

A page shows things; it does not hold an action's form.

- **An action that asks for input** (create, edit, reset, note a balance, set an expiry…) is a button that opens a **dialog** holding the form (`Dialog` with `onSubmit`). The button sits where the action applies: beside the title of the block it changes ("Create a user" beside the list of users), or beside the page's title for the screen's main action.
- **A long form** (several groups of fields, with effects to read: creating a subject, editing a rule) opens in a side `Sheet` instead, as the wireframes draw it (screens 8 and 9). It is still a button that opens it, never a form inline in the page.
- **On a phone** (below 768 px, where the tab bar shows) both are a **sheet** along the bottom edge, its whole width: the dialog, and the side sheet.
- **A detail opened from a list** (a line of the operations) opens in the same side `Sheet`, over the list, on every width: from the right edge from 768 px on, from the bottom on a phone. It is never a column beside the list nor a panel of the page's own; the list keeps its width and its scroll under it. One sheet holds the details opened one after the other (the review's next line): it stays open, still, while the next one's content takes the last one's place. Focus goes into it (onto a line's proposal in the review mode) and back to the row once it closes; Escape closes the topmost layer first. A row that grows into its own detail in place (the monthly review's, #32) is an expansion, not a detail opened from a list, and stays in place.
- The dialog's actions are Cancel (a ghost button), then the submit button. While the form is sent the dialog stays open, its button busy: neither the backdrop, Escape, the close button nor Cancel closes it. A refusal keeps the dialog open and says why under the field at fault; once the form is accepted the dialog closes, focus goes back to the button that opened it, and the page shows the result (the new line in its list, a sentence saying what was done).
- **Settings that apply at once** (a switch, a choice, a button that turns something on) stay inline in the page: they ask for nothing to fill in.
- A screen that is itself the task (signing in, the first setup, changing a temporary password, an MCP client's consent, importing a statement) is not a page that shows things: its form is the screen. On the import screen, what an import asks before it goes on (the account a file is for) stays under the file, among those waiting, a step of that import, in the primary's tint; a CSV file's columns, a long form, open in the side `Sheet` from the file's action ("Confirm the columns"): confirming saves the profile when it is named, closes the sheet and the import goes on, focus going to the drop zone's button, which stays, since the action is gone and the file's waiting row goes as soon as it is imported (#524); cancelling leaves the file waiting, focus back on the action (#210).

**Settings, Investments** (#472) lists the ISINs the user gave for securities' names (`SecurityNames`): each row has "Change", a dialog holding the ISIN, and "Forget", which asks first. After a change that leaves operations a file repeating them would add again, the same dialog says how many, with "Done". No motion of its own: a row changes and leaves at once, and the dialogs move as every dialog does, cut under reduced motion.

A name's look and its words are edited in its form with three fields of `packages/ui`, generic so that a category and a bank take them too: **`ColorSwatches`**, a radio group of the palette (one tab stop, the arrows move and choose, each swatch named for screen readers, the chosen one ringed and checked, not marked by its colour alone), with an optional choice of none first, named by the page ("Automatic"); **`LogoField`**, the avatar it gives at 40 px beside "Choose a file", or "Replace" and "Remove", its refusal under it, which shows a picked file at once from a `data:` preview and leaves the upload to the page; **`TextListField`**, texts as removable chips then an input and "Add", where Enter adds and never sends the form. None has motion of its own: what moves is the sheet they sit in.

Motion: the dialog fades and grows from 96 % in 200 ms, ease-out, and leaves in 150 ms, ease-in. The side sheet slides in from beyond its edge in 300 ms, ease-out, and back out in 200 ms, ease-in. On a phone both rise from the bottom edge in 300 ms and go back down in 200 ms. The backdrop fades in and out in 200 ms. Cut under reduced motion: they are there, or not. A form sheet opens on its first field; a dialog on its title.

### A detail's way back

A page about one thing of a list (an account, a subject, a merchant; a category or a bank once they have one) has **no way back of its own**: no "← Back" link, no "All merchants" among its actions. The frame is the way back (#297):

- **The navigation that leads to the list stays marked current** on the detail, and is the way back to it: the sidebar's or the tab bar's screen for a screen's detail (Accounts), the settings' section for a detail in the settings (Merchants), the tree beside it for a subject. The browser's back goes there too.
- **The detail's header holds its own actions alone** (Edit, Merge into…), buttons all of one kind; on a phone they wrap under its name.
- **On a phone** the settings' sections are a row across the top of the screen, which scrolls sideways when they do not fit (an administrator's seven at 320 px). The row shows the current section whole (`SectionLayout`): scrolled to it before the paint when the screen is reached by navigating, at hydration on the first load of a visit (the server's page shows the row unscrolled for a moment, a trade-off kept rather than a script before hydration), and again whenever another becomes current or the row changes size (a phone turned), along the row only, so the page never jumps; it stays where it is while the current one already shows.

Motion: none of its own. The row's scroll is instant, never animated. Going back is a move between screens: the screen reached fades in (200 ms, ease-out), cut under reduced motion.

## Motion

Motion where it explains what changes, never as decoration:

- **Changing month**: bars and amounts move from one value to the next (the digits roll) instead of reloading the page.
- **Approving a line to review**: the line folds away, the "to review" counter goes down, and the bar of the category concerned grows. A line that opened a month in the operations, whose next line is of that month too (#456), folds the same way, but its month's separator stays still: only the line folds under it, the next line slides up into its place, and the separator is then that line's, nothing moving. The same in another year, whose separators say it.
- **Opening a detail**: the clicked line is marked and the detail opens in the side sheet over the list (#182), behind which nothing is browsed: it slides in from the right edge in 300 ms and back out in 200 ms, rising from the bottom edge on a phone; from one line to the next it stays still, its content changed at once. A detail opened from the address is there at once.
- **Hovering a chart**: a crosshair follows the pointer and the displayed value slides.
- **Import**: the steps advance with the real progress; nothing spins in a void.
- Short durations (150 to 300 ms), easing out at the end.
- Everything is cut when the system asks for reduced motion.

Motion is shared: ui-sdk animates the entry and exit of popups, menus and panels in CSS (`data-starting-style`, `data-ending-style`), and Motion does the rest.

## Brand

The logo files are in [`brand/`](../brand/README.md): a G in one stroke whose bar is a coin, violet `#b49af7` on dark and `#6a44c8` on light. The wordmark is Instrument Sans, drawn as paths; the app's text stays in Geist. The violet is the app's accent (`--primary`, focus ring), checked against the `--money-*` colours so that it is never read as one of them.

## Icons

**Tabler Icons** (`@tabler/icons-react`), outline style, stroke 1.5. It covers every category a budget needs (groceries, fuel, health, travel, pets…), takes `currentColor`, a size and a stroke width, and is tree-shaken.

- **Pages never import Tabler directly.** `packages/ui` exports the icons Gousset uses under its own names (`icons.ts`: `ImportIcon`, `TransferIcon`, `CategoryIcons.groceries`…), through one `Icon` wrapper that sets the size and the stroke. Changing the stroke, a drawing or the whole library touches that file only.
- Category icons are chosen once, in that file, and the user picks among them (`CategoryIconChoice`); no emoji. Their keys are `packages/core`'s (`category-looks.ts`), never renamed once released.

## Loading

Skeletons are for blocks whose data is coming ([architecture](architecture.md#data-loading-and-skeletons)). For an action or a job (a button that saves, an import reading its file), one indicator: **`Loader`**.

- **The drawing: a coin falling into a pocket.** A U-shaped pocket (`M5 11v4a7 7 0 0 0 14 0v-4` in a 24 grid, stroke 2.6, round caps) and a coin (radius 3) that falls into it and fades, looping in about 1.3 s.
- **One component, one place.** The SVG and its keyframes live only in `Loader` (CSS animation, no JavaScript, no inline style, so the Content Security Policy and `@shadcn/lint` stay happy). Every loading spot uses `Loader`; changing the animation, or replacing it with another drawing, touches that component only.
- It takes `currentColor` and is sized in `em`, so it follows the text it sits in: 16 px in a button, 14 px in a small one.
- **Reduced motion**: nothing falls; the coin pulses softly.
- **In a button** (`Button`'s `loading` prop): the loader takes the place of the button's icon, the button keeps its width, is disabled and `aria-busy`, and its label may change ("Importing…"). It shows only after about 300 ms and then stays at least 500 ms, so it never flashes.
- At 14 px the pocket is small: its story checks it at that size in both themes, and the stroke or the coin may be thickened for small sizes.

## CSS variables

### What the libraries bring

- **ui-sdk** has variables only in its optional starter style (`web.css`), all prefixed `--ui-`:
  - `--ui-background`, `--ui-foreground`, `--ui-muted`, `--ui-muted-foreground`, `--ui-border`, `--ui-input`, `--ui-ring`, `--ui-primary`, `--ui-destructive`, `--ui-overlay`, `--ui-shadow`;
  - `--ui-radius` (0 by default), `--ui-spacing`, `--ui-font-size`, `--ui-font-sans`, and icons in `--ui-icon-*`.

  They are oklch greys, and each colour carries both values with `light-dark()`, which follows the CSS `color-scheme` property. There is no chart variable. In its examples without `web.css`, the documentation reads shadcn's names: `var(--muted, …)`, `var(--input, …)`, `var(--ring, …)`.
- **Bklit** adds the `--chart-*` variables (`--chart-1` to `--chart-5`, `--chart-positive`, `--chart-negative`, `--chart-grid`, `--chart-crosshair`, `--chart-tooltip-*`…) in `:root` and `.dark`. Some parts read shadcn's variables directly: `--background`, `--foreground`, `--border`, `--popover`, `--muted-foreground`.
- **Pug** uses exactly that: shadcn's variables plus Bklit's `--chart-*`.

### What Gousset does

- **shadcn's names are the source** (`--background`, `--foreground`, `--muted`, `--muted-foreground`, `--border`, `--input`, `--ring`, `--primary`, `--popover`, `--destructive`…), plus Bklit's `--chart-*`, all defined by Gousset in light and in dark.
- **The `--ui-*` variables are not used**: ui-sdk is styled with Tailwind on shadcn's names. If `web.css` is ever used, each `--ui-*` points to its shadcn equivalent.
- **One switch drives both libraries.** They do not turn dark the same way: ui-sdk through `color-scheme` (its `createColorScheme` sets `data-color-scheme`), Bklit through the `.dark` class. A single choice sets `data-color-scheme`, `color-scheme` and `.dark` on the root.

### Naming

The role logic shared by shadcn, ui-sdk and Bklit:

- names in English, kebab-case: a prefix per domain, then the element, then the role;
- the text set on a colour takes the suffix `-foreground`;
- series are numbered.

| Domain | Names |
|---|---|
| Interface | shadcn's names, no prefix (`--background`, `--muted-foreground`…) |
| Charts | Bklit's `--chart-*`, as they are |
| Money, Gousset's own | `--money-spent`, `--money-saved`, `--money-left`, `--money-income`, `--money-restricted` |
| A state's fill and its ink | `--warning`, `--warning-foreground` |
| Amounts by direction | `--amount-in` |
| A name's or a category's colour, the palette | `--palette-<key>` |

## The first screen built

No throwaway HTML prototype. The first development ticket builds the **monthly review** in the real stack, with its motion and made-up data. Once the maintainer has validated it, it is the reference for the other screens.
