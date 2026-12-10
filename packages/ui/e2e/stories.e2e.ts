import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * One representative story per component, in light and in dark, screenshotted headless on the
 * desktop Chromium (the issue's "How to verify"), and the month bar's `Phone` story at a phone's
 * width, whose figures are two a row there (#36, #508). Each component's other stories, its phone
 * layout included (its `Phone` story), are covered by its behaviour tests; screenshotting every
 * story in every browser would put over a thousand images in Git. Reduced motion: each story is
 * caught in its final state, never on its way.
 *
 * The references come from CI (the `references` job of `.github/workflows/ci.yml`), never from a
 * local browser.
 */
type Shot = {
  id: string;
  /** What to do before the screenshot, for a popup that opens from its trigger. */
  open?: "click" | "focus";
  /** The trigger's name, when it is not the story's first button. */
  trigger?: string;
  /** A field to focus once the popup is open, by its label: its ring is in the picture. */
  field?: string;
  /** The screenshot's name, when a story is shot twice. */
  name?: string;
  /** A phone's width, for a story whose layout is the phone's (its `Phone` story). */
  width?: number;
  /** The whole page, for a story taller than the viewport (a phone's cards one under another). */
  fullPage?: boolean;
};

const SHOTS: ReadonlyArray<Shot> = [
  { id: "foundations-icon--category-icons" },
  { id: "foundations-loader--sizes" },
  { id: "actions-button--variants" },
  { id: "actions-iconbutton--variants" },
  { id: "actions-textlink--in-text" },
  { id: "forms-textfield--error" },
  { id: "forms-select--chosen" },
  // The list over a block: a floating surface stands out from the card (#104).
  { id: "forms-select--in-a-card", open: "click" },
  { id: "forms-combobox--chosen" },
  { id: "forms-namefield--typed" },
  // A category's colour and icon (#205): the palette with its choice of none, the icons' grid.
  { id: "forms-colorswatches--parents-colour" },
  { id: "forms-categoryiconchoice--default" },
  { id: "forms-checkbox--checked" },
  { id: "forms-switch--on" },
  { id: "forms-datepicker--chosen" },
  { id: "forms-statusmessage--shown" },
  { id: "forms-formmessage--shown" },
  { id: "forms-file-button--default" },
  // A merchant's logo and labels, in its form (#204).
  { id: "forms-logofield--with-logo" },
  { id: "forms-textlistfield--default" },
  { id: "navigation-tabs--with-icons" },
  { id: "overlays-tooltip--default", open: "focus" },
  { id: "overlays-menu--default", open: "click" },
  { id: "overlays-popover--default", open: "click" },
  { id: "overlays-dialog--default", open: "click" },
  { id: "overlays-sheet--default", open: "click" },
  // A focused field's ring, whole at the edge of a dialog and of a sheet's scrolling body (#122);
  // a form sheet opens on its first field.
  { id: "overlays-dialog--with-form", open: "click", field: "Balance" },
  { id: "overlays-sheet--with-form", open: "click" },
  // On a phone, a long form is a bottom sheet (#121).
  { id: "overlays-sheet--with-form-on-phone", open: "click", width: 320 },
  { id: "feedback-toaster--failed" },
  { id: "feedback-job-progress--running" },
  { id: "import-file-drop--default" },
  // The import screen (#510): the first import's zone; the files waiting, those imported folded by
  // month, and how far each account is imported, on a desktop and at a phone's width.
  { id: "import-file-drop--first" },
  { id: "import-file-drop--first", width: 390, name: "import-file-drop--first-phone" },
  { id: "import-import-history--default", fullPage: true },
  {
    id: "import-import-history--default",
    width: 390,
    fullPage: true,
    name: "import-import-history--default-phone",
  },
  { id: "import-import-history--nothing-waiting" },
  { id: "import-import-reach--default" },
  { id: "data-statuschip--tones" },
  { id: "import-csv-mapping--default" },
  { id: "import-csv-settings--default" },
  { id: "import-csv-test-read--default" },
  { id: "import-csv-test-read--refused" },
  { id: "import-csv-preview--default" },
  // A CSV file's columns in their wide side sheet, opened from the file's card (#210).
  { id: "import-csv-preview--in-a-sheet", open: "click" },
  // A broker's operations mapped by hand (#250): its kind words, and each row's reference unique.
  { id: "import-csv-kind-words--default" },
  { id: "import-csv-preview--operations-reference-unique" },
  // Started from a profile of the library (#258): where it comes from, under the profile's row.
  { id: "import-csv-preview--from-the-library" },
  {
    id: "import-csv-preview--from-the-library",
    width: 390,
    name: "import-csv-preview--from-the-library-phone",
    fullPage: true,
  },
  // An investment account (#250): its figures, positions at cost (one incomplete), operations,
  // and the form of an operation, its amount differing from what its figures give.
  { id: "investments-investmentfigures--figures" },
  { id: "investments-investmentfigures--positions-incomplete" },
  { id: "investments-investmentfigures--operations" },
  { id: "investments-investmentfigures--form-amount-differs" },
  { id: "investments-investmentfigures--positions-phone", width: 390, fullPage: true },
  // Its value at the latest prices (#251): the account's value told or not, the positions with a
  // fresh price, a stale one, one entered by hand and one with no price, every reason for none,
  // each position a card on a phone; the sheet that enters a price, from the right and from the
  // bottom; the installation's price settings, failed, off and read only.
  { id: "investments-investmentfigures--figures-value-missing" },
  { id: "investments-investmentfigures--positions-prices" },
  { id: "investments-investmentfigures--positions-prices-phone", width: 390, fullPage: true },
  { id: "investments-investmentfigures--positions-no-price-reasons" },
  { id: "investments-investmentfigures--hand-price" },
  { id: "investments-investmentfigures--hand-price-phone", width: 390 },
  // Its returns (#252, mockup A): the net contributions, the gain and the annualised return in the
  // figures' row, told or not, on a desktop and on a phone; each position's gain; over all accounts.
  { id: "investments-investmentfigures--figures-returns" },
  { id: "investments-investmentfigures--figures-returns-not-told" },
  // An account kept by its balance (#370): its gain not split into realised and latent, no line.
  { id: "investments-investmentfigures--figures-returns-kept-by-balance" },
  { id: "investments-investmentfigures--figures-returns-phone", width: 390, fullPage: true },
  { id: "investments-investmentfigures--positions-gains" },
  { id: "investments-investmentfigures--positions-gains-phone", width: 390, fullPage: true },
  { id: "investments-investmentfigures--overall" },
  { id: "investments-investmentfigures--overall-phone", width: 390 },
  // An account at a glance (#399): #399's PEA kept by its balance (its head, its chart through
  // three noted balances, no figure at cost) and a PEA kept by its lines with two positions (its
  // head, its chart, its figures at cost, its split by security); over all accounts, their chart.
  { id: "investments-investmentfigures--account-kept-by-balance" },
  { id: "investments-investmentfigures--account-kept-by-lines" },
  { id: "investments-investmentfigures--account-kept-by-lines-phone", width: 390, fullPage: true },
  { id: "investments-investmentfigures--overall-with-chart" },
  { id: "charts-value-chart--default" },
  // The 1.0 screen (#511): the headline worth less than what was put in, an account without a
  // price (what was put in alone, "Enter prices"), the operations folded by month (the month under
  // way with none yet, a fold opened), the value chart over two years with its euros and years,
  // and without a value; the screen whole, full and empty.
  { id: "investments-investmentfigures--figures-loss" },
  { id: "investments-investmentfigures--account-without-price" },
  { id: "investments-investmentfigures--account-without-price-phone", width: 390, fullPage: true },
  { id: "investments-investmentfigures--operations-none-yet" },
  { id: "investments-investmentfigures--operations-phone", width: 390, fullPage: true },
  { id: "charts-value-chart--two-years" },
  { id: "charts-value-chart--two-years-phone", width: 390 },
  { id: "charts-value-chart--without-value" },
  {
    id: "investments-investmentfigures--split-on-the-screen",
    width: 1440,
    fullPage: true,
    name: "investments-investmentfigures--split-on-the-screen-desktop",
  },
  { id: "investments-investmentfigures--screen-empty", width: 1440 },
  { id: "settings-pricesettings--failed" },
  { id: "settings-pricesettings--off" },
  { id: "settings-pricesettings--read-only" },
  { id: "settings-pricesettings--phone", width: 390 },
  // The ISINs given for securities' names (#472): the list, its dialog refusing one, on a phone.
  { id: "settings-securitynames--default" },
  { id: "settings-securitynames--refused" },
  { id: "settings-securitynames--saved" },
  { id: "settings-securitynames--phone", width: 390 },
  { id: "states-emptystate--in-a-block" },
  { id: "states-errorstate--beside-a-working-block" },
  // The review of a user with no line yet (#32): links to the first import and the accounts.
  { id: "states-emptystate--with-links" },
  // The review of a user with nothing imported, its three first steps (#508).
  { id: "states-emptystate--with-steps" },
  { id: "states-emptystate--with-steps-phone", width: 390 },
  { id: "layout-card--with-description" },
  { id: "layout-screen--sign-in" },
  { id: "data-list--loading-beside-loaded" },
  { id: "data-list--links" },
  // Wherever a merchant is named, its logo or its initials on its colour (#204).
  { id: "data-list--links-with-avatars" },
  { id: "data-categoryicon--in-rows" },
  // Every palette colour on its tile, on a block and on the page (#205).
  { id: "data-categoryicon--every-colour" },
  { id: "data-avatar--in-rows" },
  // Every colour of the palette, initials on their tile, in both schemes (#204).
  { id: "data-avatar--palette" },
  { id: "data-accountchip--kinds" },
  { id: "data-monthswitcher--default" },
  { id: "help-shortcutlist--default" },
  { id: "money-amount--tones" },
  { id: "money-delta--spending-up" },
  { id: "money-month-bar--default" },
  { id: "money-month-bar--overspent" },
  { id: "money-month-bar--narrow-part" },
  // The figures two a row at the narrowest phone (#36, #508), Storybook's `mobile1`.
  { id: "money-month-bar--phone", width: 320 },
  // The month in another currency, apart (#32).
  { id: "money-month-bar--other-currencies" },
  // A month over (#508): no figure after what is planned, the whole month against the average.
  { id: "money-month-bar--month-over" },
  { id: "money-delta--several" },
  { id: "money-breakdown--default" },
  { id: "money-breakdown--loading" },
  // An open row's figures against its average and the month before (#32).
  { id: "money-breakdown--detail-figures" },
  { id: "money-breakdown--merchants-with-avatars" },
  { id: "money-amount--counting" },
  { id: "money-movement-list--default" },
  { id: "money-investment-list--loss" },
  { id: "money-review-lines--default" },
  // The review's first lines, read only, and its link into the review mode (#32).
  { id: "money-review-lines--read-only" },
  // The recurring payments' calendar (#34): the month and the agenda, on a desktop and a phone.
  { id: "money-recurringcalendar--default" },
  { id: "money-recurringcalendar--agenda-view" },
  { id: "money-recurringcalendar--phone", width: 390 },
  { id: "money-recurringcalendar--phone-agenda", width: 390 },
  { id: "money-recurringcalendar--agenda-with-avatars" },
  // The planned payments beside the subscriptions, and what they still bring or take (#281).
  { id: "money-recurringcalendar--planned-agenda" },
  { id: "money-tocome--default" },
  // An income to come, its plus and a third sum (#508).
  { id: "money-tocome--with-income" },
  { id: "money-tocome--phone", width: 390 },
  // The review's warnings beside the payments they are about (#515): today's month and one over.
  { id: "money-tocome--warnings" },
  { id: "money-tocome--phone-warnings", width: 390 },
  { id: "money-tocome--month-over" },
  { id: "data-flag-list--default" },
  { id: "data-flag-list--with-avatars" },
  { id: "layout-folded--default" },
  { id: "layout-review-layout--desktop" },
  // The Overview's 1.0 layout (#508): one column on a phone in its own order, and the status line
  // with every statement imported, no fill.
  { id: "layout-review-layout--phone", width: 390, fullPage: true },
  { id: "layout-review-layout--all-imported" },
  // Benefit credits that expire, in the status line (#515).
  { id: "layout-review-layout--expiring-credits" },
  { id: "charts-spending-chart--default" },
  { id: "charts-bar-chart--default" },
  { id: "brand-brand--with-wordmark" },
  { id: "layout-app-shell--desktop" },
  { id: "layout-app-shell--block-with-avatar" },
  // A screen naming someone with a face after its sentence (#484), on a desktop and a phone.
  { id: "layout-app-shell--with-who" },
  { id: "layout-app-shell--with-who", name: "layout-app-shell--with-who-phone", width: 390 },
  // A page with `fill` on a phone: its list ends above the tab bar and scrolls in itself (#289).
  { id: "layout-app-shell--filled-page-on-phone", width: 390 },
  // The user's menu opened over the sidebar: a floating surface stands out from it (#104).
  {
    id: "layout-app-shell--desktop",
    open: "click",
    trigger: "Ada Example",
    name: "layout-app-shell--desktop-user-menu",
  },
  { id: "layout-user-menu--default", open: "click" },
  { id: "inputs-segmented-choice--default" },
  { id: "forms-moneyfield--default" },
  { id: "data-chip--several" },
  { id: "operations-filterlink--default" },
  { id: "accounts-overview--default" },
  // The accounts by bank (#209): a bank holding a loan, a hatched one, "No bank" last; the account's
  // bank field offering a creation; Settings, Banks: the list, a bank's sheet, a merge's question.
  { id: "accounts-overview--by-bank" },
  { id: "accounts-overview--phone-by-bank", width: 390, fullPage: true },
  { id: "forms-bankfield--creating", open: "focus" },
  { id: "settings-banks--default" },
  { id: "settings-banks--editing" },
  { id: "settings-banks--merging", open: "click", trigger: "Merge" },
  { id: "accounts-accountfigures--default" },
  { id: "accounts-balancecheck--disagrees" },
  { id: "accounts-balancechart--default" },
  { id: "accounts-accountsettings--card" },
  { id: "accounts-accountlines--with-show-older" },
  { id: "accounts-accountfigures--restricted" },
  { id: "accounts-accountsettings--benefit-account" },
  { id: "accounts-benefitcredits--default" },
  { id: "accounts-benefitcredits--uncovered" },
  // The 1.0 account page (#509): a first block per kind, the charts with their axes, the lines
  // folded by month, the details folded at the bottom.
  { id: "accounts-accountheadline--current" },
  { id: "accounts-accountheadline--loan" },
  { id: "accounts-accountheadline--benefit" },
  { id: "accounts-accountheadline--savings" },
  { id: "accounts-accountheadline--closed" },
  { id: "accounts-accountheadline--phone", width: 390 },
  { id: "accounts-balancechart--last-twelve-months" },
  { id: "accounts-balancechart--under-its-cap" },
  { id: "accounts-balancechart--capital-owed" },
  { id: "accounts-accountmonths--default" },
  { id: "accounts-accountmonths--phone", width: 390 },
  { id: "accounts-accountdetails--default" },
  // A loan's schedule on its page (#286): its summary and its instalments folded around today, a
  // table on a desktop and a list on a phone; the sheet that takes it, a table read and one refused.
  { id: "accounts-loanschedule--default" },
  { id: "accounts-loanschedule--phone", width: 390, fullPage: true },
  { id: "accounts-loanschedulesheet--read" },
  { id: "accounts-loanschedulesheet--refused" },
  { id: "accounts-loanschedulesheet--phone", width: 390 },
  { id: "forms-textareafield--error" },
  { id: "operations-operationslist--default" },
  // A line reads by its merchant's name, the bank's label under it (#413).
  { id: "operations-operationslist--with-merchants" },
  // What a line shows, a link to the lines that share it (#415).
  { id: "operations-operationslist--with-filter-links" },
  { id: "operations-operationslist--with-filter-links-on-phone", width: 390 },
  { id: "operations-operationslist--with-merchants-on-phone", width: 390 },
  { id: "operations-linedetail--read-by-merchant-name" },
  { id: "money-review-lines--with-merchants" },
  { id: "money-review-lines--with-merchants-phone", width: 390 },
  // A line that names no one shows its bank, and an instalment its loan (#418).
  { id: "operations-operationslist--bank-lines" },
  { id: "operations-operationslist--bank-lines-on-phone", width: 390 },
  { id: "operations-linedetail--bank-line" },
  { id: "operations-operationslist--with-avatars" },
  { id: "operations-linedetail--to-review" },
  // "To review only" off, then pressed with the others set (#184).
  { id: "operations-operationsfilters--default" },
  { id: "operations-operationsfilters--set" },
  // The merchant and the category a click on a line set, as chips (#415).
  { id: "operations-operationsfilters--with-merchant-and-category" },
  { id: "operations-operationsfilters--phone-with-merchant-and-category", width: 390 },
  { id: "operations-operationsfilters--french" },
  // A long category on one line, cut at its start (#558).
  { id: "operations-operationslist--long-category", width: 1024 },
  // On their screen (#494): the French bar on two rows, long categories cut at their start (#558)
  // and securities whole.
  { id: "operations-operationsfilters--on-the-screen-french", width: 1440 },
  { id: "operations-operationslist--on-the-screen-french", width: 1440 },
  { id: "investments-investmentfigures--split-on-the-screen", width: 390, fullPage: true },
  // A phone: the search and the Filters button, then the sheet it opens (#127).
  { id: "operations-operationsfilters--phone", width: 390 },
  {
    id: "operations-operationsfilters--phone",
    width: 390,
    open: "click",
    trigger: "Filters",
    name: "operations-operationsfilters--phone-sheet",
  },
  { id: "operations-operationslist--phone", width: 390 },
  { id: "operations-operationslayout--line-open" },
  // A line's detail in its side sheet over the list, in French, and a bottom sheet on a phone
  // (#128, #182).
  { id: "operations-operationslayout--line-open-french" },
  { id: "operations-operationslayout--phone", width: 390 },
  { id: "categories-categorytree--default" },
  { id: "categories-categorypicker--chosen" },
  // Where the bank's operations go (#197): beside their names, then above them on a phone.
  { id: "categories-categoryoperations--default" },
  { id: "categories-categoryoperations--phone", width: 390 },
  // One sheet to add or edit a category (#294): edited, new, a child in its parent's colour, a name
  // refused, being saved, and on a phone.
  { id: "categories-categorysheet--default" },
  { id: "categories-categorysheet--new" },
  { id: "categories-categorysheet--inherited" },
  { id: "categories-categorysheet--refused" },
  { id: "categories-categorysheet--saving", open: "click", trigger: "Save" },
  { id: "categories-categorysheet--phone", width: 320 },
  { id: "operations-linedetail--with-category" },
  { id: "operations-lineexpense--linked" },
  // Refunds of one purchase proposed together (#207), on a desktop and a phone, and their group
  // listed once among the lines to review, its mention said at every width.
  { id: "operations-lineexpense--several-refunds" },
  { id: "operations-lineexpense--several-refunds-phone", width: 390 },
  { id: "operations-operationslist--refunds-together" },
  { id: "operations-operationslist--refunds-together-phone", width: 390 },
  { id: "money-review-lines--refunds-together" },
  { id: "money-review-lines--refunds-together-phone", width: 390 },
  // A works council refund and the expense it funds, each on its side's detail (#29).
  { id: "operations-linefunding--funds" },
  { id: "operations-linefunding--funded-by" },
  // The planned payments (#282): their list, a payment's occurrences, its sheet with the preview of
  // its next occurrences, and what a line paid; on a desktop and a phone.
  { id: "planned-plannedlist--default" },
  { id: "planned-plannedlist--phone", width: 390 },
  // An income's chip stays whole beside a long name (#483), at the app's 1240 px and on a phone.
  { id: "planned-plannedlist--long-names", width: 984 },
  {
    id: "planned-plannedlist--long-names",
    name: "planned-plannedlist--long-names-phone",
    width: 390,
  },
  // Ten planned payments on their screen, the name first (#485), in the app's frame: its widths.
  ...[1024, 1440, 1920, 390].flatMap((width) =>
    ["on-the-screen", "on-the-screen-french"].map((story) => ({
      id: `planned-plannedlist--${story}`,
      name: `planned-plannedlist--${story}-${width}`,
      width,
      fullPage: true,
    })),
  ),
  { id: "planned-plannedoccurrences--default" },
  { id: "planned-plannedoccurrences--phone", width: 390 },
  { id: "planned-plannededitor--default" },
  { id: "planned-plannededitor--refused" },
  { id: "planned-plannededitor--phone", width: 390 },
  // A payment's amounts over time (#449), and its sheet with the day a new amount takes effect.
  { id: "planned-plannedamounts--default" },
  { id: "planned-plannededitor--amount-from" },
  { id: "operations-lineplanned--default" },
  // The mark of a line that paid a planned payment's occurrence (#454), alone and in both lists.
  { id: "operations-plannedmark--default" },
  { id: "operations-operationslist--with-planned-marks" },
  { id: "operations-operationslist--with-planned-marks-on-phone", width: 390 },
  { id: "accounts-accountlines--with-planned-marks" },
  // A trade's cash line (#455): the word in a category's place, both lists and the detail.
  { id: "operations-investmentmark--default" },
  { id: "operations-operationslist--with-trades" },
  { id: "operations-operationslist--with-trades-on-phone", width: 390 },
  { id: "accounts-accountlines--with-trades" },
  { id: "operations-linedetail--trade" },
  // A deposit's and a withdrawal's cash line (#482): their transfer, both lists and the detail.
  { id: "operations-operationslist--with-cash-moves" },
  { id: "operations-operationslist--with-cash-moves-on-phone", width: 390 },
  { id: "accounts-accountlines--with-cash-moves" },
  { id: "operations-linedetail--deposit" },
  // The user's note on a line (#457): in the list, where a row may take a third line, and its row in
  // the detail.
  { id: "operations-operationslist--with-notes" },
  { id: "operations-operationslist--with-notes-on-phone", width: 390 },
  { id: "operations-linenote--written" },
  { id: "operations-linenote--none" },
  { id: "operations-linenote--long" },
  // The subjects (#37): their tree, a subject's figures, its proposals, what attaches it, and its
  // sheet, on a desktop and a phone.
  { id: "subjects-subjecttree--default" },
  { id: "subjects-subjecttree--phone", width: 390 },
  // Long names beside dated figures: the column widens on a desktop, the tree whole on a phone (#298).
  { id: "subjects-subjecttree--long-names" },
  // A group (#300): its folder, bold name and line; its subjects at the head of its page.
  { id: "subjects-subjecttree--groups" },
  { id: "subjects-subjecttree--groups-on-phone", width: 390 },
  { id: "subjects-subjectgroup--with-itself" },
  { id: "subjects-subjectgroup--phone", width: 390 },
  { id: "subjects-subjecttree--long-names-on-phone", width: 390 },
  { id: "subjects-subjectfigures--with-loan" },
  // A subject bought with several loans (#295): what is owed and owned; its loans in the sheet.
  { id: "subjects-subjectfigures--with-loans" },
  { id: "subjects-subjectfigures--phone", width: 390 },
  { id: "subjects-subjecteditor--with-loans" },
  { id: "subjects-subjecteditor--with-loans-on-phone", width: 390 },
  { id: "data-block--groups" },
  { id: "subjects-subjectproposals--default" },
  { id: "subjects-subjectmerchants--with-other-rules" },
  { id: "subjects-subjecteditor--default" },
  { id: "subjects-subjecteditor--phone", width: 390 },
  // A paid-back subject (#217): its figures, its state and its payback lines.
  { id: "subjects-subjectpayback--default" },
  { id: "subjects-subjectpayback--phone", width: 390 },
  // What came back through its subjects, a row each, then its own lines (#357).
  { id: "subjects-subjectpayback--through-its-subjects" },
  { id: "subjects-subjectpayback--through-its-subjects-on-phone", width: 390 },
  // What the user still waits to be paid back for, under the tree (#217).
  { id: "subjects-paybackwaiting--default" },
  { id: "subjects-paybackwaiting--phone", width: 390 },
  // A line's receipts, each to download or delete, and "Attach a receipt" (#217).
  { id: "operations-receipts--default" },
  { id: "operations-receipts--phone", width: 390 },
  // A payback line's detail: the subject it pays back, no income (#217).
  { id: "operations-linepayback--default" },
  // Where the subjects meet the money (#37): a line's chips and "+ Add", the operations' column and
  // filter, an account's lines, a split by subject and the review's "by subject".
  { id: "subjects-subjectchips--in-detail" },
  { id: "operations-linedetail--with-subjects" },
  { id: "operations-linedetail--with-filter-links" },
  { id: "operations-operationslist--with-subjects" },
  { id: "operations-operationsfilters--with-subjects" },
  {
    id: "operations-operationsfilters--phone-with-subjects",
    width: 390,
    open: "click",
    trigger: "Filters",
    name: "operations-operationsfilters--phone-with-subjects-sheet",
  },
  { id: "accounts-accountlines--with-subjects" },
  { id: "operations-lineexpense--split-by-subject" },
  {
    id: "operations-lineexpense--split-sheet-by-subject",
    open: "click",
    trigger: "Split",
  },
  { id: "money-breakdown--subjects" },
  { id: "rules-ruleslist--default" },
  { id: "rules-ruleeditor--default" },
  { id: "rules-ruleproposal--default" },
  { id: "rules-ruleproposal--merchant" },
  // An intermediary's line that asks who was paid: its notice stands out in the detail (#30).
  { id: "operations-linemerchant--asks" },
  { id: "operations-linemerchant--assigned" },
  { id: "operations-linemerchant--with-logo" },
  // The dialog the Change button opens, over the page.
  {
    id: "operations-linemerchant--choosing",
    open: "click",
    trigger: "Change the merchant",
  },
  { id: "operations-linedetail--with-merchant" },
  // What Gousset proposes for a line to review, at the top of its detail, and Correct's dialog (#35).
  { id: "operations-reviewproposal--in-detail" },
  { id: "operations-reviewproposal--duplicate" },
  {
    id: "operations-reviewproposal--category",
    open: "click",
    trigger: "Correct CB GREENMARKET 2110 RIVERTON",
    name: "operations-reviewproposal--correcting",
  },
  // An account's tax envelope (#253): a PEA near its cap, a Livret A over it, on a desktop and a
  // phone; the form's section, its cap changed from the law's.
  { id: "accounts-enveloperules--pea-near-its-cap" },
  { id: "accounts-enveloperules--livret-a-over-its-cap" },
  { id: "accounts-enveloperules--phone", width: 390 },
  { id: "forms-envelopefields--pea-changed" },
  { id: "forms-envelopefields--phone", width: 390 },
  // Lines over several months and years (#456, #288): a separator where each month starts, with its
  // year in another, the days of other years with their year, on a desktop and on the narrowest
  // phone.
  { id: "data-monthseparator--default" },
  { id: "operations-operationslist--over-several-months" },
  { id: "accounts-accountlines--over-several-months" },
  { id: "operations-operationslist--over-several-years" },
  { id: "operations-operationslist--over-several-years-on-phone", width: 320 },
  { id: "accounts-accountlines--over-several-years" },
  { id: "accounts-accountlines--over-several-years-on-phone", width: 320 },
  // The month's subscriptions and instalment plans, each row's menu of answers (#324).
  { id: "money-recurring-list--default" },
  {
    id: "money-recurring-list--default",
    open: "click",
    trigger: "Actions for Corner Bakery",
    name: "money-recurring-list--menu",
  },
  { id: "money-recurring-list--phone", width: 390, fullPage: true },
  // A price that rose and a subscription that stopped (#515).
  { id: "money-recurring-list--warnings" },
];

async function openPopup(page: Page, open: Shot["open"], name: Shot["trigger"]) {
  const trigger =
    name === undefined
      ? page.locator("#storybook-root button").first()
      : page.getByRole("button", { name, exact: true });

  if (open === "click") {
    await trigger.click();
  } else if (open === "focus") {
    await page.keyboard.press("Tab");
  }
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-24T12:00:00Z"));
});

for (const scheme of ["light", "dark"] as const) {
  for (const shot of SHOTS) {
    const name = shot.name ?? shot.id;

    test(`${name}, ${scheme}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== "chromium", "Screenshotted on the desktop Chromium");

      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });

      if (shot.width !== undefined) {
        await page.setViewportSize({ width: shot.width, height: 568 });
      }

      await page.goto(`/iframe.html?id=${shot.id}&viewMode=story`);
      await page.locator("#storybook-root > *").first().waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      if (shot.open !== undefined) {
        await openPopup(page, shot.open, shot.trigger);
        // The visible popup: a trigger's own tooltip sits closed and hidden in the page too.
        await expect(
          page
            .locator(
              '[role="dialog"], [role="menu"], [role="tooltip"], [role="listbox"], [data-slot$="-content"][data-open]',
            )
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
      }

      if (shot.field !== undefined) {
        await page.getByLabel(shot.field, { exact: true }).focus();
      }

      // Bklit uncovers a chart's lines through a clip that starts with no width, even under reduced
      // motion: a screenshot taken before it opens holds the grid and the axes alone.
      const reveals = page.locator('clipPath[id^="chart-grow-clip"] rect');

      await expect
        .poll(() =>
          reveals.evaluateAll((rects) => rects.map((rect) => getComputedStyle(rect).width)),
        )
        .not.toContain("0px");

      await expect(page).toHaveScreenshot(`${name}-${scheme}.png`, {
        fullPage: shot.fullPage === true,
      });
    });
  }
}
