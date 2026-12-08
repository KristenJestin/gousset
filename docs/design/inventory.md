# Gousset: an inventory of every screen

The first phase of the 1.0 redesign (#459): what each screen says, what is wrong, redundant, noise,
missing or cramped on it, before any wireframe. Nothing here is redesigned and no colour is chosen;
this is the list the design phase starts from. Every name, amount and bank below is invented.

**How it was seen.** Every screen was seen **live**, on the built app with a real Postgres, in a
headless Chromium at 1440, 1024, 768 and 390 px, light and dark, English and French, on three
made-up users:

- **Morgan**, the fuller user: the fixture's 24 months (`packages/fixture`), then enriched through
  the MCP door: merchants renamed and categorised, a mortgage with its 240-row schedule and 23
  instalments imported, a deferred card, a closed savings account (Old savings, Hillcrest Bank), six
  planned payments of which two ended, subjects with a value and a loan (Home), a vehicle (Van), a
  dated one (Alps 2026), one paid back (Concert with friends), and prices entered by hand each month
  for the PEA's two ETFs;
- **Alex**, the fixture as it comes (no categories, no prices), the administrator;
- **Sam**, with nothing at all: the empty states.

The day is fixed to **Monday, December 7, 2026** (the e2e harness's clock), so the month is a
week old: the case where the monthly review must not lie.

Severity follows the issue: **wrong** > **missing** > **noise** (redundant counts as noise) >
**cramped** (misplaced, cut, wrapped). Plain bugs are opened as issues of their own and linked.

## Summary

### The ten worst problems

1. **The investment account counts its cash alone** (wrong, [#491](https://github.com/KristenJestin/gousset/issues/491)):
   Accounts says Northbank PEA €52.14 and "Savings and investments €18,302"; the same PEA is
   worth €9,148.81 on Investments. Its own page titles €52.14 "Balance" and draws its cash.
2. **Every balance chart invents values** (wrong, [#490](https://github.com/KristenJestin/gousset/issues/490)):
   the curve overshoots around each step; the PEA's cash dips below €0, the mortgage bumps
   before each instalment.
3. **A week compared with whole months** (wrong, [#492](https://github.com/KristenJestin/gousset/issues/492)):
   "spending ↘ −54% vs. average" in green on December 7.
4. **Still to come counts what is not spent**: "Expenses to come €1,067.77" includes the
   mortgage's €596.86 of capital, which the month counts as set aside; for Alex, the same block
   says €0.00 while the block under it lists the €690 rent due Dec 5 (detected, not planned).
5. **Ended planned payments in the month** (noise, [#493](https://github.com/KristenJestin/gousset/issues/493)):
   "Weekly magazine, Monthly · 0 paid", ended in April, in December's list.
6. **The same thing three times on the Overview**: imports late in the header and under
   "Flagged"; planned payments in "Still to come", "Recurring payments" and "Subscriptions and
   instalments".
7. **Charts with no figures and no years**: no axis value on any balance chart; the investments
   chart runs Jan 12 → Dec 7 over two years with no year; values drawn in the orange of
   *spent*.
8. **A paid-back subject shows its gross cost as a monthly one**: Concert with friends,
   "cost in 2026 €420", "€140/month" in the list, for one concert of which €280 came back.
9. **Raw labels where the operations show merchants**: an account's lines, the loan's schedule
   ("Paid by ECH PRET IMMO 0004417781"), a planned payment's occurrences, a subject's payback all
   read "CB CORNER GROCER" where the Operations list reads "Corner Grocer".
10. **Cut where there is room** (cramped, [#494](https://github.com/KristenJestin/gousset/issues/494)):
    "Search the labe" at 1440, "Salary - Acm…" with a badge "Incom", "Groceries › Superma…",
    "Emerging Marke…", "Current accou…".

### Screens to rethink whole

- **Overview (the monthly review)**: nine blocks of unequal height in two columns, three of which
  list the planned payments; the left column ends at "To review", leaving 1,100 px of empty page at
  1440; its figures mix whole months and the days gone.
- **An account's page**: one template for seven kinds; a loan and a PEA get "In / Out, December
  €0.00", a cash "Balance" chart and "Nothing noted yet" for what they are not. The kinds need
  their own first block.
- **Import**: one 7,700 px page where ~40 past files keep their open summary and a "Continue to
  the review" button each, with 0 to review.
- **Investments**: the figures (value, gain, net contributions, total at cost, positions at cost,
  cash, annualised return) are seven near-equal numbers before the chart; operations run 4,500 px
  under it.

### Screens that need fixes only

Operations (truncation, the "To review" count), Planned (list and one payment), Subjects (the
figures of a paid-back one, the bar colour), Settings (categories' parent count, merchants made of
transfers), Users, the empty states.

## The issue's examples

| Example (#459)                                                     | Found here                                                                                                                                                                                                                                                                                                                                          | Severity                                               |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| "199 € over" in red on the 4th before the salary                   | Not reproduced on made-up data: the fixture's salary lands on the 2nd, and the e2e clock moves "today" without hiding lines already imported. The code says it happens: `month-bar.tsx` turns the "left" key into a warning icon and "over" in `--destructive` whenever left < 0, with nothing about income still to come. A user whose salary comes later in the month sees it whenever the month's spending so far passes what came in. | wrong                                                  |
| "−90 % vs average" comparing four days with whole months            | "−54% vs. average", "−53% vs. November" on Dec 7 (Morgan); "−30%" on Dec 4 (Alex). [#492](https://github.com/KristenJestin/gousset/issues/492)                                                                                                                                                                                                       | wrong                                                  |
| A value chart drawn as a straight line with no price               | Alex (no prices entered): the figures say it well ("2 positions have no price in EUR", "No value to measure it against"), but the chart is a 420 px frame holding one orange dot on Jul 12 and no contributions line. Morgan, prices entered: the value line draws. On every account page the balance chart overshoots instead ([#490](https://github.com/KristenJestin/gousset/issues/490)).                                                                                    | wrong                                                  |
| Accounts not imported, in the header and again under "Flagged"     | "2 of 6 accounts imported • Deferred card up to Dec 6 • Livret A up to Nov 30 • Northbank PEA up to Nov 30" and four rows of "Flagged" saying the same; the MCP `month` `summary` repeats both lists too.                                                                                                                                           | noise                                                  |
| Ended planned payments listed in the month                         | "Weekly magazine, Monthly · 0 paid" (ended April 8). [#493](https://github.com/KristenJestin/gousset/issues/493)                                                                                                                                                                                                                                       | noise (a bug: it is wrong data in a list)              |
| Truncated names; a badge over a name                               | "Salary - Acm…" + "Incom" (Planned, 1440); "Acme Con…", "Glycine Hom…" (Operations, 390). [#494](https://github.com/KristenJestin/gousset/issues/494)                                                                                                                                                                                                  | cramped                                                |
| A filter bar cut ("All acc…")                                      | "Current accou…" once an account is chosen and "Search the labe" at 1440; in French, "Tous les com…" and "Recherch" before anything is chosen. [#494](https://github.com/KristenJestin/gousset/issues/494)                                                                                                                                                                                                                      | cramped                                                |
| A chart axis without years                                         | Investments: Jan 12, Jul 14, Dec 31, Jun 28, Dec 7 over 2025–2026; every balance chart: Sep 9 → Dec 7.                                                                                                                                                                                                                                              | wrong (two Jan 12 can be read as one year)             |
| Long pages of stacked cards, the same figure in several places    | Overview (nine blocks), Import (7,700 px), an account (up to 5,000 px), Investments (4,500 px).                                                                                                                                                                                                                                                      | noise                                                  |
| A palette whose browns and oranges look dirty                      | See [Colour](#colour): `--money-spent` (orange, hue 50) is also `--chart-1`, so every chart and every subject's bar is "spent" orange; `--warning` and `--palette-amber` are the same brown.                                                                                                                                                         | noise (the meaning blurs)                              |

## Screens

Each screen: its screenshots (1440 and 390, light, English, the fuller user), then a table, one
row per element. The other widths, the dark theme and French were seen too; a row says so when a
problem shows only there.

### Overview: the monthly review

![Overview at 1440](inventory/full-overview-1440-light-en.png)
![Overview at 390](inventory/full-overview-390-light-en.png)
![Overview of the raw fixture on Dec 4](inventory/fixture-overview-day04-1440-light-en.png)

| Element                      | What it answers                             | Finding                                                                                                                                                                                                                                                 | Kind              | Severity |
| ---------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | -------- |
| Header line                  | Is the month complete?                       | "2 of 6 accounts imported • Deferred card up to Dec 6 • …" then "Flagged" says the same four accounts. The closed Old savings (closed Dec 7) is counted in the 6 and flagged "no statement imported for the month".                                     | redundant         | noise    |
| "The month": received        | Where did money come from?                  | "€3,131 received, Salary > Pay and Other": the MealCard's €220 employer credit counts as received, in "Other", although it is restricted money.                                                                                                        | wrong             | wrong    |
| "The month": vs. average     | Am I spending more than usual?              | "↘ −54% vs. average · ↘ −53% vs. November" in green on Dec 7: a week set against whole months. [#492](https://github.com/KristenJestin/gousset/issues/492)                                                                                              | wrong             | wrong    |
| "The month": the bar         | Spent / set aside / left                    | "€1,012 spent, €0 set aside, €2,119 left, €198 restricted": "€198 restricted" is the month's, while Accounts says "Restricted use €965": two figures for one word. The "over" state (left < 0) shows in red before a late salary (code, not reproduced). | wrong             | wrong    |
| Where the money goes         | Where did my money go?                      | Clear. The benchmark tick has no label; "Show the other 6" hides six categories, some at €0 on the fixture user (Housing €0, Groceries €0 listed before "Show the other 6", Alex).                                                                     | noise             | noise    |
| Movements                    | Where did money go between my accounts?     | Lists only money in ("Acme Consulting > Current account"); no transfer between own accounts this month, so the promise of "between your accounts" is empty on Dec 7. Fine as such.                                                                      | –                 | –        |
| To review (10)               | What is left for me to do?                  | Three lines and "Review the month's lines". On a phone it is the **last** of eight collapsed blocks, while it is the task of the screen. At 1440 the column ends here and leaves ~1,100 px of empty page beside the right column.                       | misplaced         | cramped  |
| Still to come                | Will I have enough until the month's end?   | "Expenses to come €1,067.77" includes the mortgage's capital €596.86 (set aside, not spent). Alex on Dec 4: "€0.00" while "Recurring payments" below lists Rent €690 due Dec 5 (detected subscriptions are not counted, the planned only).             | wrong             | wrong    |
| Flagged                      | What needs my attention?                    | Repeats the header (four rows). Nothing else is ever flagged on these users.                                                                                                                                                                            | redundant         | noise    |
| Recurring payments           | What falls due this month?                  | The same planned payments as "Still to come" and "Subscriptions and instalments". "Rent - Glycine Homes, Paid" on "Monday, December 7 · Today" while the line is of Dec 5 (the due day moved to a business day, unsaid). The mortgage's €1,023.28 has no sign, the salary's "+€2,911.00" has one. | redundant         | noise    |
| Subscriptions and instalments| What do I pay every month?                   | "Weekly magazine, Monthly · 0 paid" ended in April ([#493](https://github.com/KristenJestin/gousset/issues/493)). "No subscription this month" while the four planned are monthly subscriptions. Alex: the rent is listed as a "Subscription". | noise             | noise    |
| Phone layout                 | –                                           | Blocks collapse to rows with a count ("Movements 2", "Flagged 4"): the figures inside are one tap away; fine for a phone.                                                                                                                                 | –                 | –        |
| Empty (Sam)                  | Where do I start?                           | "Your review starts with your first import", "Import a statement" and "Accounts". Clear.                                                                                                                                                                | –                 | –        |

### Operations: list, filters, a line's detail

![Operations at 1440](inventory/full-operations-1440-light-en.png)
![Operations at 390](inventory/full-operations-390-light-en.png)
![A line's detail at 1440](inventory/full-operations-line-1440-light-en.png)
![Filtered: one account, to review only](inventory/full-operations-filtered-1440-light-en.png)

| Element              | What it answers               | Finding                                                                                                                                                                                                                          | Kind      | Severity |
| -------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| Filter bar           | Find a line                   | At 1440 the search field is 158 px: "Search the labe". A chosen account reads "Current accou…". [#494](https://github.com/KristenJestin/gousset/issues/494). At 1024 and below the bar folds into "Filters", whole.            | cut       | cramped  |
| Count                | How many lines?               | "707 lines"; with "To review only" on one account, "364 lines": the backlog of lines never reviewed in 24 months, while the Overview says "10 lines to review" (the month's). Two counts of one word, the large one nowhere else. | missing   | missing  |
| Category column      | What kind of expense?         | "Groceries › Superma…", "Eating out › Restaur…" at 1440, with the Subjects column mostly empty beside it.                                                                                                                          | cut       | cramped  |
| Phone row            | –                             | The date column takes ~100 of 358 px; names cut to "Acme Con…", "Glycine Hom…", labels to "CB FUELSTOP 0412…". The month separator already says the month.                                                                        | cut       | cramped  |
| A line's detail      | What is this line, change it  | On a fuel purchase: "With an account kept by its balance · Pair with an account", a section that applies to almost no line. "Category" is a heading, "Merchant" a row: two styles for the same kind of field.                     | noise     | noise    |
| Employer credit      | –                             | "Mealcard Credit Employer, Other, +€220.00": a benefit credit reads as an income in "Other".                                                                                                                                       | wrong     | wrong    |
| Loading              | –                             | A skeleton (`data-block.tsx`).                                                                                                                                                                                                   | –         | –        |

### Accounts: the list

![Accounts at 1440](inventory/full-accounts-1440-light-en.png)
![Accounts at 390](inventory/full-accounts-390-light-en.png)

| Element                      | What it answers                        | Finding                                                                                                                                                         | Kind      | Severity |
| ---------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| Four tiles                   | How much do I have, by use?            | "Savings and investments €18,302" leaves out the PEA's positions (€9,096.67). [#491](https://github.com/KristenJestin/gousset/issues/491)                         | wrong     | wrong    |
| Group headers                | –                                      | Each tile's figure is repeated as its group's total right below ("Available €4,737").                                                                            | redundant | noise    |
| Restricted tile              | –                                      | "€965" written over hatching: the figure is the hardest to read on the page.                                                                                     | contrast  | cramped  |
| Row: Northbank PEA           | –                                      | "€52.14": the cash alone (#491).                                                                                                                                 | wrong     | wrong    |
| Row: Mortgage                | –                                      | "Balance · No statement yet" beside a balance of −€160,568.62 (read from its schedule): the row says nothing is known while it shows a figure.                  | wrong     | noise    |
| "Lines" / "Balance" column   | How is it kept?                        | Technical words on every row; the user's question is "is it up to date?", which the date beside answers.                                                       | noise     | noise    |
| Envelope                     | –                                      | The row shows "Livret A", "PEA" as a chip; the cap left (MCP: "4,700.00 EUR left under its cap") is only on the account's page.                                | missing   | missing  |
| 1 closed account             | –                                      | Folded at the bottom: fine. Old savings closed with €1,200 still on it, out of the totals, said nowhere on the list.                                            | missing   | missing  |

### An account, one of each kind

![Current account](inventory/full-account-current-1440-light-en.png)
![Card](inventory/full-account-card-1440-light-en.png)
![Savings (Livret A)](inventory/full-account-savings-1440-light-en.png)
![Loan](inventory/full-account-loan-1440-light-en.png)
![Benefit (MealCard)](inventory/full-account-benefit-1440-light-en.png)
![Investment (PEA)](inventory/full-account-investment-1440-light-en.png)
![Closed](inventory/full-account-closed-1440-light-en.png)
![Loan at 390](inventory/full-account-loan-390-light-en.png)

| Element                | Kind of account | Finding                                                                                                                                                                                                                              | Kind      | Severity |
| ---------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | -------- |
| Balance chart          | all             | The curve overshoots between days ([#490](https://github.com/KristenJestin/gousset/issues/490)); no figure on its axis; Sep 9 → Dec 7 without a year; drawn in `--chart-1`, which is `--money-spent` orange, for savings and debt alike. | wrong     | wrong    |
| "Balance on Dec 7"     | investment      | €52.14, the cash: the account's value (€9,148.81) is on another page (#491). The chart is the cash, spiking to ~€400 on each deposit and back.                                                                                         | wrong     | wrong    |
| In / Out, December     | loan, investment| "€0.00 / €0.00" for a loan whose instalments are paid from another account, and for a PEA where a deposit came in Nov 12.                                                                                                             | noise     | noise    |
| Balance check          | loan            | "No statement to check yet." while the schedule gives the balance.                                                                                                                                                                  | noise     | noise    |
| Schedule               | loan            | Good: borrowed, capital left, interest and insurance paid, next instalment. "Paid by ECH PRET IMMO 0004417781": the raw label, not the account that paid it.                                                                        | wrong     | noise    |
| Lines                  | loan            | "Nothing noted yet: note this account's balance below." Nothing is below; the action is "Note a balance" at the top.                                                                                                               | wrong     | noise    |
| Lines                  | card, benefit, savings | Read by the bank's raw label ("CB CORNER GROCER", "MEALCARD LITTLE BISTRO") where the Operations list reads the merchant; no category. Savings: a month separator above each single line (24 separators for 24 lines). Money in reads "€250.00", without the "+" and the colour the Operations list gives it. | wrong     | noise    |
| Credits                | benefit         | Five identical rows "MEALCARD CREDIT EMPLOYER" with an "Expiry date" button each; the oldest "€84.53 of €220.00". Useful, but the label says nothing a date does not.                                                              | noise     | noise    |
| Tax envelope           | savings, PEA    | "Before 5 years, a withdrawal closes the plan." while "Opened on: Not set": the five years run from no date. The bar is `--primary` violet, the accent used as data.                                                              | missing   | missing  |
| Settings block         | all             | Kind, tracking, currency, opened on, institution: a block that is mostly "Not set", above the lines.                                                                                                                                 | misplaced | cramped  |
| Closed                 | closed          | Readable; €1,200 left on it, and nothing says whether that money went somewhere.                                                                                                                                                    | missing   | missing  |
| Page length            | investment, benefit | 4,800 and 5,000 px at 1440.                                                                                                                                                                                                       | noise     | noise    |

### Planned: the list, one payment, the sheet

![Planned at 1440](inventory/full-planned-1440-light-en.png)
![Planned at 390](inventory/full-planned-390-light-en.png)
![Ended](inventory/full-planned-ended-1440-light-en.png)
![One planned payment](inventory/full-planned-one-1440-light-en.png)
![One ended](inventory/full-planned-one-ended-1440-light-en.png)
![The sheet](inventory/full-planned-sheet-1440-light-en.png)

| Element            | What it answers                    | Finding                                                                                                                                                       | Kind    | Severity |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | -------- |
| Name column        | –                                  | "Salary - Acm…" and its badge cut to "Incom", with free space in the row ([#494](https://github.com/KristenJestin/gousset/issues/494)).                       | cut     | cramped  |
| Amount             | How much?                          | "about €9.49 ±20%", "about +€2,911.00 ±5%": the tolerance is a setting shown as a figure.                                                                     | noise   | noise    |
| Mortgage           | –                                  | Not a planned payment, yet listed among them on the Overview ("Mortgage, Planned, €1,023.28").                                                               | misplaced | noise  |
| Occurrences        | Was it paid?                       | "Line: DIRECT DEBIT GLYCINE HOMES RENT · Dec 5", the raw label; "Dec 7 paid" for a line of Dec 5 without saying why (a Saturday moved to Monday).            | noise   | noise    |
| Sheet              | Create one                         | Clear; the Expense/Income switch has no label beside the "Account" label it is aligned with.                                                                 | cramped | cramped  |
| Loading            | –                                  | No skeleton on Planned (nor on Import, Subjects' list, Banks, Rules, Data, Users).                                                                           | missing | missing  |

### Investments: all accounts, one account, a position

![Investments at 1440](inventory/full-investments-1440-light-en.png)
![Investments at 390](inventory/full-investments-390-light-en.png)
![Positions, scrolled into view](inventory/investments-positions-1440.png)
![The raw fixture, no price](inventory/fixture-investments-1440-light-en.png)

The made-up users hold one investment account each, so "all accounts" and "one account" are the
same page; a position has no page of its own, it is a row (its "…" menu enters a price).

| Element            | What it answers                     | Finding                                                                                                                                                                                                                                                         | Kind      | Severity |
| ------------------ | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| Figures            | How much is it worth, what did I gain? | Value €9,148.81, gain +€1,098.81 (realised −€5.66, latent +€1,104.47), net contributions €8,050.00 (2025 / 2026), annualised return +13.6%, then three tiles: total at cost €8,044.34, positions at cost €7,992.20, cash €52.14. Seven figures within €1,100 of each other. | redundant | noise    |
| Annualised return  | –                                   | "+13.6% · A year, since January 12, 2025": reads as "one year" for 23 months.                                                                                                                                                                                  | wrong     | noise    |
| Chart              | How has it grown?                   | Value in `--money-spent` orange over contributions in grey steps; axis Jan 12 … Dec 31 … Dec 7 without years, no figure on the vertical axis. On the raw fixture (no price), the figures say "2 positions have no price in EUR", but the chart is one dot on Jul 12 in an empty 420 px frame.                                     | wrong     | wrong    |
| By security        | –                                   | "Emerging Marke…" cut at 1440 and 390 (#494); bars in `--money-spent` orange.                                                                                                                                                                                 | cut       | cramped  |
| Positions          | –                                   | Units, average cost €25.7204 (four decimals; the MCP door says 25.7203563574), cost, price "Entered by hand", value, gain. Good. Seen live: complete; a full-page capture leaves the second row blank, an artefact of the capture, not of the app.                | –         | –        |
| Operations         | –                                   | 4,500 px of fees, purchases and deposits under the figures; a phone cuts "Purchase 0.4453 units o…" and wraps it on two lines.                                                                                                                                           | noise     | noise    |

### Subjects: the list, one with a value and a loan, one paid back, one dated

![Subjects at 1440](inventory/full-subjects-1440-light-en.png)
![Home: a value and a loan](inventory/full-subject-home-1440-light-en.png)
![Paid back](inventory/full-subject-paidback-1440-light-en.png)
![Dated](inventory/full-subject-dated-1440-light-en.png)
![Home at 390](inventory/full-subject-home-390-light-en.png)

| Element             | What it answers                 | Finding                                                                                                                                                                                         | Kind      | Severity |
| ------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| List                | –                               | "Concert with friends €140/month": a one-off concert as a monthly cost.                                                                                                                         | wrong     | wrong    |
| Paid back: figures  | What did it cost me?            | "cost in 2026 €420, per month €140" then "spent €420, paid back €280, difference −€140": the net cost (€140, `docs/vision.md`: an expense counts at its net cost) is the last figure, not the first. Payback lines by raw label ("SEPA TRF FROM JO EXAMPLE"). | wrong     | wrong    |
| Home: figures       | What does the home cost and own? | Five tiles wrap to two rows at 1440; "cost in 2026 €8,280" is the rent; the mortgage's interest (€14,510 paid) is not in the home's cost, the loan being only "linked".                         | missing   | missing  |
| By category         | –                               | One bar per category in `--money-spent` orange, while the Overview draws Housing in its blue: a category's colour changes between screens.                                                     | wrong     | noise    |
| Expenses            | –                               | "Glycine Homes · Dec 5 · Housing › Rent" twelve times.                                                                                                                                          | noise     | noise    |

### Import: each step, a waiting file, a profile

![Import at 1440](inventory/full-import-1440-light-en.png)
![Import at 390](inventory/full-import-390-light-en.png)
![Import, empty](inventory/empty-import-1440-light-en.png)
![A waiting file](inventory/full-import-waiting-1440-light-en.png)
![The CSV's columns](inventory/full-import-sheet-1440-light-en.png)

| Element              | What it answers                | Finding                                                                                                                                                                                       | Kind      | Severity |
| -------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| Drop zone            | Import a file                  | Clear; formats and size said.                                                                                                                                                                 | –         | –        |
| Files                | What did each import do?       | ~40 past files, each with its summary open (lines read, added, already known, to review) and a purple "Continue to the review" even at 0 to review: 7,700 px at 1440.                          | noise     | noise    |
| "Already known"      | –                              | A column of the file row and a count of its summary, the same figure twice per file.                                                                                                         | redundant | noise    |
| A waiting file       | Which account is it for?       | Seen live with an invented CSV: "Account to choose" in the State column and, under the row, "This file does not say which account it belongs to", a select and "Import into this account". Clear; the row's format line reads "CSV · — · —". | –         | –        |
| The CSV's columns    | How is this file read?         | The side sheet: what the file holds, a profile from the library, each column mapped over a preview, separator, encoding, date format ("DD/MM/YYYY, as in 03/10…", cut), decimal mark, a test read. Dense but complete; the test read writes money in as "€25.00", without the "+" the Operations list gives it. | cut       | cramped  |

### Settings: account, banks, categories, merchants, a merchant, rules, investments, data; users

![Categories](inventory/full-settings-categories-1440-light-en.png)
![Merchants at 390](inventory/full-settings-merchants-390-light-en.png)
![A merchant](inventory/full-settings-merchant-1440-light-en.png)
![Rules](inventory/full-settings-rules-1440-light-en.png)
![Banks](inventory/full-settings-banks-1440-light-en.png)
![Investments settings](inventory/full-settings-investments-1440-light-en.png)
![Account](inventory/full-settings-account-1440-light-en.png)
![Data](inventory/full-settings-data-1440-light-en.png)
![Users](inventory/full-settings-users-1440-light-en.png)
![Settings on a phone](inventory/full-settings-categories-390-light-en.png)

| Element              | What it answers                    | Finding                                                                                                                                                                       | Kind      | Severity |
| -------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------- |
| Categories: Lines    | How used is it?                    | A parent says "0" lines while its children hold 24 and 173.                                                                                                                   | wrong     | noise    |
| Categories: Benchmark| –                                  | "automatic · €690" repeats the "Monthly average €690" beside it on every parent.                                                                                              | redundant | noise    |
| Merchants            | Who did I pay?                     | "Livret A" and "Northbank Pea" are merchants, made of transfers to the user's own accounts; "Northwind Outdoor Sports Equi" keeps the bank's cut label as its name. Each row says "1 label", not what was paid. | wrong     | noise    |
| Section row (phone)  | –                                  | Scrolls sideways, "B…" cut at the edge: by design (`docs/design.md`, "A detail's way back").                                                                                  | –         | –        |
| Users                | Who is on this installation?       | Clear: names, e-mails, "Administrator", "Reset the password", "Create a user".                                                                                                | –         | –        |

## Across screens

### Vocabulary

| Concept                     | Words found                                                                                       | Note                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| to review                   | "To review" (Overview), "To review only" (Operations); in French "À revoir" and "À vérifier seulement" | one word in English, two in French |
| restricted money            | "Restricted use" (Accounts), "restricted" (Overview, another figure), "Restricted" (MCP)           | two figures under one word                                  |
| a planned payment           | "Planned", "Recurring payments", "Subscriptions and instalments", "Subscriptions"                  | four names for overlapping lists                            |
| a balance                   | "Balance on Dec 7" (cash only for a PEA), "Value" (Investments)                                    | see #491                                                    |
| imported up to              | "up to Dec 6" (header), "is imported only up to Dec 6" (Flagged), "statements until" (MCP)        | one fact three ways                                         |
| a line                      | "line", "operation" (Investments' "Operations"), "expense" (Subjects' "Expenses")                  | `docs/vision.md` keeps "line" and "expense" apart: correct  |
| set aside                   | "set aside" (month), "Repaid" (schedule), "capital" (MCP)                                          | fine                                                        |

### The order of figures

The Overview reads received → spent → set aside → left; an account reads balance → in → out;
Investments reads value → gain → contributions → return → at cost; a subject reads cost → per
month → value → owed → owned. No screen starts with the figure its question needs first when the
user arrives from another (a PEA from Accounts lands on its cash).

### How a line is drawn

| Where                     | Name                  | Second line         | Category | Amount sign |
| ------------------------- | --------------------- | ------------------- | -------- | ----------- |
| Operations                | merchant + avatar     | raw label, mono     | yes      | always      |
| Overview, To review       | merchant, chips       | raw label, mono     | chip     | always      |
| An account's lines        | raw label             | –                   | no       | out only    |
| Loan schedule "Paid by"   | raw label             | –                   | –        | –           |
| Planned occurrences       | raw label · day       | –                   | –        | none        |
| Subject's expenses        | merchant              | day · category      | yes      | none        |
| Subject's payback         | raw label             | day · account       | –        | "+"         |
| Investments' operations   | "Purchase · units"    | security            | –        | always      |

### Empty states, loading, alarms, links

- **Empty states** (Sam): every screen has one with an icon, a sentence and an action
  ("Import a statement"); consistent. Investments and Subjects say what the screen will hold.
- **Loading**: skeletons on Overview, Operations, Accounts, an account, a subject, Categories,
  Merchants, Investments (`data-block.tsx`); none on Planned, Import, the subjects' list, Banks,
  Rules, Data, Users.
- **Alarms**: four looks: "over" in `--destructive` with a warning icon (month bar), a destructive
  "over" mark in the breakdown, `--warning` brown icons in the calendar (a changed amount), and
  "Flagged" rows with a file icon in muted grey: the most frequent alarm is the quietest.
- **Links**: names in Operations lead to filters (#415); the same names elsewhere (an account's
  lines, a subject's expenses, the review's "Movements") are plain text.
- **Console**: on Operations and other pages the browser logs "Applying inline style violates
  the following Content Security Policy directive 'style-src …'": some component sets a `style`
  attribute the CSP blocks. Nothing visible was found missing; worth a look in the design phase.

### Dark and French

![Overview, dark](inventory/full-overview-1440-dark-en.png)
![Investments, dark](inventory/full-investments-1440-dark-en.png)
![Overview, French](inventory/full-overview-1440-light-fr.png)
![Operations at 390, French](inventory/full-operations-390-light-fr.png)

- **Dark**: every figure keeps its contrast (table below), but the month bar's "left" (`#68c6c6`)
  and "set aside" (`#6ab8e4`) are two light blue-greens of the same lightness, told apart by hue
  alone; on the Overview, Transport's cyan bar and Housing's blue are as close. A full-page capture
  ends the sidebar's surface at the first screen's height (an artefact of the capture, as in
  light).
- **French**: at 1440 the filter bar reads "Recherch" and "Tous les com…" (the issue's "All
  acc…"), [#494](https://github.com/KristenJestin/gousset/issues/494). One concept, two words:
  the Overview says "À revoir" and "10 lignes à revoir", the Operations' filter "À vérifier
  seulement". The month says "198 € réservés" where Accounts says "Usage restreint". Categories,
  accounts and merchants stay in English ("Housing", "Current account", "Salary > Pay and Other"):
  the user's own data, made by the English seed, not a missing translation.
- **Numbers**: French writes the euro after the figure ("3 131 € reçus", "−45,09 €"), as it should;
  the sentence around English data mixes the two ("Salary > Pay et Other").

## Colour

### Every theme variable in use

From `packages/ui/src/styles/globals.css`; contrast computed from its oklch values (WCAG
relative luminance), on the page (`--background`) and on a block (`--card`); "uses" counts the
files of `packages/ui/src` and `apps/web/src` naming it (stories, tests and `contrast.ts` aside).

| Variable | Light | on page | on block | Dark | on page | on block |
|---|---|---|---|---|---|---|
| `--primary` | `#6a44c8` | 5.97:1 | 6.41:1 | `#b49af7` | 8.11:1 | 7.43:1 |
| `--success` | `#71640b` | 5.55:1 | 5.96:1 | `#c9b957` | 9.63:1 | 8.82:1 |
| `--destructive` | `#c22826` | 5.41:1 | 5.82:1 | `#f2716a` | 6.67:1 | 6.11:1 |
| `--warning` | `#915c08` | 5.25:1 | 5.65:1 | `#edbb64` | 10.84:1 | 9.93:1 |
| `--muted-foreground` | `#646059` | 5.83:1 | 6.27:1 | `#a9a49c` | 7.71:1 | 7.06:1 |
| `--soft-foreground` | `#46423c` | 9.32:1 | 10.02:1 | `#cbc7bf` | 11.33:1 | 10.38:1 |
| `--money-spent` | `#ae520a` | 4.86:1 | 5.23:1 | `#ed9658` | 8.29:1 | 7.60:1 |
| `--money-saved` | `#01729f` | 5.02:1 | 5.40:1 | `#6ab8e4` | 8.75:1 | 8.02:1 |
| `--money-left` | `#1e7777` | 4.93:1 | 5.29:1 | `#68c6c6` | 9.57:1 | 8.77:1 |
| `--money-income` | `#287c42` | 4.85:1 | 5.21:1 | `#6ccd83` | 9.74:1 | 8.92:1 |
| `--amount-in` | `#21763c` | 5.28:1 | 5.67:1 | `#6ccd83` | 9.74:1 | 8.92:1 |
| `--money-restricted` | `#67635d` | 5.59:1 | 6.01:1 | `#a29e98` | 7.16:1 | 6.56:1 |
| `--palette-orange` | `#974300` | 6.26:1 | 6.73:1 | `#f39762` | 8.56:1 | 7.85:1 |
| `--palette-amber` | `#7e5403` | 6.19:1 | 6.66:1 | `#dda552` | 8.77:1 | 8.03:1 |
| `--palette-red` | `#ac262a` | 6.37:1 | 6.84:1 | `#f98f87` | 8.44:1 | 7.74:1 |
| `--border` | `#e1dfdb` | 1.23:1 | 1.33:1 | `#2d2b28` | 1.35:1 | 1.24:1 |
| `--input` | `#d7d4ce` | 1.38:1 | 1.48:1 | `#3a3733` | 1.63:1 | 1.49:1 |
| `--popover-border` | `#c0bdb8` | 1.74:1 | 1.87:1 | `#4a4743` | 2.07:1 | 1.90:1 |

| Variable                | Uses | Where                                                                                                                                                         | Meaning                       |
| ----------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `--primary`             | 35   | buttons, the sidebar's current screen, checkboxes, switches, focus ring, the import's progress, the envelope's bar, the action status chip, a review's proposal | the brand, actions            |
| `--muted-foreground`    | 106  | secondary text everywhere, the chart's "average" and contributions (`--chart-5`), the crosshair                                                                | secondary                      |
| `--soft-foreground`     | 8    | ghost buttons, neutral status chips, import summaries                                                                                                          | secondary, stronger            |
| `--muted` / `--accent`  | 65   | bands, hovered rows, tracks of bars, chips                                                                                                                     | surface                        |
| `--destructive`         | 25   | errors, "over" in the month bar and the breakdown, a stopped or late payment, a falling delta, a balance check that disagrees, the delete button                | error **and** bad news         |
| `--warning`             | 3    | a planned payment whose amount changed (calendar), the consent screen's notice                                                                                 | attention                      |
| `--success`             | 2    | the "done" status chip's icon                                                                                                                                  | done                           |
| `--money-spent`         | 5 (+8 via `--chart-1`) | the month bar's spent part and key, `Amount tone="spent"` (expenses to come), the breakdown's bar of a category without colour, a subject's category bars, **every chart's main line** (balance, value, spending, bars) | spent, **and** "a chart" |
| `--money-saved`         | 3    | the month bar's set aside part and key                                                                                                                         | set aside                      |
| `--money-left`          | 3    | the month bar's left part and key                                                                                                                              | left                           |
| `--money-income`        | 4    | "incomes to come", a rising delta (−54% in green), an agreeing balance check                                                                                   | income **and** good news       |
| `--amount-in`           | 3    | money in, in the Operations list                                                                                                                               | money in                       |
| `--money-restricted`    | 3    | the hatching of the month bar and the benefit credits                                                                                                          | restricted                     |
| `--palette-*` (12)      | –    | a category's icon and bar, a name's avatar                                                                                                                     | the user's own                 |
| `--chart-2` … `--chart-4` | 1–3  | only Bklit's defaults (scatter, projections): drawn nowhere in Gousset                                                                                       | –                              |
| `--chart-positive`, `--chart-negative` | 0 | defined, never used                                                                                                                             | –                              |
| `--border`, `--input`, `--popover-border`, `--overlay` | – | edges and scrims (`docs/design.md`, "Surfaces")                                                                                    | structure                      |

### The browns and oranges

| Colour                  | Light     | Dark      | Means                                       | Competes with                                                                                         |
| ----------------------- | --------- | --------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--money-spent`         | `#ae520a` | `#ed9658` | spent; and, through `--chart-1`, every chart | `--palette-orange` (`#974300`, same hue 50): a category coloured orange is indistinguishable from "spent"; a savings balance, a debt and an investment's value drawn as if spent |
| `--warning`             | `#915c08` | `#edbb64` | a changed amount, a notice                  | `--palette-amber` (`#7e5403`, hue 75 vs 70): a category in amber reads as a warning                   |
| `--success`             | `#71640b` | `#c9b957` | done                                        | `--palette-olive` (`#645f0e`); in light it is khaki, read as brown, not as success                    |
| `--palette-orange`      | `#974300` | `#f39762` | a category, an avatar                        | `--money-spent`                                                                                       |
| `--palette-amber`       | `#7e5403` | `#dda552` | a category, an avatar                        | `--warning`                                                                                           |
| `--destructive`         | `#c22826` | `#f2716a` | error and "over"                            | `--palette-red` (`#ac262a`): a red category reads as an error                                         |

Also: `--money-income` is the green of good news ("−54% vs. average"), so income and a fall in
spending share one colour; `--primary` violet draws the envelope's bar, data in the accent's
colour; a category's colour is its palette on the Overview and `--money-spent` on a subject.

## MCP and the screens

Compared on the same made-up data, through the app's MCP door with Morgan's token.

| Screen               | Screen says                                       | MCP says                                                                                                  | Who is right                                                        |
| -------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Accounts             | Northbank PEA €52.14; savings and investments €18,302 | `accounts` `list`: the same; `investments` `list`: "with cash, 9,148.81 EUR"                         | neither (#491)                                                       |
| Accounts             | an envelope as a chip                             | "4,700.00 EUR left under its cap of 22,950.00 EUR", "141,950.00 EUR left" on each account                 | MCP says more                                                        |
| Accounts             | closed account folded, no amount                  | "Old savings… closed on 2026-12-07: 1,200.00 EUR"                                                          | MCP says more                                                        |
| Overview             | "−54% vs. average"                                | "Spent 1,012.34 EUR; average 2,180.13 EUR": no percent, no word of a partial month                         | both mislead (#492)                                                  |
| Overview             | header + Flagged                                  | "Imported: 2 of 6…" + "Flagged (4)…", the same four accounts twice                                         | both repeat                                                          |
| Overview, still to come | "Mortgage, Planned €1,023.28"                   | "a loan's instalment, on no account: its schedule does not say which pays it", while 23 instalments were paid from the current account | MCP says more, and its text contradicts the lines |
| Investments          | average cost €25.7204                             | "average cost 25.7203563574 EUR" (ten decimals, as `docs/data-model.md` stores it)                         | the screen; the MCP's figure is noise in a text                      |
| Investments          | –                                                 | the realised / latent split per position, the money-weighted return per position                          | MCP says more                                                        |

## Bugs opened

- [#490](https://github.com/KristenJestin/gousset/issues/490) fix(ui): an account's balance chart overshoots between two days
- [#491](https://github.com/KristenJestin/gousset/issues/491) fix(core): an investment account counts its cash alone on the accounts page
- [#492](https://github.com/KristenJestin/gousset/issues/492) fix(core): a month just begun is compared with whole months
- [#493](https://github.com/KristenJestin/gousset/issues/493) fix(web): an ended planned payment is still listed in the month
- [#494](https://github.com/KristenJestin/gousset/issues/494) fix(ui): names, badges and a placeholder cut at 1440 px with room left

## Not covered

- **The import's progress while a file is read** was not filmed: the screenshots wait until it is done.
- **Loading skeletons** were read in the code, not filmed: the screenshots wait for the data.
- **"199 € over"** was read in the code, not reproduced (above).
- **The users' administration dialogs** (create, reset) were not opened.

## Taking the screenshots again

The screenshots kept here are a selection: every screen at the four widths, light, English, the
fuller user, plus the dark, French, fixture and empty states shown above; the wide ones halved in
size, a long page cut at 5,200 px of the original. The full set (the four widths, both themes, both languages, ~290 images) is taken again this way:

1. Start a Postgres 18 in user space and the built app (`pnpm build`, then
   `node .output/server/index.mjs` in `apps/web`) with the e2e harness's settings:
   `GOUSSET_E2E_CLOCK=on`, a `DATABASE_URL`, a `BETTER_AUTH_SECRET` and URL; run the migrations.
2. Make three users through the app (an administrator first), seed the fixture for two
   (`pnpm db:seed`), and enrich one through the MCP door as described at the top (a loan with a
   schedule, a closed account, planned payments of which two ended, subjects, prices).
3. For each screen, width (1440×900, 1024×768, 768×1024, 390×844), scheme and language: a
   headless Chromium context signed in through `/api/auth/sign-in/email`, with
   `reducedMotion: "reduce"`, the `PARAGLIDE_LOCALE` cookie for the language and the
   `gousset-e2e-day` cookie plus Playwright's fixed clock on 2026-12-07; go to the screen, wait
   for the network to be idle and **2.5 s more** (the charts draw after their data), take a
   full-page screenshot.
4. A full-page capture can leave a row blank below the first screen (the Investments' positions):
   check those by scrolling the element into view.

## Appendix: every screen at 1024, 768 and 390 px

Light, English, the fuller user (the 1440 shots are in the sections above). At 1024 and 768 the
images are halved; a long page is cut at 5,200 px of the original.

### account-benefit

![account-benefit at 1024 px](inventory/full-account-benefit-1024-light-en.png)
![account-benefit at 768 px](inventory/full-account-benefit-768-light-en.png)
![account-benefit at 390 px](inventory/full-account-benefit-390-light-en.png)

### account-card

![account-card at 1024 px](inventory/full-account-card-1024-light-en.png)
![account-card at 768 px](inventory/full-account-card-768-light-en.png)
![account-card at 390 px](inventory/full-account-card-390-light-en.png)

### account-closed

![account-closed at 1024 px](inventory/full-account-closed-1024-light-en.png)
![account-closed at 768 px](inventory/full-account-closed-768-light-en.png)
![account-closed at 390 px](inventory/full-account-closed-390-light-en.png)

### account-current

![account-current at 1024 px](inventory/full-account-current-1024-light-en.png)
![account-current at 768 px](inventory/full-account-current-768-light-en.png)
![account-current at 390 px](inventory/full-account-current-390-light-en.png)

### account-investment

![account-investment at 1024 px](inventory/full-account-investment-1024-light-en.png)
![account-investment at 768 px](inventory/full-account-investment-768-light-en.png)
![account-investment at 390 px](inventory/full-account-investment-390-light-en.png)

### account-loan

![account-loan at 1024 px](inventory/full-account-loan-1024-light-en.png)
![account-loan at 768 px](inventory/full-account-loan-768-light-en.png)
![account-loan at 390 px](inventory/full-account-loan-390-light-en.png)

### account-savings

![account-savings at 1024 px](inventory/full-account-savings-1024-light-en.png)
![account-savings at 768 px](inventory/full-account-savings-768-light-en.png)
![account-savings at 390 px](inventory/full-account-savings-390-light-en.png)

### accounts

![accounts at 1024 px](inventory/full-accounts-1024-light-en.png)
![accounts at 768 px](inventory/full-accounts-768-light-en.png)
![accounts at 390 px](inventory/full-accounts-390-light-en.png)

### import

![import at 1024 px](inventory/full-import-1024-light-en.png)
![import at 768 px](inventory/full-import-768-light-en.png)
![import at 390 px](inventory/full-import-390-light-en.png)

### investments

![investments at 1024 px](inventory/full-investments-1024-light-en.png)
![investments at 768 px](inventory/full-investments-768-light-en.png)
![investments at 390 px](inventory/full-investments-390-light-en.png)

### operations

![operations at 1024 px](inventory/full-operations-1024-light-en.png)
![operations at 768 px](inventory/full-operations-768-light-en.png)
![operations at 390 px](inventory/full-operations-390-light-en.png)

### operations-filtered

![operations-filtered at 1024 px](inventory/full-operations-filtered-1024-light-en.png)
![operations-filtered at 768 px](inventory/full-operations-filtered-768-light-en.png)
![operations-filtered at 390 px](inventory/full-operations-filtered-390-light-en.png)

### operations-line

![operations-line at 1024 px](inventory/full-operations-line-1024-light-en.png)
![operations-line at 768 px](inventory/full-operations-line-768-light-en.png)
![operations-line at 390 px](inventory/full-operations-line-390-light-en.png)

### overview

![overview at 1024 px](inventory/full-overview-1024-light-en.png)
![overview at 768 px](inventory/full-overview-768-light-en.png)
![overview at 390 px](inventory/full-overview-390-light-en.png)

### planned

![planned at 1024 px](inventory/full-planned-1024-light-en.png)
![planned at 768 px](inventory/full-planned-768-light-en.png)
![planned at 390 px](inventory/full-planned-390-light-en.png)

### planned-ended

![planned-ended at 1024 px](inventory/full-planned-ended-1024-light-en.png)
![planned-ended at 768 px](inventory/full-planned-ended-768-light-en.png)
![planned-ended at 390 px](inventory/full-planned-ended-390-light-en.png)

### planned-one

![planned-one at 1024 px](inventory/full-planned-one-1024-light-en.png)
![planned-one at 768 px](inventory/full-planned-one-768-light-en.png)
![planned-one at 390 px](inventory/full-planned-one-390-light-en.png)

### planned-one-ended

![planned-one-ended at 1024 px](inventory/full-planned-one-ended-1024-light-en.png)
![planned-one-ended at 768 px](inventory/full-planned-one-ended-768-light-en.png)
![planned-one-ended at 390 px](inventory/full-planned-one-ended-390-light-en.png)

### planned-sheet

![planned-sheet at 1024 px](inventory/full-planned-sheet-1024-light-en.png)
![planned-sheet at 768 px](inventory/full-planned-sheet-768-light-en.png)
![planned-sheet at 390 px](inventory/full-planned-sheet-390-light-en.png)

### settings-account

![settings-account at 1024 px](inventory/full-settings-account-1024-light-en.png)
![settings-account at 768 px](inventory/full-settings-account-768-light-en.png)
![settings-account at 390 px](inventory/full-settings-account-390-light-en.png)

### settings-banks

![settings-banks at 1024 px](inventory/full-settings-banks-1024-light-en.png)
![settings-banks at 768 px](inventory/full-settings-banks-768-light-en.png)
![settings-banks at 390 px](inventory/full-settings-banks-390-light-en.png)

### settings-categories

![settings-categories at 1024 px](inventory/full-settings-categories-1024-light-en.png)
![settings-categories at 768 px](inventory/full-settings-categories-768-light-en.png)
![settings-categories at 390 px](inventory/full-settings-categories-390-light-en.png)

### settings-data

![settings-data at 1024 px](inventory/full-settings-data-1024-light-en.png)
![settings-data at 768 px](inventory/full-settings-data-768-light-en.png)
![settings-data at 390 px](inventory/full-settings-data-390-light-en.png)

### settings-investments

![settings-investments at 1024 px](inventory/full-settings-investments-1024-light-en.png)
![settings-investments at 768 px](inventory/full-settings-investments-768-light-en.png)
![settings-investments at 390 px](inventory/full-settings-investments-390-light-en.png)

### settings-merchant

![settings-merchant at 1024 px](inventory/full-settings-merchant-1024-light-en.png)
![settings-merchant at 768 px](inventory/full-settings-merchant-768-light-en.png)
![settings-merchant at 390 px](inventory/full-settings-merchant-390-light-en.png)

### settings-merchants

![settings-merchants at 1024 px](inventory/full-settings-merchants-1024-light-en.png)
![settings-merchants at 768 px](inventory/full-settings-merchants-768-light-en.png)
![settings-merchants at 390 px](inventory/full-settings-merchants-390-light-en.png)

### settings-rules

![settings-rules at 1024 px](inventory/full-settings-rules-1024-light-en.png)
![settings-rules at 768 px](inventory/full-settings-rules-768-light-en.png)
![settings-rules at 390 px](inventory/full-settings-rules-390-light-en.png)

### subject-dated

![subject-dated at 1024 px](inventory/full-subject-dated-1024-light-en.png)
![subject-dated at 768 px](inventory/full-subject-dated-768-light-en.png)
![subject-dated at 390 px](inventory/full-subject-dated-390-light-en.png)

### subject-home

![subject-home at 1024 px](inventory/full-subject-home-1024-light-en.png)
![subject-home at 768 px](inventory/full-subject-home-768-light-en.png)
![subject-home at 390 px](inventory/full-subject-home-390-light-en.png)

### subject-paidback

![subject-paidback at 1024 px](inventory/full-subject-paidback-1024-light-en.png)
![subject-paidback at 768 px](inventory/full-subject-paidback-768-light-en.png)
![subject-paidback at 390 px](inventory/full-subject-paidback-390-light-en.png)

### subjects

![subjects at 1024 px](inventory/full-subjects-1024-light-en.png)
![subjects at 768 px](inventory/full-subjects-768-light-en.png)
![subjects at 390 px](inventory/full-subjects-390-light-en.png)
