// The texts `packages/ui` writes on its own (a retry button, a toast's wording). They live in
// the app's messages (`packages/i18n/messages`, keys `ui*`), written in English and translated
// into French; this file only gathers them by component family, in one language. A text that
// names the user's data is given by the page as a prop, never written here.
import type { CategoryColorKey, CategoryIconKey } from "@gousset/core/category-looks";
import { m } from "@gousset/i18n/messages";
import { getLocale } from "@gousset/i18n/runtime";
import type { Locale } from "@gousset/i18n/runtime";

/** Which plural form a count takes, in each language: built once. */
const pluralRules = {
  en: new Intl.PluralRules("en"),
  fr: new Intl.PluralRules("fr"),
} satisfies { [Language in Locale]: Intl.PluralRules };

function uiMessages(locale: Locale) {
  const options = { locale };

  return {
    loading: m.uiLoading({}, options),
    states: {
      errorTitle: m.uiErrorTitle({}, options),
      errorMessage: m.uiErrorMessage({}, options),
      retry: m.uiRetry({}, options),
    },
    /** Each palette colour's name, said for its swatch (#205). */
    palette: {
      red: m.uiColorRed({}, options),
      orange: m.uiColorOrange({}, options),
      amber: m.uiColorAmber({}, options),
      olive: m.uiColorOlive({}, options),
      green: m.uiColorGreen({}, options),
      teal: m.uiColorTeal({}, options),
      cyan: m.uiColorCyan({}, options),
      blue: m.uiColorBlue({}, options),
      indigo: m.uiColorIndigo({}, options),
      violet: m.uiColorViolet({}, options),
      pink: m.uiColorPink({}, options),
      grey: m.uiColorGrey({}, options),
    } satisfies { [Color in CategoryColorKey]: string },
    /** Each category icon's name, by what it means, said for its choice (#205). */
    categoryIcons: {
      housing: m.uiIconHousing({}, options),
      rent: m.uiIconRent({}, options),
      "home-purchase": m.uiIconHomePurchase({}, options),
      moving: m.uiIconMoving({}, options),
      energy: m.uiIconEnergy({}, options),
      insurance: m.uiIconInsurance({}, options),
      repairs: m.uiIconRepairs({}, options),
      groceries: m.uiIconGroceries({}, options),
      supermarket: m.uiIconSupermarket({}, options),
      market: m.uiIconMarket({}, options),
      bakery: m.uiIconBakery({}, options),
      transport: m.uiIconTransport({}, options),
      fuel: m.uiIconFuel({}, options),
      train: m.uiIconTrain({}, options),
      car: m.uiIconCar({}, options),
      parking: m.uiIconParking({}, options),
      restaurants: m.uiIconRestaurants({}, options),
      cafe: m.uiIconCafe({}, options),
      takeaway: m.uiIconTakeaway({}, options),
      health: m.uiIconHealth({}, options),
      doctor: m.uiIconDoctor({}, options),
      pharmacy: m.uiIconPharmacy({}, options),
      "personal-care": m.uiIconPersonalCare({}, options),
      leisure: m.uiIconLeisure({}, options),
      sport: m.uiIconSport({}, options),
      culture: m.uiIconCulture({}, options),
      travel: m.uiIconTravel({}, options),
      hobbies: m.uiIconHobbies({}, options),
      games: m.uiIconGames({}, options),
      shopping: m.uiIconShopping({}, options),
      clothes: m.uiIconClothes({}, options),
      electronics: m.uiIconElectronics({}, options),
      garden: m.uiIconGarden({}, options),
      subscriptions: m.uiIconSubscriptions({}, options),
      phone: m.uiIconPhone({}, options),
      streaming: m.uiIconStreaming({}, options),
      software: m.uiIconSoftware({}, options),
      family: m.uiIconFamily({}, options),
      children: m.uiIconChildren({}, options),
      education: m.uiIconEducation({}, options),
      books: m.uiIconBooks({}, options),
      gifts: m.uiIconGifts({}, options),
      pets: m.uiIconPets({}, options),
      fees: m.uiIconFees({}, options),
      bank: m.uiIconBank({}, options),
      loan: m.uiIconLoan({}, options),
      cash: m.uiIconCash({}, options),
      taxes: m.uiIconTaxes({}, options),
      salary: m.uiIconSalary({}, options),
      pay: m.uiIconPay({}, options),
      bonus: m.uiIconBonus({}, options),
      benefits: m.uiIconBenefits({}, options),
      investments: m.uiIconInvestments({}, options),
      interest: m.uiIconInterest({}, options),
      dividends: m.uiIconDividends({}, options),
      reimbursements: m.uiIconReimbursements({}, options),
      "expense-claims": m.uiIconExpenseClaims({}, options),
      other: m.uiIconOther({}, options),
    } satisfies { [Icon in CategoryIconKey]: string },
    pieces: {
      uncategorised: m.uiUncategorised({}, options),
      month: m.uiMonth({}, options),
      previousMonth: m.uiPreviousMonth({}, options),
      nextMonth: m.uiNextMonth({}, options),
      remove: (name: string) => m.uiRemove({ name }, options),
    },
    /** `LogoField`'s buttons. */
    logo: {
      choose: m.uiLogoChoose({}, options),
      replace: m.uiLogoReplace({}, options),
      remove: m.uiLogoRemove({}, options),
    },
    /** `TextListField`'s button. */
    list: {
      add: m.uiListAdd({}, options),
      remove: (value: string) => m.uiRemove({ name: value }, options),
    },
    forms: {
      noMatch: m.uiNoMatch({}, options),
      results: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiResultsOne({ count }, options)
          : m.uiResultsOther({ count }, options),
      showOptions: m.uiShowOptions({}, options),
      chooseDate: m.uiChooseDate({}, options),
      previousMonth: m.uiPreviousMonth({}, options),
      nextMonth: m.uiNextMonth({}, options),
      dateFormat: (example: string) => m.uiDateFormat({ example }, options),
      /** The calendar's language (month and day names, the typed date's order). */
      dateLocale: locale,
      /** The calendar's first day of the week, 0 for Sunday. */
      weekStartsOn: locale === "fr" ? 1 : 0,
    },
    overlays: {
      close: m.uiClose({}, options),
      cancel: m.uiCancel({}, options),
    },
    charts: {
      /** The language of the amounts, days and months a chart writes. */
      locale,
      empty: m.uiChartEmpty({}, options),
      /** The button under a chart that opens its figures as a table. */
      showFigures: m.uiChartShowFigures({}, options),
      hideFigures: m.uiChartHideFigures({}, options),
      /** The table's first column. */
      day: m.uiChartDay({}, options),
      month: m.uiMonth({}, options),
    },
    notify: {
      /** The toasts' landmark, reached with F6. */
      region: m.uiNotifyRegion({}, options),
      saved: m.uiNotifySaved({}, options),
      failed: m.uiNotifyFailed({}, options),
      retry: m.uiNotifyRetry({}, options),
      /** A progress toast's title when the caller gives none. */
      working: m.uiNotifyWorking({}, options),
      /** A progress toast resolved without a title of the caller's. */
      done: m.uiNotifyDone({}, options),
      undo: m.uiNotifyUndo({}, options),
      undone: m.uiNotifyUndone({}, options),
      undoFailed: m.uiNotifyUndoFailed({}, options),
      dismiss: m.uiNotifyDismiss({}, options),
      /** Said once a toast's button has been working for a second. */
      pending: m.uiNotifyPending({}, options),
    },
    money: {
      /** After the amount: "€3,120 received". */
      received: m.uiMoneyReceived({}, options),
      /** Each part of the month bar, after its amount. */
      roles: {
        spent: m.uiMoneySpent({}, options),
        saved: m.uiMoneySaved({}, options),
        left: m.uiMoneyLeft({}, options),
      },
      /** The month's figures, each above its amount (#508). */
      figures: {
        received: m.uiMoneyFigureReceived({}, options),
        spent: m.uiMoneyFigureSpent({}, options),
        saved: m.uiMoneyFigureSaved({}, options),
        left: m.uiMoneyFigureLeft({}, options),
      },
      /** The fifth figure, apart: what is left once what is planned is paid (#508). */
      afterPlanned: m.uiMoneyAfterPlanned({}, options),
      /** At the end of the bar's key: what the bar is the whole of. */
      ofReceived: (amount: string) => m.uiMoneyOfReceived({ amount }, options),
      /** The bar, for screen readers: its parts, and of left what is planned. */
      barLabel: (amounts: {
        received: string;
        spent: string;
        saved: string;
        left: string;
        planned: string | null;
      }) =>
        amounts.planned === null
          ? m.uiMoneyBarLabel(amounts, options)
          : m.uiMoneyBarLabelPlanned({ ...amounts, planned: amounts.planned }, options),
      /** In place of "set aside" when more came back from savings than went to them. */
      takenFromSavings: m.uiMoneyTakenFromSavings({}, options),
      /** The month bar's parts, as a group. */
      parts: m.uiMoneyParts({}, options),
      /** A change and what it is against ("5%", "your 6-month average"). */
      deltaMore: (change: string, reference: string) =>
        m.uiDeltaMore({ change, reference }, options),
      deltaLess: (change: string, reference: string) =>
        m.uiDeltaLess({ change, reference }, options),
      deltaSteady: (reference: string) => m.uiDeltaSteady({ reference }, options),
      overBenchmark: m.uiOverBenchmark({}, options),
      benchmark: (amount: string) => m.uiBenchmark({ amount }, options),
      /** A benchmark the user set, rather than the average. */
      benchmarkSet: (amount: string) => m.uiBenchmarkSet({ amount }, options),
      moreRows: (count: number) => m.uiMoreRows({ count }, options),
      /** The button that shows the rows a list leaves out: never "more", the frame's own menu. */
      showOtherRows: (count: number) => m.uiShowOtherRows({ count }, options),
      empty: m.uiMoneyEmpty({}, options),
      /** After a credit on a benefit account's name, its lock's words (#508). */
      restricted: m.uiMoneyRestricted({}, options),
      /** A movement into an investment account, then what it bought: "buy World index ETF". */
      bought: (name: string) => m.uiMoneyBought({ name }, options),
      /** What an investment's gain is measured against: its net contributions. */
      putIn: m.uiMoneyPutIn({}, options),
      /**
       * Under what was received, the lines that may be refunds (#208), left out of it until the user
       * answers: "Not in received: €30 that may be a refund (1 line)", the amount and count written.
       */
      maybeRefunds: (count: number, written: string, amount: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiMoneyMaybeRefundsOne({ amount }, options)
          : m.uiMoneyMaybeRefundsOther({ count: written, amount }, options),
    },
    /** A loan's schedule on its page and the sheet that takes it (#286). */
    loans: {
      day: m.uiLoansDay({}, options),
      instalment: m.uiLoansInstalment({}, options),
      interest: m.uiLoansInterest({}, options),
      insurance: m.uiLoansInsurance({}, options),
      capital: m.uiLoansCapital({}, options),
      capitalLeft: m.uiLoansCapitalLeft({}, options),
      paidBy: m.uiLoansPaidBy({}, options),
      toCome: m.uiLoansToCome({}, options),
      unmatched: m.uiLoansUnmatched({}, options),
      instalments: m.uiLoansInstalments({}, options),
      showEarlier: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiLoansShowEarlierOne({ count }, options)
          : m.uiLoansShowEarlierOther({ count }, options),
      showLater: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiLoansShowLaterOne({ count }, options)
          : m.uiLoansShowLaterOther({ count }, options),
      /** On a phone, what an instalment is made of, each amount already written. */
      parts: (interest: string, insurance: string, capital: string) =>
        m.uiLoansParts({ interest, insurance, capital }, options),
      left: (amount: string) => m.uiLoansLeft({ amount }, options),
      textLabel: m.uiLoansTextLabel({}, options),
      textHint: m.uiLoansTextHint({}, options),
      textPlaceholder: m.uiLoansTextPlaceholder({}, options),
      fileLabel: m.uiLoansFileLabel({}, options),
      fileDescription: m.uiLoansFileDescription({}, options),
      read: m.uiLoansRead({}, options),
      save: m.uiLoansSave({}, options),
      whatWasRead: m.uiLoansWhatWasRead({}, options),
      midLoan: m.uiLoansMidLoan({}, options),
      midLoanHint: m.uiLoansMidLoanHint({}, options),
    },
    accounts: {
      /** The "Tracking" column and the settings' value: how the account is followed. */
      trackingLines: m.uiAccountsTrackingLines({}, options),
      trackingBalance: m.uiAccountsTrackingBalance({}, options),
      /** How far statements go, when there is none yet. */
      noStatement: m.uiAccountsNoStatement({}, options),
      /** Beside the date, when the import lags behind the month (⚠). */
      importBehind: m.uiAccountsImportBehind({}, options),
      closed: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiAccountsClosedOne({ count }, options)
          : m.uiAccountsClosedOther({ count }, options),
      showOlderLines: m.uiAccountsShowOlderLines({}, options),
      noLines: m.uiAccountsNoLines({}, options),
      balanceChecked: m.uiAccountsBalanceChecked({}, options),
      balanceMismatch: m.uiAccountsBalanceMismatch({}, options),
      balanceAgrees: (app: string, statement: string, day: string) =>
        m.uiAccountsBalanceAgrees({ app, statement, day }, options),
      balanceDisagrees: (app: string, statement: string, day: string, difference: string) =>
        m.uiAccountsBalanceDisagrees({ app, statement, day, difference }, options),
      balanceNoStatement: m.uiAccountsBalanceNoStatement({}, options),
      /** Before the earlier statement balances that disagree, once the latest check is shown. */
      balanceAlsoDiffers: m.uiAccountsBalanceAlsoDiffers({}, options),
      balanceOnDay: (day: string) => m.uiAccountsBalanceOnDay({ day }, options),
      /** An investment account's headline (#491): its positions' value with its cash, or unknown. */
      valueOnDay: (day: string) => m.uiAccountsValueOnDay({ day }, options),
      valueUnknown: m.uiAccountsValueUnknown({}, options),
      inPeriod: (period: string) => m.uiAccountsInPeriod({ period }, options),
      outPeriod: (period: string) => m.uiAccountsOutPeriod({ period }, options),
      settingsKind: m.uiAccountsSettingsKind({}, options),
      settingsTracking: m.uiAccountsSettingsTracking({}, options),
      settingsCurrency: m.uiAccountsSettingsCurrency({}, options),
      settingsOpenedOn: m.uiAccountsSettingsOpenedOn({}, options),
      settingsInstitution: m.uiAccountsSettingsInstitution({}, options),
      settingsSettlesInto: m.uiAccountsSettingsSettlesInto({}, options),
      settingsNotSet: m.uiAccountsSettingsNotSet({}, options),
      /** A benefit account's setting: the order its credits are used in. */
      settingsCreditOrder: m.uiAccountsSettingsCreditOrder({}, options),
      /** An account kept by its balance: the category its movements go to. */
      settingsBalanceCategory: m.uiAccountsSettingsBalanceCategory({}, options),
      settingsIban: m.uiAccountsSettingsIban({}, options),
      settingsNumber: m.uiAccountsSettingsNumber({}, options),
      settingsRecognised: m.uiAccountsSettingsRecognised({}, options),
      settingsForget: m.uiAccountsSettingsForget({}, options),
      settingsForgetIban: m.uiAccountsSettingsForgetIban({}, options),
      settingsForgetNumber: m.uiAccountsSettingsForgetNumber({}, options),
      /** `BenefitCredits`: a benefit account's credits and when they expire. */
      creditsTitle: m.uiAccountsCreditsTitle({}, options),
      creditsExpiring: m.uiAccountsCreditsExpiring({}, options),
      creditsExpiredOn: (day: string) => m.uiAccountsCreditsExpiredOn({ day }, options),
      creditsExpiresOn: (day: string) => m.uiAccountsCreditsExpiresOn({ day }, options),
      creditsNeverExpires: m.uiAccountsCreditsNeverExpires({}, options),
      /** A credit's chip: "expires 31 Dec." */
      creditsExpires: (day: string) => m.uiAccountsCreditsExpires({ day }, options),
      /** After what is left of a credit: "of €200.00". */
      creditsOf: (amount: string) => m.uiAccountsCreditsOf({ amount }, options),
      creditsEditExpiry: m.uiAccountsCreditsEditExpiry({}, options),
      /** The expiry button's name, unique on the page: "Expiry date of MEALCARD CREDIT". */
      creditsEditExpiryOf: (label: string) => m.uiAccountsCreditsEditExpiryOf({ label }, options),
      creditsUncovered: (amount: string) => m.uiAccountsCreditsUncovered({ amount }, options),
      creditsEmpty: m.uiAccountsCreditsEmpty({}, options),
      /** The credits' table (#509): its columns, and a credit that never expires. */
      creditsCredited: m.uiAccountsCreditsCredited({}, options),
      creditsAmount: m.uiAccountsCreditsAmount({}, options),
      creditsLeft: m.uiAccountsCreditsLeft({}, options),
      creditsExpiresColumn: m.uiAccountsCreditsExpiresColumn({}, options),
      creditsNoExpiry: m.uiAccountsCreditsNoExpiry({}, options),
      /** The accounts page's choice of grouping (#209): by use, or by bank. */
      grouping: m.uiAccountsGrouping({}, options),
      byUse: m.uiAccountsByUse({}, options),
      byBank: m.uiAccountsByBank({}, options),
      /** The group of the accounts at no bank, last. */
      noBank: m.uiAccountsNoBank({}, options),
      /** How many accounts a bank holds: "3 accounts", "no account". */
      count: (count: number) => {
        if (count === 0) {
          return m.uiAccountsCountNone({}, options);
        }

        return pluralRules[locale].select(count) === "one"
          ? m.uiAccountsCountOne({ count }, options)
          : m.uiAccountsCountOther({ count }, options);
      },
      /** Beside a bank's net total, when it holds money and owes some: the two amounts written. */
      bankSplit: (held: string, owed: string) => m.uiAccountsBankSplit({ held, owed }, options),
    },
    /** The user's banks (#209): the account's bank field, and Settings, Banks. */
    banks: {
      field: m.uiBanksField({}, options),
      fieldDescription: m.uiBanksFieldDescription({}, options),
      /** The bank field's first line for a name none of the user's banks has. */
      create: (name: string) => m.uiBanksCreate({ name }, options),
      list: m.uiBanksList({}, options),
      newBank: m.uiBanksNew({}, options),
      newDescription: m.uiBanksNewDescription({}, options),
      name: m.uiBanksName({}, options),
      color: m.uiBanksColor({}, options),
      colorAutomatic: m.uiBanksColorAutomatic({}, options),
      logo: m.uiBanksLogo({}, options),
      logoDescription: m.uiBanksLogoDescription({}, options),
      accounts: m.uiBanksAccounts({}, options),
      accountsNone: m.uiBanksAccountsNone({}, options),
      accountClosed: (name: string) => m.uiBanksAccountClosed({ name }, options),
      mergeInto: m.uiBanksMergeInto({}, options),
      mergeSearch: m.uiBanksMergeSearch({}, options),
      mergeAbout: m.uiBanksMergeAbout({}, options),
      mergeWhat: (bank: string, into: string) => m.uiBanksMergeWhat({ bank, into }, options),
      merge: m.uiBanksMerge({}, options),
      mergeTitle: (bank: string, into: string) => m.uiBanksMergeTitle({ bank, into }, options),
      delete: m.uiBanksDelete({}, options),
      deleteHeld: m.uiBanksDeleteHeld({}, options),
      deleteTitle: (bank: string) => m.uiBanksDeleteTitle({ bank }, options),
      deleteWhat: m.uiBanksDeleteWhat({}, options),
      save: m.uiBanksSave({}, options),
      add: m.uiBanksAdd({}, options),
    },
    /** `SecurityNames` and `SecurityNameForm`: the ISINs given for securities' names (#472). */
    securityNames: {
      list: m.uiSecurityNamesList({}, options),
      change: m.uiSecurityNamesChange({}, options),
      changeLabel: (name: string) => m.uiSecurityNamesChangeLabel({ name }, options),
      forget: m.uiSecurityNamesForget({}, options),
      forgetLabel: (name: string) => m.uiSecurityNamesForgetLabel({ name }, options),
      changeTitle: m.uiSecurityNamesChangeTitle({}, options),
      field: m.uiSecurityNamesField({}, options),
      save: m.uiSecurityNamesSave({}, options),
      savedTitle: m.uiSecurityNamesSavedTitle({}, options),
      done: m.uiSecurityNamesDone({}, options),
    },
    /** `EnvelopeRules` and `EnvelopeFields`: an account's tax envelope, on its page and form. */
    envelopes: {
      /** What counts against the cap: the money paid in, or the balance. */
      paidIn: m.uiEnvelopePaidIn({}, options),
      balance: m.uiEnvelopeBalance({}, options),
      countedOfCap: (counted: string, cap: string) =>
        m.uiEnvelopeCountedOfCap({ counted, cap }, options),
      capOf: (cap: string) => m.uiEnvelopeCapOf({ cap }, options),
      /** What counts unknown, beside the cap (#399): "Unknown, cap of €150,000". */
      unknownOfCap: (cap: string) => m.uiEnvelopeUnknownOfCap({ cap }, options),
      left: (amount: string) => m.uiEnvelopeLeft({ amount }, options),
      /** The room left when deposits may be missing (#397), and since when they are known. */
      leftAtMost: (amount: string) => m.uiEnvelopeLeftAtMost({ amount }, options),
      knownSince: (day: string) => m.uiEnvelopeKnownSince({ day }, options),
      overCap: (amount: string) => m.uiEnvelopeOverCap({ amount }, options),
      noCap: m.uiEnvelopeNoCap({}, options),
      roomUnknown: m.uiEnvelopeRoomUnknown({}, options),
      keyDate: m.uiEnvelopeKeyDate({}, options),
      /** How long until the key date, its parts already written: "In 4 years and 3 months". */
      until: (time: string) => m.uiEnvelopeUntil({ time }, options),
      reached: m.uiEnvelopeReached({}, options),
      openedOn: (day: string) => m.uiEnvelopeOpenedOn({ day }, options),
      years: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiEnvelopeYearsOne({ count }, options)
          : m.uiEnvelopeYearsOther({ count }, options),
      months: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiEnvelopeMonthsOne({ count }, options)
          : m.uiEnvelopeMonthsOther({ count }, options),
      days: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiEnvelopeDaysOne({ count }, options)
          : m.uiEnvelopeDaysOther({ count }, options),
      twoParts: (first: string, second: string) => m.uiEnvelopeTwoParts({ first, second }, options),
      /** What each envelope implies, under its figures. */
      implies: {
        pea: m.uiEnvelopeImpliesPea({}, options),
        life_insurance: m.uiEnvelopeImpliesLifeInsurance({}, options),
        livret_a: m.uiEnvelopeImpliesLivretA({}, options),
        other: m.uiEnvelopeImpliesOther({}, options),
        per: m.uiEnvelopeImpliesPer({}, options),
      },
      /** A PER's key date (#530): the retirement day, before which its money is locked. */
      retirementDay: m.uiEnvelopeRetirementDay({}, options),
      lockedFor: (time: string) => m.uiEnvelopeLockedFor({ time }, options),
      unlocked: m.uiEnvelopeUnlocked({}, options),
      /** The form's section, and where its values come from. */
      title: m.uiEnvelopeTitle({}, options),
      aboutLaw: m.uiEnvelopeAboutLaw({}, options),
      aboutOwn: m.uiEnvelopeAboutOwn({}, options),
      backToRule: m.uiEnvelopeBackToRule({}, options),
      /** The button's name, unique in the form: "Back to the rule (Cap)". */
      backToRuleFor: (field: string) => m.uiEnvelopeBackToRuleFor({ field }, options),
    },
    /** `RecurringCalendar`: what recurs this month, and the marks it draws. */
    recurring: {
      views: m.uiRecurringViews({}, options),
      /** Its month switcher's name, apart from the page's own "Month". */
      month: m.uiRecurringMonth({}, options),
      viewMonth: m.uiRecurringViewMonth({}, options),
      viewAgenda: m.uiRecurringViewAgenda({}, options),
      paid: m.uiRecurringPaid({}, options),
      due: m.uiRecurringDue({}, options),
      stopped: m.uiRecurringStopped({}, options),
      expiring: m.uiRecurringExpiring({}, options),
      planned: m.uiRecurringPlanned({}, options),
      late: m.uiRecurringLate({}, options),
      changed: m.uiRecurringChanged({}, options),
      /** Beside a planned payment paid of another amount: "Planned €640.00". */
      plannedFrom: (amount: string) => m.uiRecurringPlannedFrom({ amount }, options),
      priceRise: m.uiRecurringPriceRise({}, options),
      /** Beside a payment that costs more than before: "Price up from €8.99". */
      priceRiseFrom: (amount: string) => m.uiRecurringPriceRiseFrom({ amount }, options),
      today: m.uiRecurringToday({}, options),
      legend: m.uiRecurringLegend({}, options),
      empty: m.uiRecurringEmpty({}, options),
    },
    /** `ToCome`: what is still to come this month (#508). */
    toCome: {
      /** The list, for screen readers. */
      list: m.uiToComeList({}, options),
      toSpend: m.uiToComeToSpend({}, options),
      toSetAside: m.uiToComeToSetAside({}, options),
      toReceive: m.uiToComeToReceive({}, options),
      /** The line the payments paid this month fold under. */
      paid: m.uiToComePaid({}, options),
    },
    /** `RecurringList`: a row's menu button, named after it (#324). */
    recurringList: {
      actionsFor: (name: string) => m.uiRecurringActionsFor({ name }, options),
    },
    jobs: {
      /** A background job's state, beside its title. */
      waiting: m.uiJobWaiting({}, options),
      step: (at: number, of: number) => m.uiJobStep({ at, of }, options),
      retrying: (attempt: number, attempts: number) =>
        m.uiJobRetrying({ attempt, attempts }, options),
      completed: m.uiJobCompleted({}, options),
      failed: (attempts: number) =>
        attempts === 1 ? m.uiJobFailedOnce({}, options) : m.uiJobFailedAfter({ attempts }, options),
      /** How much of a step is done: "312 of 1,204". */
      counts: (done: string, total: string) => m.uiJobCounts({ done, total }, options),
      retry: m.uiJobRetry({}, options),
    },
    imports: {
      /** The file drop's button, which opens the file picker. */
      chooseFiles: m.uiImportChooseFiles({}, options),
      /** Said in place of the dash of a value the import has not found yet. */
      notKnown: m.uiImportNotKnown({}, options),
    },
    operations: {
      /** The chip on a line held for review. */
      toReview: m.uiOperationsToReview({}, options),
      empty: m.uiOperationsEmpty({}, options),
      loadingMore: m.uiOperationsLoadingMore({}, options),
      columns: {
        day: m.uiOperationsColumnDay({}, options),
        label: m.uiOperationsColumnLabel({}, options),
        account: m.uiOperationsColumnAccount({}, options),
        category: m.uiOperationsColumnCategory({}, options),
        subjects: m.uiOperationsColumnSubjects({}, options),
        amount: m.uiOperationsColumnAmount({}, options),
      },
      /** How many lines match, the count already written: "1,234 lines". */
      lines: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiOperationsLinesOne({ count: written }, options)
          : m.uiOperationsLinesOther({ count: written }, options),
      filters: m.uiOperationsFilters({}, options),
      search: m.uiOperationsSearch({}, options),
      searchPlaceholder: m.uiOperationsSearchPlaceholder({}, options),
      account: m.uiOperationsColumnAccount({}, options),
      allAccounts: m.uiOperationsAllAccounts({}, options),
      /** The subject filter (#37): one subject's expenses, its descendants' with them. */
      subject: m.uiOperationsSubject({}, options),
      allSubjects: m.uiOperationsAllSubjects({}, options),
      /** The chips of the filters a click on a line set (#415), a list's name. */
      activeFilters: m.uiOperationsActiveFilters({}, options),
      category: m.uiOperationsColumnCategory({}, options),
      /** A name a line shows, a link to the lines that share it (#415): the link's description. */
      filterBy: (name: string) => m.uiOperationsFilterBy({ name }, options),
      /** In a line's detail, under its category: the link to the lines of that category. */
      linesOfCategory: (name: string) => m.uiOperationsLinesOfCategory({ name }, options),
      from: m.uiOperationsFrom({}, options),
      to: m.uiOperationsTo({}, options),
      min: m.uiOperationsMin({}, options),
      max: m.uiOperationsMax({}, options),
      onlyToReview: m.uiOperationsOnlyToReview({}, options),
      clear: m.uiOperationsClear({}, options),
      /** The amount pair's own words, in the filter row: "Amount min – max". */
      amount: m.uiOperationsColumnAmount({}, options),
      minPlaceholder: m.uiOperationsMinPlaceholder({}, options),
      maxPlaceholder: m.uiOperationsMaxPlaceholder({}, options),
      /** The filters sheet's button, which closes it: "Show 1,234 lines", the count written. */
      showLines: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiOperationsShowLinesOne({ count: written }, options)
          : m.uiOperationsShowLinesOther({ count: written }, options),
      /** The same button while the count is not known yet. */
      showTheLines: m.uiOperationsShowLines({}, options),
      bookedOn: m.uiOperationsBookedOn({}, options),
      valueOn: m.uiOperationsValueOn({}, options),
      rawLabel: m.uiOperationsRawLabel({}, options),
      memo: m.uiOperationsMemo({}, options),
      counterparty: m.uiOperationsCounterparty({}, options),
      originalAmount: m.uiOperationsOriginalAmount({}, options),
      expiresOn: m.uiOperationsExpiresOn({}, options),
      looksLike: (line: string) => m.uiOperationsLooksLike({ line }, options),
      source: m.uiOperationsSource({}, options),
      importedFrom: m.uiOperationsImportedFrom({}, options),
      importedOn: m.uiOperationsImportedOn({}, options),
      period: m.uiOperationsPeriod({}, options),
      enteredByHand: m.uiOperationsEnteredByHand({}, options),
      /** `LineTransfer`: the transfer a line is a side of, or the lines that may be its other side. */
      transferTo: (account: string) => m.uiOperationsTransferTo({ account }, options),
      transferFrom: (account: string) => m.uiOperationsTransferFrom({ account }, options),
      setAside: m.uiOperationsSetAside({}, options),
      madeByApp: (account: string) => m.uiOperationsMadeByApp({ account }, options),
      notATransfer: m.uiOperationsNotATransfer({}, options),
      unpairTitle: m.uiOperationsUnpairTitle({}, options),
      unpairDescription: m.uiOperationsUnpairDescription({}, options),
      /** The other side was made by the app: unpairing deletes it. */
      unpairDescriptionMade: (account: string) =>
        m.uiOperationsUnpairDescriptionMade({ account }, options),
      unpair: m.uiOperationsUnpair({}, options),
      maybeTransfer: m.uiOperationsMaybeTransfer({}, options),
      pairAsTransfer: m.uiOperationsPairAsTransfer({}, options),
      pairDescription: m.uiOperationsPairDescription({}, options),
      otherSide: m.uiOperationsOtherSide({}, options),
      pair: m.uiOperationsPair({}, options),
      /** `LineExpense`: an expense made of several lines, a split line, a refund proposed. */
      oneExpense: m.uiOperationsOneExpense({}, options),
      oneIncome: m.uiOperationsOneIncome({}, options),
      payments: m.uiOperationsPayments({}, options),
      refunds: m.uiOperationsRefunds({}, options),
      netCost: m.uiOperationsNetCost({}, options),
      netReceived: m.uiOperationsNetReceived({}, options),
      /** The open line among its expense's parts: "This line: CB GREENMARKET". */
      thisLine: (label: string) => m.uiOperationsThisLine({ label }, options),
      separate: m.uiOperationsSeparate({}, options),
      separateTitle: m.uiOperationsSeparateTitle({}, options),
      separateDescription: m.uiOperationsSeparateDescription({}, options),
      separateConfirm: m.uiOperationsSeparateConfirm({}, options),
      splitAcross: (count: number) => m.uiOperationsSplitAcross({ count }, options),
      maybeRefund: m.uiOperationsMaybeRefund({}, options),
      maybeRefundDescription: m.uiOperationsMaybeRefundDescription({}, options),
      /** A line that counts as no income until the user answers (#208). */
      maybeRefundWaiting: m.uiOperationsMaybeRefundWaiting({}, options),
      /** A noted balance's movement on an investment account or a loan (#411): no category. */
      valueChange: m.uiOperationsValueChange({}, options),
      valueChangeDescription: m.uiOperationsValueChangeDescription({}, options),
      notARefund: m.uiOperationsNotARefund({}, options),
      /** The other lines coming back proposed with this one as refunds of a purchase (#207). */
      refundsOfPurchase: m.uiOperationsRefundsOfPurchase({}, options),
      /** A line to review listed for its group: "with 1 other refund of this purchase"; none: "". */
      refundsWith: (count: number) =>
        count === 0
          ? ""
          : pluralRules[locale].select(count) === "one"
            ? m.uiOperationsRefundsWithOne({ count }, options)
            : m.uiOperationsRefundsWithOther({ count }, options),
      thisRefund: m.uiOperationsThisRefund({}, options),
      /** A refund among them, as its box is named: "Oct 4, CARD PIXELPLAY STORE, €30.00". */
      refundLine: (day: string, label: string, amount: string) =>
        m.uiOperationsRefundLine({ day, label, amount }, options),
      wouldCost: (amount: string) => m.uiOperationsWouldCost({ amount }, options),
      /** Two lines or more, the open one among them. */
      linkRefunds: (count: number) => m.uiOperationsLinkRefunds({ count }, options),
      linkRefundsTitle: (count: number) => m.uiOperationsLinkRefundsTitle({ count }, options),
      linkRefundsDescription: (count: number, amount: string, label: string, cost: string) =>
        m.uiOperationsLinkRefundsDescription({ count, amount, label, cost }, options),
      /** Under a proposed expense: "Eating out · costs €56.00". */
      proposalCosts: (category: string, amount: string) =>
        m.uiOperationsProposalCosts({ category, amount }, options),
      linkAsRefund: m.uiOperationsLinkAsRefund({}, options),
      linkAsRefundTitle: m.uiOperationsLinkAsRefundTitle({}, options),
      linkAsRefundDescription: (label: string) =>
        m.uiOperationsLinkAsRefundDescription({ label }, options),
      link: m.uiOperationsLink({}, options),
      /** `LinkLine`: a line joins another line's expense. */
      linkToExpense: m.uiOperationsLinkToExpense({}, options),
      linkDescription: m.uiOperationsLinkDescription({}, options),
      linkSearch: m.uiOperationsLinkSearch({}, options),
      linkNone: m.uiOperationsLinkNone({}, options),
      expenseLine: m.uiOperationsExpenseLine({}, options),
      /** `LineFunds` and `LineFundedBy`: a works council refund and the expense it funds (#29). */
      fundsExpense: m.uiOperationsFundsExpense({}, options),
      fundsNone: m.uiOperationsFundsNone({}, options),
      fundsOwnMoney: m.uiOperationsFundsOwnMoney({}, options),
      fundsKept: m.uiOperationsFundsKept({}, options),
      fundExpense: m.uiOperationsFundExpense({}, options),
      fundDescription: m.uiOperationsFundDescription({}, options),
      fundNoCandidate: m.uiOperationsFundNoCandidate({}, options),
      fundChoice: m.uiOperationsFundChoice({}, options),
      fund: m.uiOperationsFund({}, options),
      unfund: m.uiOperationsUnfund({}, options),
      fundedBy: m.uiOperationsFundedBy({}, options),
      fundedInAll: m.uiOperationsFundedInAll({}, options),
      /** Under an expense's fundings: "It keeps its cost of €120.00." */
      fundedCost: (amount: string) => m.uiOperationsFundedCost({ amount }, options),
      /** `SplitLine`: a line split across categories. */
      split: m.uiOperationsSplit({}, options),
      splitTitle: m.uiOperationsSplitTitle({}, options),
      splitDescription: (amount: string) => m.uiOperationsSplitDescription({ amount }, options),
      shareCategory: (index: number) => m.uiOperationsShareCategory({ index }, options),
      shareAmount: (index: number) => m.uiOperationsShareAmount({ index }, options),
      shareRemove: (index: number) => m.uiOperationsShareRemove({ index }, options),
      splitAdd: m.uiOperationsSplitAdd({}, options),
      splitLeft: (amount: string) => m.uiOperationsSplitLeft({ amount }, options),
      splitOver: (amount: string) => m.uiOperationsSplitOver({ amount }, options),
      splitBalanced: m.uiOperationsSplitBalanced({}, options),
      splitSave: m.uiOperationsSplitSave({}, options),
      /** `LineTransferToAccount`: the line's other side is on an account kept by its balance. */
      withBalanceAccount: m.uiOperationsWithBalanceAccount({}, options),
      pairWithAccount: m.uiOperationsPairWithAccount({}, options),
      pairWithAccountDescription: m.uiOperationsPairWithAccountDescription({}, options),
      balanceAccount: m.uiOperationsBalanceAccount({}, options),
      /** `LineDetail`'s bank row (#418): who a line that names no one went to. */
      bank: m.uiOperationsBank({}, options),
      /** A trade's cash line (#455): what stands for its category, and its detail's words. */
      investment: m.uiOperationsInvestment({}, options),
      investmentMarkLabel: m.uiOperationsInvestmentLabel({}, options),
      investmentDescription: m.uiOperationsInvestmentDescription({}, options),
      broker: m.uiOperationsBroker({}, options),
      /** What stands for the category of a paired deposit or withdrawal (#482). */
      transfer: m.uiRulesKindTransfer({}, options),
      /** `LineMerchant`: who was paid, and the payment service it went through. */
      merchant: m.uiOperationsMerchant({}, options),
      merchantThrough: (intermediary: string) =>
        m.uiOperationsMerchantThrough({ intermediary }, options),
      merchantPaidThrough: (intermediary: string) =>
        m.uiOperationsMerchantPaidThrough({ intermediary }, options),
      merchantAsks: m.uiOperationsMerchantAsks({}, options),
      merchantChoose: m.uiOperationsMerchantChoose({}, options),
      merchantChange: m.uiOperationsMerchantChange({}, options),
      /** The Change button's name, which says what it changes. */
      merchantChangeLabel: m.uiOperationsMerchantChangeLabel({}, options),
      merchantTitle: m.uiOperationsMerchantTitle({}, options),
      merchantDescription: (intermediary: string) =>
        m.uiOperationsMerchantDescription({ intermediary }, options),
      merchantDescriptionPlain: m.uiOperationsMerchantDescriptionPlain({}, options),
      merchantPlaceholder: m.uiOperationsMerchantPlaceholder({}, options),
      merchantNew: m.uiOperationsMerchantNew({}, options),
      merchantAssign: m.uiOperationsMerchantAssign({}, options),
      /** The user's own words on a line (#457): its row, its button and its dialog. */
      note: m.uiOperationsNote({}, options),
      noteAdd: m.uiOperationsNoteAdd({}, options),
      noteEdit: m.uiOperationsNoteEdit({}, options),
      /** What "Edit" edits, for screen readers. */
      noteEditLabel: m.uiOperationsNoteEditLabel({}, options),
      noteDescription: (max: number) => m.uiOperationsNoteDescription({ max }, options),
      noteSave: m.uiOperationsNoteSave({}, options),
      /** An expense's subjects (#37): its chips, and the field that adds and removes them. */
      subjects: m.uiOperationsColumnSubjects({}, options),
      /** The chips a row has no room for: "+2". */
      moreSubjects: (count: number) => m.uiOperationsMoreSubjects({ count }, options),
      subjectsNone: m.uiOperationsSubjectsNone({}, options),
      subjectAdd: m.uiOperationsSubjectAdd({}, options),
      subjectAddLabel: m.uiOperationsSubjectAddLabel({}, options),
      subjectToAdd: m.uiOperationsSubjectToAdd({}, options),
      subjectPlaceholder: m.uiOperationsSubjectPlaceholder({}, options),
      shareSubjects: (index: number) => m.uiOperationsShareSubjects({ index }, options),
      shareSubjectAdd: (index: number) => m.uiOperationsShareSubjectAdd({ index }, options),
      shareSubjectPicker: (index: number) => m.uiOperationsShareSubjectPicker({ index }, options),
      splitSubjectsHint: m.uiOperationsSplitSubjectsHint({}, options),
    },
    /** `ReviewProposal`: what Gousset proposes for a line to review, accepted or corrected (#35). */
    review: {
      proposes: m.uiReviewProposes({}, options),
      accept: m.uiReviewAccept({}, options),
      /** The buttons' names, which say the action and the line: "Accept the proposal for CB GREENMARKET". */
      acceptLabel: (label: string) => m.uiReviewAcceptLabel({ label }, options),
      correct: m.uiReviewCorrect({}, options),
      correctLabel: (label: string) => m.uiReviewCorrectLabel({ label }, options),
      /** A held repeat's correction: it is kept, and needs no dialog. */
      keep: m.uiReviewKeep({}, options),
      keepLabel: (label: string) => m.uiReviewKeepLabel({ label }, options),
      correctTitle: m.uiReviewCorrectTitle({}, options),
      correctDescription: (label: string) => m.uiReviewCorrectDescription({ label }, options),
      category: m.uiReviewCategory({}, options),
      categorySearch: m.uiReviewCategorySearch({}, options),
      correctSubmit: m.uiReviewCorrectSubmit({}, options),
    },
    categories: {
      columns: {
        category: m.uiCategoriesColumnCategory({}, options),
        average: m.uiCategoriesColumnAverage({}, options),
        benchmark: m.uiCategoriesColumnBenchmark({}, options),
        lines: m.uiCategoriesColumnLines({}, options),
      },
      /** A row's ⋮ menu, unique on the page: "Actions on Groceries". */
      actionsOf: (name: string) => m.uiCategoriesActionsOf({ name }, options),
      /** In place of the average of a category with no line in six months. */
      noAverage: m.uiCategoriesNoAverage({}, options),
      /** The tag of a category that takes an operation's lines (#197). */
      marks: {
        loan: m.uiCategoriesMarkLoan({}, options),
        fee: m.uiCategoriesMarkFee({}, options),
        interest: m.uiCategoriesMarkInterest({}, options),
      },
    },
    /** `CategoryOperations`: where the bank's operations go (#197). */
    categoryOperations: {
      title: m.uiCategoryOperationsTitle({}, options),
      description: m.uiCategoryOperationsDescription({}, options),
      operations: {
        loan: m.uiCategoryOperationsLoan({}, options),
        fee: m.uiCategoryOperationsFee({}, options),
        interest: m.uiCategoryOperationsInterest({}, options),
      },
      none: m.uiCategoryOperationsNone({}, options),
    },
    /** `CategorySheet`: a category added or edited, its name, colour and icon together (#294). */
    categorySheet: {
      newTitle: m.uiCategorySheetNewTitle({}, options),
      editTitle: (name: string) => m.uiCategorySheetEditTitle({ name }, options),
      create: m.uiCategorySheetCreate({}, options),
      save: m.uiCategorySheetSave({}, options),
      name: m.uiCategorySheetName({}, options),
      /** The preview's name while none is typed. */
      newName: m.uiCategorySheetNewName({}, options),
      kind: m.uiCategorySheetKind({}, options),
      expense: m.uiCategorySheetExpense({}, options),
      income: m.uiCategorySheetIncome({}, options),
      parent: m.uiCategorySheetParent({}, options),
      topLevel: m.uiCategorySheetTopLevel({}, options),
      color: m.uiCategorySheetColor({}, options),
      colorNone: m.uiCategorySheetColorNone({}, options),
      colorParent: (parent: string) => m.uiCategorySheetColorParent({ parent }, options),
      /** Under the palette of a child: the rule of its colour, said once. */
      colorInherited: (parent: string) => m.uiCategorySheetColorInherited({ parent }, options),
      icon: m.uiCategorySheetIcon({}, options),
    },
    rules: {
      columns: {
        if: m.uiRulesColumnIf({}, options),
        then: m.uiRulesColumnThen({}, options),
        used: m.uiRulesColumnUsed({}, options),
      },
      /** How many lines a rule classified, the count already written: "128 times". */
      used: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiRulesUsedOne({ count: written }, options)
          : m.uiRulesUsedOther({ count: written }, options),
      off: m.uiRulesOff({}, options),
      archived: m.uiRulesArchived({}, options),
      moveUp: (place: number) => m.uiRulesMoveUp({ place }, options),
      moveDown: (place: number) => m.uiRulesMoveDown({ place }, options),
      /** Between two conditions of a sentence. */
      and: m.uiRulesAnd({}, options),
      /** A condition's field, as the editor offers it. */
      fields: {
        label: m.uiRulesFieldLabel({}, options),
        merchant: m.uiRulesFieldMerchant({}, options),
        account: m.uiRulesFieldAccount({}, options),
        amount: m.uiRulesFieldAmount({}, options),
        direction: m.uiRulesFieldDirection({}, options),
        day: m.uiRulesFieldDay({}, options),
        date: m.uiRulesFieldDate({}, options),
      },
      /** A condition's field, as a sentence says it ("label contains…"). */
      says: {
        label: m.uiRulesSaysLabel({}, options),
        merchant: m.uiRulesSaysMerchant({}, options),
        account: m.uiRulesSaysAccount({}, options),
        amount: m.uiRulesSaysAmount({}, options),
        day: m.uiRulesSaysDay({}, options),
        date: m.uiRulesSaysDate({}, options),
        out: m.uiRulesSaysOut({}, options),
        in: m.uiRulesSaysIn({}, options),
      },
      operators: {
        contains: m.uiRulesOpContains({}, options),
        startsWith: m.uiRulesOpStartsWith({}, options),
        endsWith: m.uiRulesOpEndsWith({}, options),
        eq: m.uiRulesOpEq({}, options),
        neq: m.uiRulesOpNeq({}, options),
        notContains: m.uiRulesOpNotContains({}, options),
        between: m.uiRulesOpBetween({}, options),
        gte: m.uiRulesOpGte({}, options),
        lte: m.uiRulesOpLte({}, options),
        gt: m.uiRulesOpGt({}, options),
        lt: m.uiRulesOpLt({}, options),
        /** A date's: "on", "on or after", "on or before". */
        on: m.uiRulesOpOn({}, options),
        from: m.uiRulesOpFrom({}, options),
        until: m.uiRulesOpUntil({}, options),
      },
      sentence: (field: string, operator: string, value: string) =>
        m.uiRulesSentence({ field, operator, value }, options),
      sentenceBetween: (field: string, from: string, to: string) =>
        m.uiRulesSentenceBetween({ field, from, to }, options),
      /** A piece of label, between quotes. */
      quoted: (text: string) => m.uiRulesQuoted({ text }, options),
      directionOut: m.uiRulesDirectionOut({}, options),
      directionIn: m.uiRulesDirectionIn({}, options),
      conditions: m.uiRulesConditions({}, options),
      addCondition: m.uiRulesAddCondition({}, options),
      addConditionLabel: m.uiRulesAddConditionLabel({}, options),
      removeCondition: (index: number) => m.uiRulesRemoveCondition({ index }, options),
      fieldOf: (index: number) => m.uiRulesFieldOf({ index }, options),
      operatorOf: (index: number) => m.uiRulesOperatorOf({ index }, options),
      valueOf: (index: number) => m.uiRulesValueOf({ index }, options),
      fromOf: (index: number) => m.uiRulesFromOf({ index }, options),
      toOf: (index: number) => m.uiRulesToOf({ index }, options),
      chooseAccount: m.uiRulesChooseAccount({}, options),
      chooseMerchant: m.uiRulesChooseMerchant({}, options),
      maxConditions: (max: number) => m.uiRulesMaxConditions({ max }, options),
      noCondition: m.uiRulesNoCondition({}, options),
      if: m.uiRulesIf({}, options),
      then: m.uiRulesThen({}, options),
      merchant: m.uiRulesMerchant({}, options),
      merchantPlaceholder: m.uiRulesMerchantPlaceholder({}, options),
      merchantNone: m.uiRulesMerchantNone({}, options),
      kind: m.uiRulesKind({}, options),
      kindExpense: m.uiRulesKindExpense({}, options),
      kindIncome: m.uiRulesKindIncome({}, options),
      kindNone: m.uiRulesKindNone({}, options),
      category: m.uiRulesCategory({}, options),
      categoryPlaceholder: m.uiRulesCategoryPlaceholder({}, options),
      categoryArchived: (category: string) => m.uiRulesCategoryArchived({ category }, options),
      /** The subject a rule attaches (#37), beside the category. */
      subject: m.uiRulesSubject({}, options),
      subjectPlaceholder: m.uiRulesSubjectPlaceholder({}, options),
      subjectNone: m.uiRulesSubjectNone({}, options),
      subjectArchived: (subject: string) => m.uiRulesSubjectArchived({ subject }, options),
      /** In the list's "then": "for Van". */
      forSubject: (subject: string) => m.uiRulesForSubject({ subject }, options),
      /** In place of a category, a transfer with an account kept by its balance (#214). */
      kindTransfer: m.uiRulesKindTransfer({}, options),
      transferAccount: m.uiRulesTransferAccount({}, options),
      transferAccountPlaceholder: m.uiRulesTransferAccountPlaceholder({}, options),
      transferDescription: m.uiRulesTransferDescription({}, options),
      transferKeptByLines: (account: string) => m.uiRulesTransferKeptByLines({ account }, options),
      transferClosed: (account: string) => m.uiRulesTransferClosed({ account }, options),
      transferDeleted: m.uiRulesTransferDeleted({}, options),
      /** In the list's "then": "Transfer to PEA", or a transfer whose account was deleted. */
      transferTo: (account: string) => m.uiRulesTransferTo({ account }, options),
      transferNoAccount: m.uiRulesTransferNoAccount({}, options),
      transferStoppedKeptByLines: m.uiRulesTransferStoppedKeptByLines({}, options),
      transferStoppedClosed: m.uiRulesTransferStoppedClosed({}, options),
      transferStoppedDeleted: m.uiRulesTransferStoppedDeleted({}, options),
      enabled: m.uiRulesEnabled({}, options),
      enabledDescription: m.uiRulesEnabledDescription({}, options),
      effect: m.uiRulesEffect({}, options),
      /** What a rule would apply to, the counts already written. */
      reach: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiRulesReachOne({ count: written }, options)
          : m.uiRulesReachOther({ count: written }, options),
      byHand: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiRulesByHandOne({ count: written }, options)
          : m.uiRulesByHandOther({ count: written }, options),
      reachIncomplete: m.uiRulesReachIncomplete({}, options),
      reclassify: m.uiRulesReclassify({}, options),
      apply: m.uiRulesApply({}, options),
      applying: m.uiRulesApplying({}, options),
      changed: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiRulesChangedOne({ count: written }, options)
          : m.uiRulesChangedOther({ count: written }, options),
      applyFailed: m.uiRulesApplyFailed({}, options),
      saveFirst: m.uiRulesSaveFirst({}, options),
      delete: m.uiRulesDelete({}, options),
      deleteTitle: m.uiRulesDeleteTitle({}, options),
      deleteDescription: m.uiRulesDeleteDescription({}, options),
      save: m.uiRulesSave({}, options),
      newTitle: m.uiRulesNewTitle({}, options),
      titleOf: (place: number) => m.uiRulesTitleOf({ place }, options),
      createdByCorrection: (day: string) => m.uiRulesCreatedByCorrection({ day }, options),
      createdByHand: (day: string) => m.uiRulesCreatedByHand({ day }, options),
      proposal: {
        title: m.uiRulesProposalTitle({}, options),
        description: (category: string) => m.uiRulesProposalDescription({ category }, options),
        /** A rule that sets the merchant a line paid through an intermediary went to. */
        descriptionMerchant: (merchant: string) =>
          m.uiRulesProposalDescriptionMerchant({ merchant }, options),
        label: m.uiRulesProposalLabel({}, options),
        apply: (count: number, written: string) =>
          pluralRules[locale].select(count) === "one"
            ? m.uiRulesProposalApplyOne({ count: written }, options)
            : m.uiRulesProposalApplyOther({ count: written }, options),
        create: m.uiRulesProposalCreate({}, options),
      },
    },
    investments: {
      /** The figures of an investment account, at cost until prices come (#251). */
      cash: m.uiInvestmentsCash({}, options),
      /** The positions' columns. */
      position: m.uiInvestmentsPosition({}, options),
      units: m.uiInvestmentsUnits({}, options),
      averageCost: m.uiInvestmentsAverageCost({}, options),
      /** A position that sold more than it held (docs/data-model.md, v0.6). */
      incomplete: m.uiInvestmentsIncomplete({}, options),
      noPosition: m.uiInvestmentsNoPosition({}, options),
      kinds: {
        deposit: m.uiInvestmentsKindDeposit({}, options),
        withdrawal: m.uiInvestmentsKindWithdrawal({}, options),
        purchase: m.uiInvestmentsKindPurchase({}, options),
        sale: m.uiInvestmentsKindSale({}, options),
        dividend: m.uiInvestmentsKindDividend({}, options),
        fee: m.uiInvestmentsKindFee({}, options),
      },
      /** A dividend's withholding tax, after its security. */
      tax: (amount: string) => m.uiInvestmentsTax({ amount }, options),
      /** A deposit or a withdrawal paired with the other account's line. */
      betweenAccounts: m.uiInvestmentsBetweenAccounts({}, options),
      /** A deposit the employer paid (#530). */
      byEmployer: m.uiInvestmentsByEmployer({}, options),
      noOperation: m.uiInvestmentsNoOperation({}, options),
      correct: m.uiInvestmentsCorrect({}, options),
      delete: m.uiInvestmentsDelete({}, options),
      fields: {
        kind: m.uiInvestmentsFieldKind({}, options),
        day: m.uiInvestmentsFieldDay({}, options),
        amount: m.uiInvestmentsFieldAmount({}, options),
        amountPaid: m.uiInvestmentsFieldAmountPaid({}, options),
        amountReceived: m.uiInvestmentsFieldAmountReceived({}, options),
        amountDividend: m.uiInvestmentsFieldAmountDividend({}, options),
        isin: m.uiInvestmentsFieldIsin({}, options),
        isinHelp: m.uiInvestmentsFieldIsinHelp({}, options),
        isinOptional: m.uiInvestmentsFieldIsinOptional({}, options),
        securityName: m.uiInvestmentsFieldSecurityName({}, options),
        securityNameHelp: m.uiInvestmentsFieldSecurityNameHelp({}, options),
        quantity: m.uiInvestmentsFieldQuantity({}, options),
        decimalHelp: m.uiInvestmentsFieldDecimalHelp({}, options),
        unitPrice: m.uiInvestmentsFieldUnitPrice({}, options),
        fees: m.uiInvestmentsFieldFees({}, options),
        /** Who paid a deposit (#530): the user, or the employer. */
        paidBy: m.uiInvestmentsFieldPaidBy({}, options),
        paidByUser: m.uiInvestmentsPaidByUser({}, options),
        paidByEmployer: m.uiInvestmentsPaidByEmployer({}, options),
        paidByHelp: m.uiInvestmentsPaidByHelp({}, options),
        tax: m.uiInvestmentsFieldTax({}, options),
      },
      /** Under a trade's amount typed otherwise: what its quantity, price and fees give. */
      computedPurchase: (amount: string) => m.uiInvestmentsComputedPurchase({ amount }, options),
      computedSale: (amount: string) => m.uiInvestmentsComputedSale({ amount }, options),
      /** A position's value at its latest price (#251), and the account's with its cash. */
      value: m.uiInvestmentsValue({}, options),
      price: m.uiInvestmentsPrice({}, options),
      enteredByHand: m.uiInvestmentsEnteredByHand({}, options),
      /** A price older than the days it stays fresh; always more than one day. */
      stale: (days: number) => m.uiInvestmentsStale({ days }, options),
      enterPrice: m.uiInvestmentsEnterPrice({}, options),
      /** The button that opens a priced position's menu: its price's actions. */
      priceActions: (name: string) => m.uiInvestmentsPriceActions({ name }, options),
      operationActions: (operation: string, day: string) =>
        m.uiInvestmentsOperationActions({ operation, day }, options),
      deletePrice: m.uiInvestmentsDeletePrice({}, options),
      savePrice: m.uiInvestmentsSavePrice({}, options),
      priceDay: m.uiInvestmentsPriceDay({}, options),
      priceDayHelp: m.uiInvestmentsPriceDayHelp({}, options),
      priceUnit: m.uiInvestmentsPriceUnit({}, options),
      priceUnitHelp: (currency: string) => m.uiInvestmentsPriceUnitHelp({ currency }, options),
      /** The net contributions, the gain and the annualised return (#252). */
      contributed: m.uiInvestmentsContributed({}, options),
      /** What the employer paid in (#530), apart from the user's own. */
      employerContributed: m.uiInvestmentsEmployerContributed({}, options),
      gain: m.uiInvestmentsGain({}, options),
      annualised: m.uiInvestmentsAnnualised({}, options),
      rate: (rate: string) => m.uiInvestmentsRate({ rate }, options),
      overall: (currency: string) => m.uiInvestmentsOverall({ currency }, options),
      /** The chart over all accounts of a currency (#399). */
      overallChart: (currency: string) => m.uiInvestmentsOverallChart({ currency }, options),
      /** The 1.0 screen (#511): what was put in, net, and the chart's legend with last figures. */
      putIn: m.uiInvestmentsPutIn({}, options),
      legendValue: (amount: string) => m.uiInvestmentsLegendValue({ amount }, options),
      legendPutIn: (amount: string) => m.uiInvestmentsLegendPutIn({ amount }, options),
      /** The headline's label: "Value · Northbank PEA", or what was put in without a value. */
      headlineValue: (name: string) => m.uiInvestmentsHeadlineValue({ name }, options),
      headlinePutIn: (name: string) => m.uiInvestmentsHeadlinePutIn({ name }, options),
      /** "€1,098.81 more" than "the €8,050.00 you put in". */
      gainMore: (amount: string) => m.uiInvestmentsGainMore({ amount }, options),
      gainLess: (amount: string) => m.uiInvestmentsGainLess({ amount }, options),
      thanPutIn: (amount: string) => m.uiInvestmentsThanPutIn({ amount }, options),
      sameAsPutIn: (amount: string) => m.uiInvestmentsSameAsPutIn({ amount }, options),
      /** The same, with what the employer paid in (#530). */
      thanPutInWithEmployer: (own: string, employer: string) =>
        m.uiInvestmentsThanPutInWithEmployer({ own, employer }, options),
      sameAsPutInWithEmployer: (own: string, employer: string) =>
        m.uiInvestmentsSameAsPutInWithEmployer({ own, employer }, options),
      valueUnknown: (why: string) => m.uiInvestmentsValueUnknown({ why }, options),
      enterPrices: m.uiInvestmentsEnterPrices({}, options),
      /** The line that explains the value: its return over its period, its gain, its prices. */
      returnLabel: m.uiInvestmentsReturn({}, options),
      returnMissing: (why: string) => m.uiInvestmentsReturnMissing({ why }, options),
      over: (period: string) => m.uiInvestmentsOver({ period }, options),
      onWhatYouHold: m.uiInvestmentsOnWhatYouHold({}, options),
      realised: m.uiInvestmentsRealised({}, options),
      pricesOf: m.uiInvestmentsPricesOf({}, options),
      pricesByHand: m.uiInvestmentsPricesByHand({}, options),
      pricesFetched: m.uiInvestmentsPricesFetched({}, options),
      notedOn: m.uiInvestmentsNotedOn({}, options),
      /** A position's share of the value, for screen readers beside its bar: "96% of the value". */
      share: (share: string) => m.uiInvestmentsShare({ share }, options),
      noPrice: m.uiInvestmentsNoPrice({}, options),
      priceByHand: (day: string) => m.uiInvestmentsPriceByHand({ day }, options),
      /** A trade's title: "Purchase · 2.7731 units"; `count` reads the quantity's plural. */
      kindUnits: (kind: string, count: number, quantity: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiInvestmentsKindUnitsOne({ kind, quantity }, options)
          : m.uiInvestmentsKindUnitsOther({ kind, quantity }, options),
      /** The month under way with no operation yet. */
      noneYet: m.uiInvestmentsNoneYet({}, options),
      earlierIn: (year: string) => m.uiInvestmentsEarlierIn({ year }, options),
      /** What a folded month or year holds: "5 operations, a dividend". */
      fold: (count: number, dividends: number) => {
        const written = new Intl.NumberFormat(locale).format(count);
        const one = pluralRules[locale].select(count) === "one";

        if (dividends === 0) {
          return one
            ? m.uiInvestmentsFoldOne({ count: written }, options)
            : m.uiInvestmentsFoldOther({ count: written }, options);
        }

        if (dividends === 1) {
          return one
            ? m.uiInvestmentsFoldDividendOne({ count: written }, options)
            : m.uiInvestmentsFoldDividendOther({ count: written }, options);
        }

        return m.uiInvestmentsFoldDividendsOther(
          { count: written, dividends: new Intl.NumberFormat(locale).format(dividends) },
          options,
        );
      },
      showMore: m.uiInvestmentsShowMore({}, options),
    },
    /** The installation's price settings (#251), the administrator's to change. */
    prices: {
      fetch: m.uiPricesFetch({}, options),
      fetchHelp: m.uiPricesFetchHelp({}, options),
      source: m.uiPricesSource({}, options),
      sourceHelp: m.uiPricesSourceHelp({}, options),
      lastWorked: m.uiPricesLastWorked({}, options),
      lastFailed: m.uiPricesLastFailed({}, options),
      never: m.uiPricesNever({}, options),
      failedNote: m.uiPricesFailedNote({}, options),
      offNote: (days: number) => m.uiPricesOffNote({ days }, options),
      readOnly: m.uiPricesReadOnly({}, options),
    },
    /** The planned payments (#282): their list, a payment's occurrences, its sheet, a line's block. */
    planned: {
      newTitle: m.uiPlannedNewTitle({}, options),
      create: m.uiPlannedCreate({}, options),
      save: m.uiPlannedSave({}, options),
      what: m.uiPlannedWhat({}, options),
      name: m.uiPlannedName({}, options),
      kind: m.uiPlannedKind({}, options),
      expense: m.uiPlannedExpense({}, options),
      income: m.uiPlannedIncome({}, options),
      account: m.uiPlannedAccount({}, options),
      amount: m.uiPlannedAmount({}, options),
      exactOrAbout: m.uiPlannedExactOrAbout({}, options),
      exact: m.uiPlannedExact({}, options),
      about: m.uiPlannedAbout({}, options),
      within: m.uiPlannedWithin({}, options),
      withinPercent: m.uiPlannedWithinPercent({}, options),
      withinAmount: m.uiPlannedWithinAmount({}, options),
      tolerancePercent: m.uiPlannedTolerancePercent({}, options),
      toleranceAmount: m.uiPlannedToleranceAmount({}, options),
      amountFrom: m.uiPlannedAmountFrom({}, options),
      amountFromDescription: m.uiPlannedAmountFromDescription({}, options),
      category: m.uiPlannedCategory({}, options),
      noCategory: m.uiPlannedNoCategory({}, options),
      merchant: m.uiPlannedMerchant({}, options),
      noMerchant: m.uiPlannedNoMerchant({}, options),
      labelPattern: m.uiPlannedLabelPattern({}, options),
      labelPatternDescription: m.uiPlannedLabelPatternDescription({}, options),
      when: m.uiPlannedWhen({}, options),
      every: m.uiPlannedEvery({}, options),
      unit: m.uiPlannedUnit({}, options),
      weeks: m.uiPlannedWeeks({}, options),
      months: m.uiPlannedMonths({}, options),
      years: m.uiPlannedYears({}, options),
      on: m.uiPlannedOn({}, options),
      onStartDay: m.uiPlannedOnStartDay({}, options),
      onLastDay: m.uiPlannedOnLastDay({}, options),
      onLastBusinessDay: m.uiPlannedOnLastBusinessDay({}, options),
      startsOn: m.uiPlannedStartsOn({}, options),
      ends: m.uiPlannedEnds({}, options),
      endsNever: m.uiPlannedEndsNever({}, options),
      endsOnDay: m.uiPlannedEndsOnDay({}, options),
      endsAfter: m.uiPlannedEndsAfter({}, options),
      endsOn: m.uiPlannedEndsOn({}, options),
      count: m.uiPlannedCount({}, options),
      alreadyBusinessDay: m.uiPlannedAlreadyBusinessDay({}, options),
      shift: m.uiPlannedShift({}, options),
      shiftNone: m.uiPlannedShiftNone({}, options),
      shiftBefore: m.uiPlannedShiftBefore({}, options),
      shiftAfter: m.uiPlannedShiftAfter({}, options),
      next: m.uiPlannedNext({}, options),
      nextDescription: m.uiPlannedNextDescription({}, options),
      previewNone: m.uiPlannedPreviewNone({}, options),
      columnName: m.uiPlannedColumnName({}, options),
      columnNext: m.uiPlannedColumnNext({}, options),
      columnAmount: m.uiPlannedColumnAmount({}, options),
      columnLatest: m.uiPlannedColumnLatest({}, options),
      nextOn: m.uiPlannedNextOn({}, options),
      linePlanned: m.uiPlannedLinePlanned({}, options),
      /** A line's block of the purchase paid in instalments it pays one of (#576). */
      linePurchase: m.uiPlannedLinePurchase({}, options),
      pays: m.uiPlannedPays({}, options),
      unlink: m.uiPlannedUnlink({}, options),
      columnOccurrence: m.uiPlannedColumnOccurrence({}, options),
      columnState: m.uiPlannedColumnState({}, options),
      columnLine: m.uiPlannedColumnLine({}, options),
      plannedOn: (day: string) => m.uiPlannedPlannedOn({ day }, options),
      /** The mark of a row that paid an occurrence (#454), and what it adds on another amount. */
      mark: (name: string, day: string) => m.uiPlannedMark({ name, day }, options),
      markChanged: (mark: string, gap: string, expected: string) =>
        m.uiPlannedMarkChanged({ mark, gap, expected }, options),
      showEarlier: (count: number) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiPlannedShowEarlierOne({ count: String(count) }, options)
          : m.uiPlannedShowEarlierOther({ count: String(count) }, options),
    },
    /** The subjects (#37): their tree, a subject's figures and proposals, and their sheet. */
    subjects: {
      /** Beside an archived subject: its own word, which agrees with "subject" in French. */
      archived: m.uiSubjectsArchived({}, options),
      perMonth: m.uiSubjectsPerMonth({}, options),
      value: m.uiSubjectsValue({}, options),
      loanNone: m.uiSubjectsLoanNone({}, options),
      /** What is owed on a subject's loans, and what its owner owns in it (#295). */
      owed: m.uiSubjectsOwed({}, options),
      owned: m.uiSubjectsOwned({}, options),
      /** Under what is owed: its one loan, by name. */
      owedOn: (name: string) => m.uiSubjectsOwedOn({ name }, options),
      /** Under what is owed: how many loans, two or more, the count already written. */
      owedOnLoans: (count: string) => m.uiSubjectsOwedOnLoans({ count }, options),
      ownedNote: m.uiSubjectsOwnedNote({}, options),
      /** Under a figure: its amounts in other currencies, already written and joined. */
      andAmounts: (amounts: string) => m.uiSubjectsAndAmounts({ amounts }, options),
      noExpense: m.uiSubjectsNoExpense({}, options),
      /** Amounts in other currencies, already written and joined. */
      elsewhere: (amounts: string) => m.uiSubjectsElsewhere({ amounts }, options),
      toConfirm: m.uiSubjectsToConfirm({}, options),
      proposalsHelp: m.uiSubjectsProposalsHelp({}, options),
      selectAll: m.uiSubjectsSelectAll({}, options),
      /** A proposal's names, which say the expense: "Select Fuelstop, 12 Jul.". */
      selectOne: (expense: string) => m.uiSubjectsSelectOne({ expense }, options),
      attachSelected: m.uiSubjectsAttachSelected({}, options),
      attachAll: m.uiSubjectsAttachAll({}, options),
      declineSelected: m.uiSubjectsDeclineSelected({}, options),
      attachOne: (expense: string) => m.uiSubjectsAttachOne({ expense }, options),
      declineOne: (expense: string) => m.uiSubjectsDeclineOne({ expense }, options),
      proposalsNone: m.uiSubjectsProposalsNone({}, options),
      merchantsNone: m.uiSubjectsMerchantsNone({}, options),
      /** After the merchants: how many other rules attach the subject, the count already written. */
      otherRules: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiSubjectsOtherRulesOne({ count: written }, options)
          : m.uiSubjectsOtherRulesOther({ count: written }, options),
      newTitle: m.uiSubjectsNewTitle({}, options),
      editTitle: (name: string) => m.uiSubjectsEditTitle({ name }, options),
      name: m.uiSubjectsName({}, options),
      inside: m.uiSubjectsInside({}, options),
      none: m.uiSubjectsNone({}, options),
      hasValue: m.uiSubjectsHasValue({}, options),
      hasValueDescription: m.uiSubjectsHasValueDescription({}, options),
      valueField: m.uiSubjectsValueField({}, options),
      currency: m.uiSubjectsCurrency({}, options),
      loansField: m.uiSubjectsLoansField({}, options),
      loansNone: m.uiSubjectsLoansNone({}, options),
      hasDates: m.uiSubjectsHasDates({}, options),
      hasDatesDescription: m.uiSubjectsHasDatesDescription({}, options),
      startsOn: m.uiSubjectsStartsOn({}, options),
      endsOn: m.uiSubjectsEndsOn({}, options),
      endsOnDescription: m.uiSubjectsEndsOnDescription({}, options),
      accounts: m.uiSubjectsAccounts({}, options),
      accountsNone: m.uiSubjectsAccountsNone({}, options),
      attachAutomatically: m.uiSubjectsAttachAutomatically({}, options),
      atMerchants: m.uiSubjectsAtMerchants({}, options),
      noMerchant: m.uiSubjectsNoMerchant({}, options),
      addMerchant: m.uiSubjectsAddMerchant({}, options),
      merchantToAdd: m.uiSubjectsMerchantToAdd({}, options),
      merchantPlaceholder: m.uiSubjectsMerchantPlaceholder({}, options),
      past: m.uiSubjectsPast({}, options),
      pastEmpty: m.uiSubjectsPastEmpty({}, options),
      pastArchived: m.uiSubjectsPastArchived({}, options),
      pastNone: m.uiSubjectsPastNone({}, options),
      /** What the merchants' past expenses come to: the count and the amount already written. */
      pastMatch: (count: number, written: string, amount: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiSubjectsPastMatchOne({ count: written, amount }, options)
          : m.uiSubjectsPastMatchOther({ count: written, amount }, options),
      attachThem: m.uiSubjectsAttachThem({}, options),
      archivedSwitch: m.uiSubjectsArchivedSwitch({}, options),
      archivedDescription: m.uiSubjectsArchivedDescription({}, options),
      create: m.uiSubjectsCreate({}, options),
      save: m.uiSubjectsSave({}, options),
      /** A subject paid back by someone else (#217): its option, its figures and its lines. */
      paidBack: m.uiSubjectsPaidBack({}, options),
      paidBackDescription: m.uiSubjectsPaidBackDescription({}, options),
      paybackFrom: m.uiSubjectsPaybackFrom({}, options),
      paybackAskedOn: m.uiSubjectsPaybackAskedOn({}, options),
      paybackAskedOnDescription: m.uiSubjectsPaybackAskedOnDescription({}, options),
      paybackSettled: m.uiSubjectsPaybackSettled({}, options),
      paybackSettledDescription: m.uiSubjectsPaybackSettledDescription({}, options),
      paybackSettledOn: m.uiSubjectsPaybackSettledOn({}, options),
      paybackBy: (from: string) => m.uiSubjectsPaybackBy({ from }, options),
      paybackSpent: m.uiSubjectsPaybackSpent({}, options),
      paybackPaidBack: m.uiSubjectsPaybackPaidBack({}, options),
      paybackDifference: m.uiSubjectsPaybackDifference({}, options),
      paybackStates: {
        paid_back: m.uiSubjectsPaybackStatePaidBack({}, options),
        partly: m.uiSubjectsPaybackStatePartly({}, options),
        asked: m.uiSubjectsPaybackStateAsked({}, options),
        to_ask: m.uiSubjectsPaybackStateToAsk({}, options),
      },
      /** "Asked on 4 May", the day already worded. */
      paybackAskedDay: (day: string) => m.uiSubjectsPaybackStateAskedOn({ day }, options),
      paybackLines: m.uiSubjectsPaybackLines({}, options),
      paybackLinesNone: m.uiSubjectsPaybackLinesNone({}, options),
      /** A payback line's names, which say the line: "Detach VIR NORTHWIND, 20 Oct.". */
      paybackDetach: (line: string) => m.uiSubjectsPaybackDetach({ line }, options),
      paybackFind: m.uiSubjectsPaybackFind({}, options),
      paybackCandidatesTitle: m.uiSubjectsPaybackCandidatesTitle({}, options),
      paybackCandidatesHelp: (from: string) => m.uiSubjectsPaybackCandidatesHelp({ from }, options),
      paybackCandidatesNone: m.uiSubjectsPaybackCandidatesNone({}, options),
      paybackAttach: m.uiSubjectsPaybackAttach({}, options),
      paybackAttachOne: (line: string) => m.uiSubjectsPaybackAttachOne({ line }, options),
      paybackWaiting: m.uiSubjectsPaybackWaiting({}, options),
      /** What came back through the subjects within it (#357), its title and its sum, written. */
      paybackThrough: m.uiSubjectsPaybackThrough({}, options),
      paybackThroughSum: (amount: string) => m.uiSubjectsPaybackThroughSum({ amount }, options),
      /** How many lines of its own pay a subject within it back, the count already written. */
      paybackThroughLines: (count: number, written: string) =>
        pluralRules[locale].select(count) === "one"
          ? m.uiSubjectsPaybackThroughLinesOne({ count: written }, options)
          : m.uiSubjectsPaybackThroughLinesOther({ count: written }, options),
      paybackOwnLinesNone: m.uiSubjectsPaybackOwnLinesNone({}, options),
      /** In a line's detail: the subject it pays back. */
      paysBack: m.uiOperationsPaysBack({}, options),
      paybackNote: m.uiOperationsPaybackNote({}, options),
    },
    /** A line's receipts (#217), and a subject's. */
    receipts: {
      title: m.uiReceiptsTitle({}, options),
      none: m.uiReceiptsNone({}, options),
      attach: m.uiReceiptsAttach({}, options),
      choose: m.uiReceiptsChoose({}, options),
      delete: (name: string) => m.uiReceiptsDelete({ name }, options),
      deleteTitle: m.uiReceiptsDeleteTitle({}, options),
      deleteDescription: (name: string) => m.uiReceiptsDeleteDescription({ name }, options),
      deleteConfirm: m.uiReceiptsDeleteConfirm({}, options),
      downloadAll: m.uiReceiptsDownloadAll({}, options),
    },
  };
}

export type UiMessages = ReturnType<typeof uiMessages>;

export const UI_LOCALES = ["en", "fr"] as const;

export type UiLocale = (typeof UI_LOCALES)[number];

/** The supported language of a tag ("fr", "fr-FR"); English for any other. */
export function uiLocaleOf(languageTag: string | undefined): UiLocale {
  return (languageTag ?? "").toLowerCase().startsWith("fr") ? "fr" : "en";
}

/** The ui's texts for a language tag ("fr", "fr-FR"); English for any other. */
export function uiMessagesFor(languageTag: string | undefined): UiMessages {
  return uiMessages(uiLocaleOf(languageTag));
}

/**
 * The ui's texts in the page's language: `<html lang>`, which the app sets; on the server, the
 * request's language (Paraglide's). Read where no React tree is at hand, like `notify`.
 */
export function pageMessages(): UiMessages {
  return uiMessagesFor(
    typeof document === "undefined" ? getLocale() : document.documentElement.lang,
  );
}
