# Gousset: a test and merge strategy (study, #262)

A study: what the tests must guard, what runs when, how a change reaches `dev`, measured before
and estimated after. Each change it proposes is a pull request of its own; what the maintainer
decided is [at the end](#decided-2026-11-29). Until each change lands,
[`AGENTS.md`](../AGENTS.md) ("Testing", "Migrations") and [`releases.md`](releases.md) stay the
rules. Written on 2026-11-29, after 0.5.0.

What was measured, and how:

- **CI runs**: about 141 runs of `ci` read through the forge (2026-11-25 to 2026-11-27; the forge
  keeps no older ones per branch): 90 finished and 18 cancelled pull-request runs over 34 pull
  requests (#183 to #293), 30 pushes to `dev`, `next/0.5` and `next/0.4`, 3 nightly runs. A run's
  duration is from its start to its last update, so the wait for runners inside the run is
  included; the wait before a run starts is not. 13 failed runs that list no job and lasted from
  25 min to 40 h were left out of the medians.
- **What other browsers caught**: about 70 sources (14 tickets, the merged pull requests, about 45
  commits found by `firefox`, `phone`, `mobile`, `width`, `webkit`), not the logs of failed shards.
- **The e2e suite**: its 82 spec files read and classified by hand from their titles and fixtures
  (±2; `playwright --list` was not run). Durations per test: not measured.

## 1. What can break, and what it would cost Kris

Ranked by cost to the main user, who has real data since 0.2. Kris's answers (#262): his data and
his figures must be guarded before each merge; a leak between users and the interface were not
ticked as blocking.

| Rank | Risk | Cost | Guarded today by |
| --- | --- | --- | --- |
| 1 | **Data lost, duplicated or changed** by a migration, an update or an import | Rows he cannot rebuild; going back is a restore | `upgrade` (every row compared before and after), the migration rules, unit tests of parsers and deduplication, e2e on a real database (`import-deduplication` and the like) |
| 2 | **Wrong figures**: the month, refunds, transfers, averages | Silent: he decides from them | Unit tests of `packages/core` (in memory), about 200 e2e tests that call `packages/core` on a real Postgres, the review and MCP scenarios |
| 3 | **A leak between users** | Severe on a shared installation, rare with one main user | `user-data-isolation` (85 tests, real Postgres, row-level security) |
| 4 | **An MCP client misled** (wrong data, a write it should not make) | An agent acts on it | 100 e2e tests through a real client, `packages/mcp` unit tests, the listing guards |
| 5 | **A broken screen** | He cannot do a task until the fix | About 200 e2e scenarios in a browser |
| 6 | **A visual or motion regression** | Cosmetic | `ui` (about 140 screenshots), the motion films, motion assertions in e2e |

One gap seen on the way: `beta` waits for `verify` only, not for `upgrade`, so a push to `dev`
whose upgrade check fails still publishes its beta. The release is not exposed (it requires
`upgrade`); an installation that follows `beta` is.

## 2. Which layer for which risk

| Layer | Catches what the others don't | Cost to run | Cost to keep green |
| --- | --- | --- | --- |
| Unit and property (`vp test`, about 2,300) | Parsers, money, rules over wide inputs | In `verify`; seconds locally | Low |
| Integration on a real Postgres | SQL, row-level security, transactions, concurrency, migrations on rows | Today only inside Playwright | Low when nothing renders |
| E2E in a browser | A screen and a flow working, hydration, keyboard, accessibility | 3 shards in Chromium, 6 with every browser; a build each | High: motion and timing |
| E2E through a real MCP client | OAuth, the tools' text, scopes | Inside the e2e shards; each test signs in again | Medium |
| `upgrade` | An update of the last release keeps every row | One job, on what an update runs through | Low |
| Visual (`ui`, Storybook) | A component's look in each browser | 2 shards, 4 with every browser; a round trip per new screen | Medium: references |

**What is in the browser but needs none.** Of about 553 e2e tests in `chromium-desktop` (the
ticket's "about 300" undercounted: loops generate many), by what they check:

| Kind | Tests | Where it belongs |
| --- | --- | --- |
| A screen or a flow (UI, motion, accessibility) | 199 | E2E |
| A real MCP client | 100 | E2E (the project's rule) |
| `packages/core` on the worker's database, **no page opened** | 198 | Integration |
| A browser or MCP call whose point is a figure of `packages/core` | 11 | Integration |
| Pure logic, already covered by unit tests | 5 | Unit, or removed |
| The server over HTTP, or the harness's own checks | 42 | E2E (no browser), or integration |

The 198 already run against a real Postgres through `openUserData(app.database)`; the built app
only signs their user up, and each still opens a browser context it does not use (the
end-of-test accessibility check needs `page`). The largest groups: `user-data-isolation` (85),
`import-deduplication` (16), `subject-rules` (12), `top-ups` (11), `transfers` (11), `expenses`
(10), `subjects` (9), `import-profiles` (9), `categories` (6), `data-model-rules` (6),
`balance-lines` (5), plus a few in `works-council-refunds`, the boot jobs of `card-labels`,
`card-towns` and `operation-prefixes`, and the SQL migrations of `import-entities` and
`merchants-recognition`. The 11: `card-labels`, `card-towns`, `operation-prefixes`,
`import-balance` (2), `import-entities`, `paypal-import`, `benefit-accounts`,
`categories-language` (2), `category-looks`. About 45 web and MCP pairs check the same figures
twice (`maybe-refund` and `maybe-refund-mcp`, `balance-accounts` and its MCP twin…); the MCP
twin's job is the tool's answer, which `packages/mcp`'s unit tests already read.

No test outside e2e touches a real Postgres today. Moving these 214 tests is mostly a gain in
feedback (they would run in `vp test`, with no build and no browser), less in CI minutes: the app
and the database start once per worker, and these tests are short queries. Their CI time: not
measured.

## 3. Browsers and widths

Kris uses Firefox on a computer, and asks whether Chromium alone is enough in CI. What the other
browsers and widths caught, from the history:

- **Real defects of the app found only in a full run: 5**, none breaking a page or changing data.
  - **2 exist only there**: fades starting late in Firefox, a leaving line staying on screen for
    seconds (#167, #176); Escape not closing the shortcuts over a sheet below 1024 px, where the
    detail is a sheet (#164, chromium-phone).
  - **3 are races another browser merely showed first**, which Chromium could hit too: a switch
    shown saved before its save ended (#224), the same for the currency (#238, firefox-phone), the
    MCP authorize limit read at build time (#244, chromium-phone).
- **Failures of tests or tooling only, in another browser: about 20 causes**, almost all in
  Firefox: motion and frame timing (#90, #98, #144, #169, #173, #223…), Playwright's Firefox
  crashing on aria relations (#147) or on a file drop, a sheet kept in the DOM while it leaves, a
  click on a list still moving.
- The last full runs (3 nightly runs on `dev`, release pull requests #255 and #293) all passed.

So, for a desktop Firefox user: one defect in Firefox's whole history that Chromium could not
have shown, a visual one, against about twenty causes of Firefox-only failures that were the
tests' or the tooling's.
**Chromium on a desktop is enough on a pull request**; every browser and width each night on
`dev` and on the release keeps catching the rare real one within a day, before a release.

When this was measured the rule was already "Chromium on a pull request", but in practice **56 of
77 classified pull-request runs were full ones**: agents added `E2E-Matrix: full` to most last
commits, as `AGENTS.md` then asked "when the change touches what other browsers draw", which most
changes do. That habit, not the matrix, set most of the wait.

## 4. Flaky tests

**Causes seen here**:

- **Motion**: a click or an assertion while something still moves. #223 clicked "Fund an
  expense" during the detail's opening in Firefox; the dialog never came (fixed in the test, #233).
- **Load-sensitive time limits**: #241's 3,000-line import took 20–25 s locally and stayed in
  its save step for 60 s on a loaded runner, twice. Diagnostics landed (#242, #256); the cause is
  not shown in the history read.
- **Shared state**: one user and one app per worker. #244's rate limit was shared by every test
  of a worker's app, and the configured limit was ignored: a real bug of the app (#246).
- **Real bugs looking like flakiness**: #244, #238 (a setting shown saved before it is), #224.

**Robust by construction**:

- Functional tests run under reduced motion (`reducedMotion: "reduce"` in their projects), which
  the app honours everywhere (`design.md`, "Motion"). Motion is asserted only in tests made for
  it, and filmed in the `motion-*` projects.
- Wait for a state, never for a time: web-first assertions, a settled marker the component sets
  (`aria-busy`, `data-state`), the harness's wait for finished animations. 8 `waitForTimeout`
  remain (`jobs` 3 s, `motion` 900 ms for the film, six of 300 ms in `review-lines` and
  `shortcuts` that check nothing happens).
- Heavy data is tested where it runs: a 3,000-line import's speed is an integration test with a
  measured budget, not a 60 s wait under two browser workers.
- Each test owns what it changes: a user of its own when it touches a limit or a setting.
- No retries, as now.

**Quarantine** (Kris's rule): a test that fails in a pull request whose change does not touch
what it covers (it fails on `dev` too, or the change cannot reach it) is put in quarantine **in that
pull request**, by a commit of its own (`test(e2e): quarantine <test> (#n)`), and an issue is opened
for it in Feedback. The pull request merges. A quarantined test carries the tag `@quarantine` and
its issue as an annotation; the blocking projects leave it out (`grepInvert`), and a job outside
the required checks runs the quarantined tests on each push to `dev`, repeated, and says which
ones pass again. A test leaves quarantine with its fix; one still quarantined at the next release
is fixed or removed in the release's batch. Time a pull request waits on a failure outside it:
the time to write that commit, and one run.

## 5. How changes reach `dev`

**Measured on 0.5.0** (2026-11-27), one tree run five times in a row:

| Run of `ci` | Start | Duration | Scope |
| --- | --- | --- | --- |
| #276, `dev` into `next/0.5` | 15:19 | 14 min | full |
| push to `next/0.5` | 15:33 | 7 min | Chromium |
| #291, `next/0.5` into `dev` | 15:34 | 7 min | Chromium |
| push to `dev` | 15:41 | 7 min | Chromium |
| #293, the release `dev` into `main` | 15:43 | 19.5 min | full |

About 55 min of runs, and **29 min of waiting after #276 had passed in full**, for no new code.
Before that green run, #276 had failed 5 times in about an hour.

**One full run per tree.** A git tree names every file, the workflows included: two commits with
the same tree run the same tests with the same `ci.yml`. A run that passed records the tree it
tested (its merge commit's tree on a pull request) and its scope, as an artifact of its last job
(`tested-<tree>-<scope>`). `plan` looks for one, among this repository's own runs only (never a
fork's); found, `verify`, `ui` and `e2e` pass at once and name the run they reuse, and the heavy
jobs are skipped. On a push to `dev`, `image`, `upgrade` and `beta` still run: the image is built
anew for the beta, and the release reads that push's `upgrade`. `release.yml` asks for a full run
of the commit's tree, wherever it ran, instead of the release pull request's own run.

With it, 0.5.0's chain is one full run (#276) and the push's image and upgrade; #291, the push to
`next/0.5` and #293 reuse it.

**Fewer hops for `next/x.y`.** Instead of a pull request of `dev` into `next/x.y` and then
`next/x.y` into `dev`: a branch cut from `next/x.y`, `dev` merged into it there, its migrations
generated again, and its pull request straight into `dev`, with the full matrix. It lands as the
milestone's squash. One pull request and one push run less.

**The release pull request** runs nothing new when `dev` has not moved since its tree passed in
full; it stays the review and the release's input.

**Merging past the checks, rarely.** For a case like #291 (the tree passed, GitHub asks again),
once reuse exists it should not be needed. If it is: GitHub's ruleset can list the repository's
administrator as a bypass actor, "for pull requests only", which shows a checkbox to merge
without the checks and records each bypass in the ruleset's insights. The rule: only on the
maintainer's written words, quoted in a comment on the pull request with the reason, before the
merge. The agents here act through the maintainer's own account, so the bypass is open to them
too: the written words are the safeguard, and an agent never asks for a bypass of its own
accord. Not tried.

**The "merge `dev` in, run again" cycle** comes from the ruleset asking for branches up to date.
Three ways out:

- **GitHub's merge queue**: each pull request tested once, on top of the ones before it. It needs
  the repository in an organisation, a move whose first attempt broke the beta (#119, #120). Its
  preconditions stand: no release open, the image path changed in the same step, Kris asked,
  then the transfer and that merge together. Not worth it before the changes below are measured.
- **No "up to date" requirement**: no cycle, but two pull requests could land untested together;
  the push run on `dev` would catch it after the merge, and a migration that is no longer last
  would already be on `dev`, where it is never edited. That risks rank 1: not proposed.
- **Keep it, and make the run it costs short**: a Chromium run is about 7 min on a quiet day.

## 6. Feedback time

Kris's target: 10 to 20 min from a push to a useful verdict.

**Before**, pull-request runs of `ci` (start to last update, finished runs, outliers left out):

| Scope | Runs | Median | 90th percentile | Slowest |
| --- | --- | --- | --- | --- |
| Full, passed | 41 | 16.5 min | 35.2 min | 48.0 min |
| Full, failed | 15 | 22.0 min | 31.7 min | 38.3 min |
| Chromium, passed | 6 | 11.7 min | 24.0 min | 30.4 min |
| References drawn (Chromium e2e, full `ui`), all failed by design | 14 | 21.2 min | 35.3 min | 38.9 min |

- By day, full and passed: median 27.9 min on 2026-11-25 (a busy day), 14.8 on 2026-11-26, 14.6 on
  2026-11-27. Chromium on a quiet day: 7.2 min (#291). Pushes to `dev`: median 7.1 min (11 runs).
- **Runs per pull request**: median 2, at most 9; 43 of 90 runs failed; 14 of 34 pull requests
  were green at their first run; 18 runs were cancelled by a newer push. How many failures were
  flaky tests: not measured (the forge gives no commit to compare).
- In a run, the e2e shard took 70 to 90 % of its duration (one shard read in each of two runs).
  Steps inside a job (install, build, tests, `verify`, `upgrade`): not measured, the logs carry no
  time per line.

**After**, estimated per proposal below, for a pull request's first verdict: Chromium runs
measured at 7 to 12 min (median of the quiet days to median overall), against 15 to 16.5 min for
the full runs most pull requests run today.

## Proposals, in order

Each is one pull request. Unit tests, the upgrade check and the privacy checks keep their purpose
in all of them.

1. **Chromium on a pull request, for real.** `AGENTS.md`: `E2E-Matrix: full` only to reproduce a
   failure seen in another browser, or for a change to motion or to a layout below 1024 px; the
   nightly and release runs keep every browser. Gain: the first verdict from about 15–16.5 min
   (median) to about 7–12 min, and 35 to about 24 min in the slow case. Risk: a Firefox-only
   defect is found the next morning instead of in the pull request (2 such defects so far, both
   minor). Keeps guarding: everything, in Chromium, on every pull request; every browser before a
   release.
2. **Quarantine and robust tests.** The `@quarantine` tag, its non-blocking job and its rule
   (section 4); the functional projects under reduced motion, motion asserted only where it is
   the point. Gain: a failure outside the pull request no longer costs another run, nor hours;
   fewer flaky failures (their share today: not measured). Risk: a quarantined test hides a real
   bug (#244 and #238 were real): each has an issue, and none survives the next release. Keeps
   guarding: every other test, blocking; motion in its own tests and films.
3. **One full run per tree**, in `ci.yml` and `release.yml` (section 5). Gain: on 0.5.0, about
   27 min of waiting less (#291 and #293 reuse #276), and the push to `dev` runs only `image`,
   `upgrade` and `beta` after a squash of an up-to-date pull request. Risk: a wrong key would skip
   tests; the key is the whole tree, workflows included, and only this repository's runs count.
   Keeps guarding: each tree is tested once, in the scope asked; `upgrade` runs on every push to
   `dev`, as now.
4. **`next/x.y` lands in one pull request** (`releases.md`, section 5). Gain: one pull request and
   one push run less per minor (about 7 to 14 min, and a review). Risk: none new: `dev` is merged
   in once, where it already is today. Keeps guarding: the full matrix and `upgrade` on the pull
   request that lands.
5. **An integration layer on a real Postgres**: the 198 tests that open no page, then the 11
   whose browser only reads a figure, move from Playwright into `vp test`, on a Postgres the
   `verify` job gets as a service; the 5 duplicates of unit tests are removed. Gain: data and
   figures checked in minutes, locally, with no build and no browser; lighter e2e shards (CI
   minutes saved: not measured, probably small). Risk: the most work of all; a second harness to
   keep (a database per worker, as e2e has). Keeps guarding: data, figures and the isolation
   between users, on the same real database, with the same row-level security.
6. **A written path to merge past the checks** (section 5): the bypass for the administrator,
   pull requests only, and the rule of written words. Gain: a decision of the maintainer can be
   applied. Risk: it becomes the norm; the rule and the ruleset's record keep it visible.
7. **Later, and only if the cycle still costs**: the merge queue, after the organisation move
   with its preconditions. Measure 1 to 4 first.

Also for the maintainer to weigh: `beta` waiting for `upgrade` as well as `verify` (section 1).

## Decided, 2026-11-29

The maintainer's decisions on the proposals, each landing as a pull request of its own, in this
order:

1. **Proposals 1 to 4, all of them**, as written: Chromium alone on a pull request with
   `E2E-Matrix: full` kept for the cases of proposal 1; the quarantine and the functional projects
   under reduced motion; one full run per tree, in `ci.yml` and `release.yml`; `next/x.y` landing
   in one pull request. **`beta` waits for `upgrade`** as well as `verify`.
2. **The bypass (proposal 6)**, with the rule of written words: the maintainer's words, quoted in
   a comment on the pull request with the reason, before the merge. The ruleset's setting is the
   maintainer's to make; its pull request says what to set.
3. **The integration layer (proposal 5)**, after 1 to 4.
4. **The merge queue (proposal 7)**, later, once 1 to 4 are measured. The "up to date"
   requirement on `dev` stays until then.

Landed so far: proposals 1, 2, 3, 4 and 6, and `beta` waiting for `upgrade`.

- **Proposal 1**: `ci.yml` already ran Chromium alone on a pull request and on a push to `dev` or
  `next/x.y`; `AGENTS.md` ("Testing") now keeps `E2E-Matrix: full` for its cases.
- **Proposal 2**: the four functional projects of `apps/e2e/playwright.config.ts` run under
  reduced motion; a test whose subject is motion asks for full motion first (`fullMotion`), and
  the `motion-*` projects film in full. The motion checks that sat inside functional scenarios
  moved to motion tests of their own (the reset, password and fund dialogs, the skeleton's fade,
  #158's detail, a refused password said at once), and those scenarios run under reduced motion.
  Kept in full motion, because what they check happens only while something moves: the presses
  made while a line's sheet slides out (#259), a detail opened from its address that does not
  slide in, the harness's waits for layout animations and finished entrances (#167, #181), and
  the `motion:` tests, which now set each of their two modes. The `@quarantine` tag is left out
  of every run of `ci` (`grepInvert`), and the `quarantine` workflow (`quarantine.yml`), apart
  from the `ci` run that `release.yml` reads and no required check, runs the quarantined tests
  five times in every project on each push to `dev` (and by hand), its summary saying which pass
  again; the first shard of `e2e` names those it leaves out. The rule is in `AGENTS.md`
  ("Testing"). No test is in quarantine yet.
- **Proposal 3**: one full run per tree, in `ci.yml` and `release.yml`.
  - **The record.** `tested`, the last job of `ci`, waits for every other job; when `verify`, `ui`
    and `e2e` passed in the run itself and no job failed or was cancelled, it uploads the artifact
    `tested-<tree>-<scope>`: the tree of the commit the run tested, and `chromium` or `full`, the
    scope of `e2e`. **Only a push, the nightly run and a run by hand record**, never a pull
    request's run (below, why), nor a run that reused another. Kept 30 days: an older tree is
    tested again, on the runners and images of the day.
  - **The reuse.** `plan` asks `tools/tested-run.sh`, taken from the very commit the run tests
    (the merge commit on a pull request), for a run that recorded the tree, in its scope or a
    wider one (`full` answers a Chromium run, never the reverse). The tree is the one every job
    checks out, the merge commit's on a pull request. Found, `verify`, `ui` and `e2e` pass at once,
    each naming the run in a notice, and the shards of `ui` and `e2e` and the `motion` films are
    skipped. `image`, `upgrade` and `beta` are never reused, on any event:
    a beta is built anew from its push, and an update's result also depends on the last release,
    which the tree does not name; they run where they ran before (every push to `dev` and
    `next/x.y`, a pull request that touches what the image holds). `react-doctor` and `redact`
    run as before: the first reads the pull request's diff, the second is asked for by its
    trailer. The nightly run and a run by hand never reuse (they are asked for to run), nor does a
    run that draws references. Not found, the commit's tree or the runs unreadable, the run tests
    its tree whole.
  - **The release** (`release.yml`) asks, as before, for the release pull request's own `ci` run
    to pass with every browser and width; when that run reused another instead of running the
    shards, the release finds the reused run with the same script and reads its `ui full i/n` and
    `e2e full i/n` shards. The first release, with no pull request, needs a full run of its tree
    that counts: its push with `E2E-Matrix: full`, or a run by hand.
  - **What keeps a reuse honest.** The workflow that uploads a record chooses its name, and any
    branch of this repository can carry a workflow of its own, pushed or run by hand, with no
    review: the name proves nothing. A record counts only when GitHub's own answers tie it to what
    the run tested, each read by `tools/tested-run.sh`:
    - **the run ran on a commit of that very tree**: a push, the nightly run or a run by hand, whose
      `head_sha` has the tree the record names. The workflow that ran is then the one in that tree,
      `ci.yml` as `dev` would have it once the tree lands, which runs the real tests: to forge a
      record of a tree, one would have to change that tree, which makes another tree;
    - **a pull request's run never counts.** It runs the workflow of a merge commit that the run
      does not name, against a base it does not keep (the base can be any branch, and be edited
      after the run): a branch could open a pull request into a base of its own whose `ci.yml`
      passes without testing, and name any tree;
    - **the scope is read from the run's jobs**, not from the record's name: `verify`, `ui` and
      `e2e` passed, and every shard of the scope, `ui <scope> i/n` and `e2e <scope> i/n` for each
      i up to n, passed in the run's last attempt;
    - **only this repository's runs count, never a fork's**: the artifact made in this repository
      by a run started from it;
    - the run is one of `ci.yml`, **completed and a success, which GitHub sets from its last
      attempt**: a run attempted again that failed, or one still running, does not count; nor does
      an expired artifact;
    - **the token that reads the runs and artifacts only reads** (`actions: read` in `plan` and in
      the release's reading job); writing the record needs no permission of the token;
    - a run that cannot read them, or the commit's tree, tests its tree whole: an error is never
      taken for a reuse.

    **What it still trusts.** The tests of the tree itself: code the tested tree runs (a
    dependency, a test) holds the runner's token for artifacts, and could upload a record; it can
    only name its own tree (the commit is checked), and claim no scope its jobs did not pass, so
    such a record says what the run did. GitHub's answers, and its run conclusion. And the
    environment of 30 days ago: the runner's image, `postgres:18`, the Playwright image, which a
    run of the same tree today could meet changed.
  - **What a pull request no longer gains.** Since a pull request's run never counts: running a
    pull request again on the same tree (an empty commit, a trailer) runs again; the push of its
    squash to `dev` runs its Chromium shards again (about 7 min of runners; the beta waits for
    `verify`, and now for `upgrade` too); and the release pull request runs every browser and width (about 15 to
    20 min) unless a night or a run by hand passed them on `dev`'s head. What it gains: a pull
    request whose tree a push already passed (`next/x.y` into `dev`, as #291 was, and the push of
    its squash) reuses it, and so does the release pull request after a nightly run on the same
    tree. On 0.5.0 that is #291 and the push to `dev` (about 14 min), not #293.
  - **Proved on its own pull request**: the runs that show a tree reused, a changed tree run
    whole and a forged record refused are named in it.
- **Proposal 4**: `next/x.y` lands in one pull request (`releases.md`, "Landing `next/x.y`"): a
  branch cut from it, `dev` merged in, the milestone's migrations dated again after `dev`'s by
  `tools/migrations-after.sh` (renamed after `dev`'s last, their snapshots' `prevIds` chained to
  `dev`'s, their SQL untouched; `vp test` checks the chain of the repository's), `ci` run by hand
  on the branch with every browser and width, which records its tree; its pull request into `dev`
  and the push of its squash reuse that run, and run `image` and `upgrade`. The maintainer's
  written lifting of `upgrade` for the pull requests into `next/0.6` ends with its landing.
- **`beta` waits for `upgrade`** as well as `verify` (`ci.yml`): a push to `dev` whose update of
  the last release fails publishes no beta. `release.yml` is unchanged: it already required the
  push's `upgrade` and its beta. A push whose tree is reused still runs `image`, `upgrade` and
  `beta`, so the reuse is unchanged too.
- **Proposal 6**: the written path to merge past a failing check. **The rule** (`AGENTS.md`, "Git
  and pull requests"): never without the maintainer's written words, quoted as written in a
  comment on the pull request before the merge, with the date and place he wrote them (his own
  message to an agent, in its session), the exact cause of the failure and the proof that every other
  check passed and the branch is up to date (the bypass lifts every unmet requirement, "up to
  date" among them, which section 5 keeps; only the named check may fail, and the bypass is never
  used when none does); a text an agent posted under his account, or words quoted in a document,
  never count as his words; an agent proposes it and never asks for it of its own accord; a
  lifting reaches one pull request or a series the maintainer names, and the comment says which.
  #313 is the first case: merged past `upgrade` into `next/0.6`, his words quoted with the cause
  ("migrate applied 52 migrations, the tree has 39"), every other check passed, in a series he
  named (the pull requests into `next/0.6` until it joins `dev`), which ends with v0.6's landing
  (#393): `upgrade` is required again everywhere after it (`releases.md`, "Landing `next/x.y`").
  **The setting**: the bypass of `dev`'s ruleset, for the repository's administrator and for pull
  requests only, which shows the administrator a checkbox to merge without the checks and records
  each bypass in the ruleset's insights; where to click is in `releases.md` ("What the maintainer
  sets once"). It is the maintainer's to make: the pull request that wrote this rule changed
  nothing in GitHub, and until he sets it a failing required check of `dev` cannot be merged past.
  **The risk**: the agents act through the maintainer's own account, so the bypass is open to them
  too; the written words are the only safeguard, and the insights show every use.
