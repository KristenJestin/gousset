# Gousset: statements fetched at home (study, #216)

A study: how Gousset could fetch each institution's new lines by itself, instead of the user
downloading a file from each one every month. It compares the ways open to a self-hosted app,
says what each asks of the user, what leaves the server, what it costs, how reliable it is, where
the bank credentials live and what it would take to build, then recommends one and sketches its
design. **Nothing here is built**: each step it proposes is a ticket of its own once the
maintainer has decided ([Questions for the maintainer](#7-questions-for-the-maintainer)). Until
then [`vision.md`](vision.md) stands: data enters through files, and no bank credential is kept.
Written on 2026-12-01; every source was read that day ([Sources](#9-sources)). Every example is
invented, and nothing here is legal advice.

## 1. The chore, and what Gousset already has

Keeping Gousset up to date takes one chore per institution: an OFX download at one bank, a CSV at
another, and for a meal-voucher issuer with no export at all, copying a JSON answer out of the
browser's developer tools. The monthly ritual of [`vision.md`](vision.md#who-uses-it) starts with
"download a statement from each bank", and that is the step people skip.

What a fetch would reuse, unchanged:

- **The import job** (`architecture.md`, "Background jobs"): a pg-boss job that reads lines,
  deduplicates them, detects transfers, matches top-ups and applies the rules, with its progress
  followed live. A fetch that hands it lines is an import like a file dropped.
- **Deduplication** (`data-model.md`, "Imports and deduplication"): a `bank:` key when the source
  gives an id unique within the account, a `content:` key otherwise. Fetching the last few weeks
  again each time, as Kresus does (it reads up to a month back,
  [Kresus FAQ](https://kresus.org/faq.html)), is then harmless.
- **The period an import covers**, undo, the file kept in `import_file` so that it can be read
  again once a reader is fixed.
- **The MCP door's upload** (`imports` `create_upload`, #129): an agent on the user's own machine
  can already send a file it downloaded.

What a fetch would change: [`vision.md`](vision.md#nothing-leaves-the-server) says "Data enters
through files, never through bank credentials", and lists "optional bank sync, as a connector" as
later. Any way below but the last two either keeps a credential on the server or sends data
through a third party: that is a decision of the maintainer's, not of this study.

## 2. The ways

### 2.1 Woob at home: the server signs in to the institution's website

[Woob](https://woob.tech) ("Web Outside Of Browsers", LGPL-3.0-or-later, Python) signs in to a
website as the user would, and reads it through modules, one per site, behind common
capabilities: `CapBank` gives accounts and their transactions in one data model
([CapBank](https://woob.dev/api/capabilities/bank/)). Kresus, a self-hosted finance app, is built
on it ([kresus.org](https://kresus.org/)).

- **What it asks of the user**: the website's identifier and password for each institution, and
  the second factor whenever the site asks for it (a code by SMS, a validation in the bank's app,
  [woob's exceptions](https://woob.dev/api/exceptions/)).
- **What leaves home**: nothing but the sign-in to the institution itself, and the download of
  woob's modules if they are updated from woob's repository
  ([modules](https://woob.tech/modules): "Modules are stored in repositories and can be updated
  without upgrading woob").
- **Cost**: free software; the cost is a Python runtime beside Gousset's Node one (its size was not
  measured).
- **Coverage**: the official list holds many French retail banks, online banks, employee savings
  plans and brokers ([modules](https://woob.tech/modules)). Whether it covers the meal-voucher and
  works-council platforms the ticket names was **not verified**: the list read stops at the letter
  G, and the source path tried for one large meal-voucher issuer does not exist.
- **Reliability**: it breaks when a site changes, and is fixed by volunteers. The project is
  active: a merge request fixing a bank module was discussed on 2026-11-28 and closed on
  2026-11-30, and another opened on 2026-11-30 ([activity](https://gitlab.com/woob/woob.atom)); its last release on PyPI is 3.7, of
  29 October 2024 ([PyPI](https://pypi.org/pypi/woob/json)), modules being updated apart from
  releases. A site may also block it: woob has an error for it, `ScrapingBlocked`
  ([exceptions](https://woob.dev/api/exceptions/)). How often a given module breaks was not
  measured.
- **Security**: the heart of it. The credential is the user's **full** online-banking credential:
  whoever holds it can do what the user can on the website, transfers included (woob itself has a
  `CapBankTransfer` capability, [CapBank](https://woob.dev/api/capabilities/bank/)). Kresus keeps
  it in clear: "Aucune donnée n'est chiffrée dans ce mode de fonctionnement, pas même votre mot de
  passe bancaire" ([Kresus FAQ](https://kresus.org/faq.html)). Section 3 says how Gousset would do
  better. Module code downloaded at run time would run with that credential in memory.
- **Effort for Gousset**: the largest of the ways: a fetcher container in Python, a protocol
  between it and the job, credentials and their encryption, the second factor in the interface,
  failures, a connection's screens and its MCP actions ([Design](#6-a-design-to-confirm)).

### 2.2 A PSD2 aggregator: a licensed third party reads the bank's API

Under PSD2 a bank must open an interface to licensed account information service providers
(AISPs), which read accounts once the user has consented, through the bank's own strong customer
authentication ([PSD2](https://en.wikipedia.org/wiki/Payment_Services_Directive)). An aggregator
is such a provider, and sells that access to applications through one API.

- **What it asks of the user**: an account at the aggregator, an application registered there,
  and a consent given on the bank's own pages, renewed when it expires.
- **What leaves home**: no bank credential (the user signs in on the bank's pages, never in
  Gousset); **every transaction passes through the aggregator**. Enable Banking says it does not
  store or process it for any other purpose ([FAQ](https://enablebanking.com/docs/faq/)); that is
  its word, not something Gousset can check.
- **Cost and access for one person**:
  - **GoCardless Bank Account Data** (formerly Nordigen), long the free choice of self-hosted apps:
    closed to new accounts since July 2025
    ([Actual's documentation](https://actualbudget.org/docs/advanced/bank-sync/gocardless/)).
  - **Enable Banking**: free under its terms of service, "solely for evaluation purposes or for
    the personal use of private individuals", in a restricted mode that reads only the accounts
    the application's owner linked themselves; "accessing account information that does not belong
    to the Control Panel user who associated the Linked Accounts" is excluded ([terms](https://enablebanking.com/terms/),
    [linked accounts](https://enablebanking.com/docs/api/linked-accounts/)). On an installation
    with several users, **each user must register their own application**. Actual Budget supports
    it ([Actual](https://actualbudget.org/docs/advanced/bank-sync/enable-banking)).
  - The others (Tink, Powens, Salt Edge, Yapily…) sell to businesses under contract; their prices
    and whether an individual can sign up were **not verified**.
- **Coverage**: banks only. Enable Banking claims 2,700+ banks in 30 European countries
  ([enablebanking.com](https://enablebanking.com/)). Meal-voucher and works-council platforms are
  mostly e-money or card programmes outside that list; this was **not verified** issuer by issuer.
- **Reliability**: steadier than a scraper (official APIs), but:
  - the consent lasts **90 days at most at Enable Banking, less at some banks**, then the user
    must consent again ([Actual](https://actualbudget.org/docs/advanced/bank-sync/enable-banking)),
    although the EBA's final report of April 2022 moved the renewal of authentication for account
    access from 90 to 180 days ([EBA](https://www.eba.europa.eu/publications-and-media/press-releases/eba-publishes-final-report-amendment-its-technical-standards));
    how far each bank applies it was not checked;
  - many banks allow **4 fetches a day** in the background, and full history often only in the
    hour after the consent, 90 days after that
    ([FAQ](https://enablebanking.com/docs/faq/));
  - the free tier can close, as GoCardless's did.
- **Security**: no bank credential anywhere in Gousset; the consent reads, it cannot pay. What
  Gousset keeps is the application's RSA private key, which reads every session of that
  application ([FAQ](https://enablebanking.com/docs/faq/), "Does the authorisation token identify
  an end user?"). Actual keeps its equivalent on the server, outside its end-to-end encryption
  ([Actual](https://actualbudget.org/docs/advanced/bank-sync/)).
- **Effort for Gousset**: medium: one HTTP client, the consent's redirect (the server must answer
  on `https://`, [Actual](https://actualbudget.org/docs/advanced/bank-sync/enable-banking)), its
  renewal, the key kept like a credential (section 3), pagination with a continuation key.
  Enable Banking's `entry_reference` is immutable for an account and fits a `bank:` key
  ([FAQ](https://enablebanking.com/docs/faq/)).

### 2.3 Gousset as its own AISP

Reading the bank's PSD2 interface directly would take an AISP's licence in an EU country, which
Enable Banking holds and declares in the EBA's register
([terms](https://enablebanking.com/terms/)), and the qualified certificates that go with it. No
one installing Gousset at home has either. **Ruled out.**

### 2.4 Exports scheduled at the institution

Some institutions send a monthly statement by e-mail or into a document space. When it is a PDF,
Gousset reads none of it; scheduled machine-readable exports (OFX, CAMT.053) were **not found**
for consumer accounts in what was read, and were not searched bank by bank. Gousset cannot count
on it; where an institution offers one, a mailbox or folder that Gousset reads (2.5) would take it.

### 2.5 The download automated on the user's side

The user, or an agent of theirs, downloads the export where they already sign in (their own
browser, their password manager, their phone for the second factor) and hands the file to
Gousset, with no credential ever reaching the server:

- an AI agent on the user's machine, through the MCP door's upload that exists today (#129);
- a script of the user's (browser automation) that sends the file the same way, or a public API
  if one comes (`architecture.md`, "Calls between the interface and the server");
- a folder Gousset watches, that the user's machine fills.

- **What leaves home**: nothing. **Cost**: none. **Security**: credentials stay where they are
  today. **Reliability**: the user's script breaks when the site changes, as woob does, and it is
  theirs to fix. **Effort for Gousset**: small; most of it exists.
- It does not remove the chore for someone who will not write or run a script, and it still needs
  a reader for each format: the meal-voucher JSON the ticket names has none today.

### 2.6 What other self-hosted apps do

| App | Way | Where the bank credential or token lives |
| --- | --- | --- |
| Kresus | woob, fetched each night | in clear in its database, by its own FAQ ([FAQ](https://kresus.org/faq.html)) |
| Actual Budget | aggregators only (Enable Banking, GoCardless, SimpleFIN, Akahu, Pluggy) | aggregator secrets on the server, outside end-to-end encryption ([Actual](https://actualbudget.org/docs/advanced/bank-sync/)) |

Both make fetching **opt-in**; Actual's automatic sync is off by default and runs only while the
app is open ([Actual](https://actualbudget.org/docs/advanced/bank-sync/)).

### Side by side

| | Woob at home | Aggregator (Enable Banking) | User-side download |
| --- | --- | --- | --- |
| Asks the user | site password, second factor when asked | an application of their own, a consent every ≤ 90 days | a script or an agent of theirs |
| Leaves home | nothing (module updates aside) | every transaction, through the aggregator | nothing |
| Cost | free | free for personal use, today | free |
| Banks | many French banks | 2,700+ European banks | any with an export |
| Benefit platforms | some, unverified | mostly not, unverified | any with an export |
| Reliability | breaks when a site changes | official APIs; consent renewals, 4 fetches a day | the user's script breaks |
| Credential | full banking credential on the server | an API key on the server; no bank credential | stays with the user |
| Effort for Gousset | large | medium | small |

## 3. Security: where credentials live

Whichever way is chosen, a secret lands on the server (a website password, or an aggregator's
private key) unless the user types it at each fetch. What follows applies to both.

### Where they are kept

Three choices, from the safest:

1. **Not kept.** The user types the password when they fetch, once a month at the review, answers
   the second factor at the same moment, and nothing remains once the fetch ends. No background
   fetch; nothing for anyone to steal at rest. It fits the monthly ritual of
   [`vision.md`](vision.md#what-gousset-is-for).
2. **Kept, encrypted with a key of the installation**, for fetching in the background:
   - AES-256-GCM, a random nonce per secret, the user's id and the connection's id as associated
     data, so that a ciphertext copied to another row does not decrypt;
   - the key in a file or a variable outside the database (say `GOUSSET_CREDENTIALS_KEY`), so that
     a dump of the database or its backups alone reveals nothing;
   - a key id stored beside each ciphertext, so that the key can be rotated.
3. **Kept, encrypted with a key derived from the user's own password**: no one but the user can
   decrypt it, but nothing can run in the background without them, and a temporary password given
   by the administrator (#70) loses it. It adds complexity for little more than choice 1.

**Who can read a kept secret.** Row-level security keeps it from the other users and from the
administrator inside the app (`data-model.md`, "Ownership and isolation"). Whoever runs the
server, holding both the database and the key, can decrypt it; Actual says the same of its tokens
([Actual](https://actualbudget.org/docs/advanced/bank-sync/)). On an installation shared by
several people, that is the person they trust with their bank access: the interface must say so
before a user chooses choice 2.

The secret never goes into a log, a trace, an error, an export (#22), the MCP door or the
fetcher's disk (`architecture.md`, "Telemetry": only identifiers and counts).

### The fetcher, apart

Woob runs Python modules that hold the password in memory. They run in **a container of their
own** (`fetcher`), started by the job for one fetch:

- it has no database access and no Gousset secret; it receives one connection's credentials on its
  standard input, answers lines and questions as JSON, and keeps nothing;
- woob and its modules are **fixed in the image** of the release, not updated at run time: a
  module fixed upstream reaches the user with the next Gousset release (or a beta), not sooner.
  An opt-in to update modules at run time would trade that delay for running code no one in the
  project reviewed;
- only `CapBank` is loaded; the job never calls a transfer.

### Strong customer authentication

- **Woob**: when a site asks for a second factor, the module raises a question (`OTPQuestion`,
  `SentOTPQuestion`, `DecoupledValidation`, `AppValidation`,
  [exceptions](https://woob.dev/api/exceptions/)). In the browser, the fetch waits for the answer
  (a code field, or "validate in your bank's app"). **In the background, a question stops the
  fetch**: the connection waits for the user, who is told at the next visit; it never asks again by
  itself, so that the user does not get a code by SMS at night. How often each bank's website asks
  was not measured.
- **Aggregator**: the consent's end is known in advance; the connection says when it expires and
  asks for a new consent before it does.

### When a sign-in fails

| What woob says | What the fetch does |
| --- | --- |
| `BrowserIncorrectPassword`, `BrowserUserBanned` | stops the connection at once, without retry, and asks the user for the password: retrying a wrong password could lock the user's online banking (the number of tries each bank allows was not checked) |
| `BrowserUnavailable` | retries later, a few times, as pg-boss does |
| `ScrapingBlocked` | stops and tells the user; no retry |
| a question (second factor) | waits for the user, as above |
| anything else | fails the fetch with its code; the next one tries again |

Only the error's code is kept (`import.error_code`, telemetry), never the site's message, which
may hold a name or an account number.

### Turning it off

- **The installation**: fetching is off unless whoever runs it turns it on (a variable, say
  `GOUSSET_FETCH=on`); off, no connection runs and the `fetcher` container need not exist.
- **A user**: pauses a connection, or deletes it, which deletes its secret at once. Deleting the
  user deletes their connections (`on delete cascade`).
- **What was fetched stays**: lines are imports; undoing one works as today.

## 4. Recommendation

**In three steps, each worth having alone:**

1. **First, the user-side download, with no credential on the server** (2.5): a reader for each
   export that has none yet (the meal-voucher JSON the ticket names), and the folder or upload
   that takes a file without a visit to the import screen. Small, and it keeps
   [`vision.md`](vision.md#nothing-leaves-the-server) as it is.
2. **Then woob at home, as an optional connector, off by default**, with **the password typed at
   each fetch** (choice 1 of section 3): one sign-in per institution at the monthly review instead
   of one download, the second factor answered on the spot, nothing kept. It covers the French
   banks woob knows, with nothing sent to anyone. Keeping the password for background fetches
   (choice 2) comes after, once the first part has run for a while.
3. **An aggregator (Enable Banking) only if woob falls short** for banks the users have, as a
   second connector on the same design, each user bringing their own application.

**Why woob before an aggregator**: it keeps "nothing leaves the server"; it reads some sites no
PSD2 API reaches; it costs nothing and depends on no company's free tier, which GoCardless showed
can close. **Why typed rather than kept**: Gousset is opened about once a month, so background
fetching saves little, while a kept full banking credential is the worst thing the server could
lose.

### Risks

- **Woob breaks** when a site changes, and the fix reaches users with a Gousset release. A fetch
  that fails says so, and the file import stays as the way back.
- **The benefit platforms** the ticket starts from may not be covered: to check module by module
  before step 2 is planned.
- **A full banking credential** passes through the server's memory, even when not kept; a
  compromised server during a fetch sees it.
- **A Python image** to maintain beside Node: its size, its vulnerabilities, Renovate for it.
- **Automated sign-ins** may be against an institution's terms or trip its fraud checks; this was
  not studied, and is not legal advice.
- **The vision changes**: "never through bank credentials" becomes "never kept, unless you choose".
- **The aggregator's terms** can change or close the free tier; its consents expire every 90 days
  or less.

## 5. Where it fits

After v0.7 (planned payments) and before v1.0: a milestone of its own, say **v0.8 - Fetched at
home**, with step 1 possibly earlier, in `Feedback`, since it needs no new principle. The order is
the maintainer's ([Questions](#7-questions-for-the-maintainer)).

## 6. A design to confirm

A sketch for steps 2 and 3, to be confirmed before any ticket. It follows the existing rules:
each user's rows apart, forward-only additive migrations, the logic in packages, the MCP door
reaching the feature.

### Architecture

- **`packages/fetch`**: the connection's logic (start a fetch, its states, failures), with no
  Python; it calls the fetcher through an Effect service, so that tests run against a fake fetcher
  layer, never a mocked module.
- **`fetcher`**: a container built from the same release, Python and woob fixed, reached by the
  app on the compose network only, one request per fetch, nothing kept. Missing or turned off,
  fetching is off.
- **A pg-boss job `fetch-connection`**: opens `UserData`, decrypts the secret if one is kept, asks
  the fetcher, writes what it answers as an import's file, then hands it to the import job as a
  file dropped. A question for the user puts the connection in `waiting` and ends the job.
- **The browser**: a connection's sheet on the accounts page (institution, which remote account
  goes to which Gousset account, last fetch, its state), and the fetch at the review with the
  password and second-factor fields.
- **MCP**: an agent can list connections, read their state and start a fetch of a connection whose
  secret is kept; **typing a password or answering a second factor stays in the browser**: an
  agent never sees a banking credential. That is a third exception to "a feature ships with its
  tool" in `AGENTS.md`, for the maintainer to accept.

### Data model

- **`bank_connection`**: `id`, `user_id`, `provider` (`woob`, `enable_banking`, an enum), `module`
  (woob's module or the aggregator's bank, `text`), `label`, `status` (`active`, `waiting`,
  `failed`, `paused`), `secret_ciphertext` and `secret_nonce` (`bytea`, null when not kept),
  `secret_key_id`, `consent_expires_on` (aggregator), `last_fetched_at`, `last_error_code`,
  `created_at`, `updated_at`. Row-level security as every user's table.
- **`bank_connection_account`**: which remote account (its id, or a hash of it) feeds which
  Gousset account; `(user_id, account_id) → account on delete cascade`.
- **`import`**: two values added to `import_format` (`woob`, `enable_banking`) and a nullable
  `connection_id` (`on delete set null (connection_id)`); the answer is kept in `import_file` as
  the JSON received, so that undo, reading again and export work as for a file.
- **Deduplication**: Enable Banking's `entry_reference` as a `bank:` key; woob's transaction ids
  were not checked for stability, so its lines take the `content:` key unless a module proves
  otherwise. Only booked lines are imported, never pending ones.

## 7. Questions for the maintainer

1. **The principle**: may Gousset ever hold a banking credential, even typed and not kept? And kept
   encrypted, for background fetches?
2. **The order**: step 1 (user-side download) first, or straight to woob?
3. **Aggregator**: is a third party seeing every transaction acceptable as an option, or never?
4. **MCP**: accept that passwords and second factors stay in the browser, a third exception?
5. **The milestone**: a v0.8 after planned payments, or elsewhere?
6. **Coverage**: which kinds of institution matter most (banks, meal vouchers, works councils,
   brokers), so that woob's modules are checked for them first, without naming any here?

## 8. Not verified

- Woob's coverage of meal-voucher and works-council platforms; how often a module breaks; whether
  its transaction ids are stable; the size of an image with Python and woob; whether woob's module
  repositories are signed.
- How often each bank's website asks for a second factor, and how many wrong passwords lock it.
- The prices and sign-up of aggregators other than Enable Banking and GoCardless; whether
  Enable Banking's free personal use lasts.
- How each bank applies the 180-day renewal of 2022 through aggregators.
- Scheduled machine-readable exports at any institution.
- The legal standing of automated sign-ins under an institution's terms.

## 9. Sources

Read on 2026-12-01.

- woob: [woob.tech](https://woob.tech), [modules](https://woob.tech/modules),
  [installation](https://woob.dev/guides/install/),
  [exceptions](https://woob.dev/api/exceptions/),
  [CapBank](https://woob.dev/api/capabilities/bank/),
  [PyPI metadata](https://pypi.org/pypi/woob/json),
  [GitLab activity](https://gitlab.com/woob/woob.atom)
- Kresus: [home](https://kresus.org/), [FAQ](https://kresus.org/faq.html),
  [administration](https://kresus.org/admin.html)
- Actual Budget: [bank sync](https://actualbudget.org/docs/advanced/bank-sync/),
  [Enable Banking](https://actualbudget.org/docs/advanced/bank-sync/enable-banking),
  [GoCardless](https://actualbudget.org/docs/advanced/bank-sync/gocardless/)
- Enable Banking: [home](https://enablebanking.com/), [FAQ](https://enablebanking.com/docs/faq/),
  [linked accounts](https://enablebanking.com/docs/api/linked-accounts/),
  [terms of service](https://enablebanking.com/terms/)
- PSD2 and SCA: [Payment Services Directive](https://en.wikipedia.org/wiki/Payment_Services_Directive),
  [EBA, 5 April 2022](https://www.eba.europa.eu/publications-and-media/press-releases/eba-publishes-final-report-amendment-its-technical-standards)
