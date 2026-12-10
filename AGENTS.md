<!-- intent-skills:start -->

## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:

- Run `pnpm exec intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `pnpm exec intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.

<!-- intent-skills:end -->

# AGENTS.md — Gousset

Instructions for any coding agent working in this repository. `CLAUDE.md` is a symbolic link to
this file: there is one contract, not two that drift apart.

## Project overview

Gousset is a self-hosted personal finance app (AGPL-3.0): it answers "where did my money go?"
from imported bank statements, reviewed month by month, and follows investments. One
installation serves several users, from the browser and from an AI agent over MCP.

**Read the documents in [`docs/`](docs/) before any work**: [`vision.md`](docs/vision.md) (what
and for whom, and the words), [`architecture.md`](docs/architecture.md) (the stack, data loading,
quality, telemetry, jobs), [`design.md`](docs/design.md) (the look and the motion),
[`mcp.md`](docs/mcp.md) (the MCP server and its tools), [`data-model.md`](docs/data-model.md) (the
tables, money, dates and each user's rows kept apart). Those files are the specification; this
file is how to work.

## Layout

| Path                                | What                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------- |
| `apps/web`                          | The app: TanStack Start (pages, server functions, API, jobs, `/mcp`)    |
| `packages/ui`                       | Every component and the theme, each described in Storybook              |
| `packages/core`                     | The logic (the month's figures, reviews) the app and `/mcp` both call   |
| `packages/db`                       | The Drizzle schema and migrations                                       |
| `packages/auth`                     | better-auth, wired to the database; the MCP door's OAuth                |
| `packages/mcp`                      | The MCP tool framework, its guards, the instructions and the tools      |
| `packages/fixture`                  | The shared made-up data                                                 |
| `packages/currency`                 | The one ISO 4217 table: minor units and the codes an account picks from |
| `packages/config`                   | The shared TypeScript configuration                                     |
| `tools/oxlint`                      | Lint rules vendored from upstream (see [Lint](#lint))                   |
| `.agents/skills`                    | Skills for agents, vendored from upstream                               |
| `packages/ui/src/components/charts` | Bklit's charts, vendored from its shadcn registry (see [Lint](#lint))   |

## Commands

```
pnpm install
vp check                 # format, lint (type-aware) and type check
vp lint                  # lint only
vp fmt                   # format
vp test                  # unit tests (Vitest)
pnpm build               # build every package
pnpm dev                 # the app on http://localhost:3001
pnpm storybook           # the components of packages/ui on http://localhost:6006
pnpm db:start            # Postgres 18 in Docker; then pnpm db:migrate
pnpm db:seed             # the made-up data (packages/fixture) for every user without accounts
pnpm hooks:setup         # once per clone: the Git hooks (vp staged)
```

The whole toolchain is vite-plus: no ESLint, no Prettier, no Jest beside it.

## Principles

### 1. Think before coding

- State your assumptions. If uncertain, ask.
- If several readings exist, name them; don't pick silently.
- If a simpler approach exists, say so.
- If the code and the issue disagree, the issue wins; if the issue is wrong, say so instead of
  quietly deviating.

### 2. Simplicity first

- No features beyond what the issue asks. No abstraction for single-use code.
- No configurability nobody asked for. No error handling for impossible cases.

### 3. Surgical changes

- Touch only what you must. Don't "improve" adjacent code or formatting.
- Every changed line traces back to the issue. Unrelated dead code is mentioned, not deleted.

### 4. The failing test first

- Write the test that fails, see it fail, then make it pass.
- A bug gets a test that reproduces it, then the fix.

## Code style

- **Everything in English**: code, identifiers, comments, docs, issues, commits. The interface is
  written in English and translated into French; every text goes through translations.
- TypeScript, strict. A comment says why, not what.
- **Effect wherever it fits** on the server: services, typed errors, `Schema`, configuration,
  jobs, telemetry. The React interface stays React; server functions and what they call go
  through Effect.
- **No zod** in Gousset's own code: Effect `Schema` validates every value.
- **React Compiler is on**: nobody writes `useMemo`, `useCallback` or `memo` by hand.
- **Pages only compose `packages/ui` components.** A missing pattern is added to `packages/ui`
  first, with its stories, never drawn inside a page. Tailwind 4 with `cn` (no `clsx`, no
  `tailwind-merge`); only the theme's variables (`docs/architecture.md`, "Shared components").
- **Every UI issue states its motion, and tests it** (`docs/design.md`, "Motion"): what moves,
  how long, and that it is cut under reduced motion.
- **A feature is reachable from the MCP server in the same pull request** (see [MCP](#mcp)),
  but the administration of users, which has no tool, and attaching a receipt, which stays in the
  browser.

## Lint

`vp lint` runs every rule below as an error. When a rule fires, **fix the code, not the rule**:
no disable comment without a reason on the same line, never a weaker severity, never a cast to
launder a type. Each rule asks for something, for a reason:

**`@cloudflare/oxlint-config`**, spread into the config, type-aware:

- no `any`, no unsafe assignment, call, member access, return or argument: an `any` switches the
  type checker off for everything it touches;
- no unchecked type assertion (`no-unsafe-type-assertion`), no non-null `!`: narrow the value;
- no floating or misused promise: an unhandled rejection is a lost error;
- exhaustive `switch`: a new case of a union must be handled where it matters;
- type-only imports (`import type`): types stay out of the runtime;
- no `@ts-ignore`; strict equality; the rest of `@nkzw/oxlint-config`.

**`anti-slop`** (vendored in `tools/oxlint/anti-slop/`), what the preset does not cover:

- `no-chained-type-assertions`: no `as unknown as T`. A double cast is a lie to the compiler;
- `require-safety-comment-for-type-assertion`: an `as` needs a `// SAFETY:` comment stating the
  invariant that was checked, so a reviewer can verify it;
- `no-unknown-parameters`, `no-unknown-returns`, `no-unknown-type-aliases`,
  `no-object-parameters`: no `unknown` or `object` on a parameter, a return or an alias. Decode
  at the boundary with a `Schema`, then pass the real type;
- `no-unsafe-dictionary-type`: no `Record<string, unknown>`; give the shape a type;
- `no-runtime-typeof`: no `typeof` narrowing where a schema belongs;
- `no-module-mocking`: no `vi.mock` and the like. Inject a service (an Effect `Layer`) instead;
- `no-reduce-accumulator-copy` (with `oxc/no-accumulating-spread`): no copy of the accumulator at
  each step of a reducer; it is quadratic;
- `no-array-filter-map`: one pass, not `filter` then `map`;
- `no-conditional-empty-object-spread`: no `...(cond ? { a } : {})`; build the value plainly;
- `no-known-value-widening`, `no-widen-then-assert`: no explicit type that throws away what
  inference knew, and no widening followed by a cast back;
- `no-reflect-apply`, `no-reflect-get`: call and read directly;
- `no-shape-in-symbol-names`: a name says what a thing is for, not its type;
- `require-readable-spacing`: a blank line between statements of different kinds.

**`anti-slop-effect`** (vendored in `tools/oxlint/anti-slop-effect/`):

- `no-manual-effect-error-tag`, `no-manual-tagged-construction`: an error carries the tag of the
  class that declares it (`Schema.TaggedError`, `Data.TaggedError`), never a hand-written `_tag`;
- `no-manual-tag-comparison`: a tag is matched (`Effect.catchTag`, `Match`), never compared by
  hand;
- `no-service-constructor-imports`: a service is reached through its own accessor, not by
  importing its implementation;
- `prefer-effect-match`: a branch on a tagged value goes through `Effect.match`.

**`no-restricted-imports`**: no `zod` (see [Code style](#code-style)).

**`@shadcn/lint`**: all six rules on. A page does not restyle a component (`no-restyle`); no raw
colour, arbitrary value, inline style, unknown class or class built at run time. Only the
components of `packages/ui/src/components` set their own style.

The vendored rules are updated with the `install-anti-slop` skill
(`.agents/skills/install-anti-slop/`), which merges upstream into the local copies and keeps
local changes; each folder's `UPSTREAM.md` records the commit it comes from.

**Vendored code is out of `vp lint` and `vp fmt`** (`VENDORED` in `vite.config.ts`): the lint
rules above, and Bklit's charts (`packages/ui/src/components/charts/`, with
`shimmering-text.tsx`) as `shadcn add @bklit/...` installs them, their `cn` import pointed to the
repository's; the charts are out of React Doctor too (`ignore.files` in `doctor.config.ts`), and
their `UPSTREAM.md` records where they come from. They keep their upstream form so that the next update stays a readable diff; the
type checker still reads them. Gousset's own code never goes there, and a chart's Gousset-specific
wrapper lives beside them, linted like the rest.

## MCP

The app serves MCP at `/mcp` (`docs/mcp.md`). For every change to its tools:

- **A feature ships with its tool**: its family tool and actions, in the same pull request, with
  end-to-end tests through a real MCP client. **One exception: the administration of users**
  (creating one, a ban, a password reset) has no tool and stays on the users page: an agent
  holding the administrator's token could otherwise reset a user's password and sign in with the
  temporary one before the user does, unattended (`docs/mcp.md`, "Tools"). **A second one:
  attaching a receipt** stays in the browser: a receipt is a file of up to 50 MB, past the 4 MB a
  request to the door carries, and MCP carries no file. Reading receipts and deleting one go
  through MCP.
- **One family tool per concept, with actions** (`accounts` with `list`, `show`…), never one tool
  per verb; about ten tools in all.
- **Every tool has a `title`, a description and annotations**: the description says what it does,
  when to use it rather than another, its effects and refusals, the important part first, with an
  example call where an argument is easy to get wrong; `readOnlyHint` on reads, `idempotentHint`
  where a repeat is harmless, `destructiveHint` on writes, `openWorldHint: false`.
- **Every tool answers `help`**, declared in its `defineTool`: `{"action":"help"}` lists its
  actions, one line each; `{"action":"help","about":"<action or field>"}` answers that one's
  examples, edge cases and details, with the call to make. The framework answers it, a read for any
  token; a wrong argument's error names it.
- **The guards**: at most 15 tools. Each listed tool, as `tools/list` gives it, under 4,000
  characters (Kris, 2026-11-30), so that a feature is paid within its own family. Every
  description under 2,000 characters (Kris, 2026-11-30), so that every version of Claude Code reads
  it whole. The tool listing under 45,000 characters in all (Kris, 2026-12-10), lowered from 72,000
  once these per-tool guards were in place. The server instructions under 3,500
  characters, an index with one line per tool, within the 4,096 Claude Code keeps. A guard that
  fails goes to the maintainer; **no description is trimmed to make room for another**. **Moved,
  never lost** (Kris, 2026-11-30): a text of a description may move to the tool's `help` or to the
  instructions, never be dropped; the pull request lists each text moved and where it went.
- **Results** text first, names rather than ids, under 20,000 characters, paged with the next
  call written in the result. **Errors** under 2,000 characters, saying what to do with a valid
  example, never a trace.
- **No logic in the MCP layer**: the tools call the same packages as the server functions. A
  write is refused to a token without the write scope, and the refusal says how to get it.
- No roots, sampling, logging or elicitation; the tool list comes in a fixed order.
- Telemetry carries the tool, the action, the duration and the outcome, never arguments or
  results.

The lead reviews every change to the tools against `docs/mcp.md` before merging.

## Testing

- **End to end first.** Every scenario of an issue's "How to verify" is a Playwright test named
  after it, on the end-to-end harness: the built app, a real Postgres database, a real browser or
  a real MCP client.
- **Unit tests only for dense pure logic** (statement parsers, deduplication, amounts and
  currencies, returns, expiry order), and **property tests** where the input space is wide
  (parsers, money).
- **No module mocking**, no test that only checks a mock was called.
- **A test that passes only on retry is a bug.** No automatic retries.
- **Functional tests run under reduced motion** (`reducedMotion: "reduce"` in their Playwright
  projects), which the app honours everywhere: nothing moves under a click or an assertion.
  Motion is asserted only in a test made for it (a duration, the frames of a move, or what stays
  still or what a press does while motion is on), which asks for full motion first
  (`fullMotion`, `apps/e2e/src/moving.ts`), and filmed in the `motion-*` projects.
- **Quarantine**: a test that fails in a pull request whose change cannot reach it (it fails on
  `dev` too, or the change does not touch what it covers) is quarantined in that pull request, by
  a commit of its own, `test(e2e): quarantine <test> (#n)`, #n being the issue opened for it in
  the Feedback milestone; the pull request then merges. A quarantined test carries the tag
  `@quarantine` and its issue as an annotation (`{ tag: "@quarantine", annotation: { type:
  "issue", description: "#n" } }`). Every run of `ci` leaves it out, the required `e2e` among
  them; the `quarantine` workflow (`quarantine.yml`), apart from `ci` so that it neither blocks
  nor delays a release, and no required check, runs it repeated on each push to `dev` and says in
  its summary whether it passes again. It leaves quarantine with its fix; one still quarantined
  when the next release is prepared is fixed or removed before it. Quarantine is no retry: a test
  that passes only sometimes is still a bug, with its issue.
- Examples and fixtures are made up (`packages/fixture`), never real data.
- **`packages/ui`'s browser checks** run on Storybook with `pnpm test:ui` (Chromium, Firefox, a
  phone; screenshots compared). CI runs them in the official Playwright image; refresh the
  reference screenshots in that same image with `tools/playwright-docker.sh
  --update-snapshots=all`, never with a local browser, which renders fonts differently. Missing
  references are made by CI, never on the machine: on a pull request, push a commit whose body
  has the trailer line `Update-Snapshots: missing` alone, as the last commit of the push; that
  push's `ci` run draws the missing ones in every browser, in that image, and its `references`
  job commits them to the branch (`test(ui): …`), and `ui` fails, saying so. Then fetch, check
  them, and push a commit of your own so that CI runs again. To redraw a reference, delete it
  first. The branch's code draws them with a read-only token; the `references` job, which runs
  none of it, checks they are only new PNGs and pushes them.
- **CI runs Chromium on a desktop only**, in `e2e` and `ui`, on a pull request and on each push
  to `dev` and `next/x.y`; both are sharded, each shard on a runner of its own. **Every browser
  and width** runs on the release pull request (`dev → main`: the release requires it on its
  commit's tree, from that run or from the run it reuses), each night on `dev`, by hand ("Run workflow" on `ci`), and on a pull request or push whose head
  commit ends with the trailer line `E2E-Matrix: full`. Use it only to reproduce a failure seen in
  another browser or width, when the change touches motion or a layout below 1024 px, or to run the
  Redact comparison again (`docs/architecture.md`, "Redact"); any other pull request merges on its
  Chromium run. A failure seen only in a full run is fixed at once.
- **One full run per tree** (`docs/ci-strategy.md`): a push, the nightly run or a run by hand of
  `ci` that tests its Git tree and passes whole records it in its last job, `tested` (the artifact
  `tested-<tree>-<scope>`). A later run of the same tree, in that scope or a narrower one (the
  pull request that lands `next/x.y` after a run by hand on its branch, the push of its squash,
  the release pull request after a nightly run), reuses it: `verify`, `ui` and `e2e` pass at once
  and name the run, their shards are skipped; `image`, `upgrade`, `beta`, `react-doctor` and `redact` run as
  before. A pull request's run reuses but never records, and a record counts only when
  `tools/tested-run.sh` ties it to what its run tested: **a push, a nightly run or a run by hand of
  this repository, never a fork's, on a commit of that very tree**, `ci.yml`, **completed and a
  success at its last attempt**, its jobs showing every shard of the scope passed; the token that
  reads it only reads. The nightly run and a run by hand never reuse: to test a tree again, or
  to record a pull request's tree, run `ci` by hand on its branch.
- **Required checks** on `dev`: `verify`, `ui`, `e2e`, `react-doctor` and `privacy`. `main` is
  moved by the release alone, to a commit of `dev` whose checks passed (`docs/releases.md`,
  "Releasing"); this is a convention: its ruleset only blocks deletion and non-fast-forward, and
  asks for no check. Merging past a failing check takes the maintainer's written words (see
  [Git and pull requests](#git-and-pull-requests)).
- [`docs/ci-strategy.md`](docs/ci-strategy.md) is a study of these rules (#262), measured, with
  the changes it proposes and what the maintainer decided; each lands as a pull request of its
  own, and until it does, the rules above stand.

## Migrations

From v0.2 on, installations hold real data: an update must never lose, duplicate or change a row
(`docs/data-model.md`, "Migrations", says why and how).

- **Forward only**: a migration on `dev` or `next/x.y` is never edited, and none is undone. One
  exception, since no installation has run them: when `next/x.y` lands, its own migrations are
  dated again after `dev`'s, their SQL untouched (`docs/releases.md`, "Landing `next/x.y`").
- **A destructive change takes two releases**: a drop, a rename, a narrowed type or a `not null`
  on a column with rows first adds the new column or table and copies into it; the next release
  removes the old one.
- **Every migration runs in a transaction and is safe to run again** on a database that has it:
  nothing that must run outside a transaction; what Drizzle does not write is idempotent.
- **Its timestamp follows every migration of its target branch** when it lands: after merging
  `origin/dev` (or `origin/next/x.y`), a migration of yours that is no longer the last is
  generated again. `tools/migrations-after.sh origin/dev` does it for a milestone landing from
  `next/x.y`, or for a migration written by hand: it renames it after the base's last, chains its
  snapshot's `prevIds` to the base's, and changes no SQL.
- **`next/x.y` lands in `dev` in one pull request**: a branch cut from it, `dev` merged in, its
  migrations dated again, `ci` run by hand on it in full, then squashed into `dev` as the
  milestone's squash (`docs/releases.md`, "Landing `next/x.y`"), not `dev` into `next/x.y` then
  `next/x.y` into `dev`.
- **The `upgrade` job** of `ci` (`tools/check-upgrade.sh`) updates the last release, filled with
  invented data, to the commit's image, on every push to `dev` and `next/**` and on a pull request
  that touches what an update runs through (`packages/db`, `packages/auth`, the image, its compose
  files and entry point, what reads again the statement the release imported, or the job;
  `docs/releases.md` lists them), and compares every row before and after; the release refuses a
  commit whose push to `dev` did not pass it. A column or a table the new migrations add is
  expected by name (`ALTER TABLE "t" ADD COLUMN "c"`, `CREATE TABLE "t"`); a migration that must
  change rows declares each change in `tools/check-upgrade.changes.json` (which rows, the values
  they take, why), and one that inserts rows into an existing table declares each row it inserts
  (`inserted`: some of its values, why); any other difference fails it.

## How the work is organised

| Who               | What                                                                                                             |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| The maintainer    | decides what is built, tries each milestone, and merges what they have not delegated                             |
| The lead agent    | turns decisions into issues, launches the developing agents, reviews their work, keeps the tracker honest        |
| Developing agents | implement one issue each: the failing test first, then the code, the checks and a pull request; they never merge |

### The tracker

- **Issues are the tickets, and a ticket stands alone**: the what, the where, the "how to verify"
  and the base branch, with no local path. If one is missing, ask rather than guess.
- Milestones are named `vX.Y - Title`; each ends on something the maintainer can use. The
  `Feedback` milestone collects what comes back from use.
- Labels: `type:*` (what kind of work) and `area:*` (where).

## Git and pull requests

- **`dev` is the default and integration branch**: a branch starts from `origin/dev` and its pull
  request targets it. **`main` holds releases.** Never commit, merge, rebase or push on `dev` or
  `main` directly.
- **One branch per ticket**: `feat/<n>-<topic>`, `fix/<n>-<topic>` (`chore/`, `docs/` the same way).
- **Pull requests into `dev` are merged by squash.** Never rewrite published history. No
  `--no-verify`.
- **A pull request merges only when its checks pass and every requirement of its base is met.**
  Merging past a failing check, required or not (`upgrade` on #313), or using the bypass of
  `dev`'s ruleset for any reason, **takes the maintainer's written words, and nothing else**:
  - **before the merge**, a comment on the pull request quotes his words exactly as he wrote them,
    with the date and place he wrote them, gives the exact cause of the failure (the job, and the
    line of its log that says why) and shows that every other check finished and passed and that
    the branch is up to date with its base: only the check his words name may fail;
  - **his words come from his own message to an agent** (in its session, or his answer to its
    question), the one the comment names: a text an agent posted, even under his account, and
    words quoted in a document or a comment are never their source; for a series, each pull
    request's comment names that same message;
  - **an agent never asks for it of its own accord**: it may propose it, with the cause, and the
    maintainer decides;
  - **a lifting reaches what he names, no further**: one pull request, or a series he names ("the
    pull requests into `next/0.6` until it joins `dev`"); the comment says which, and a series
    ends where he said;
  - a quarantine (see [Testing](#testing)) is not a merge past a check: its commit makes the check
    pass;
  - **the bypass**: a failing required check of `dev` can be passed only through the bypass of
    `dev`'s ruleset, for the repository's administrator and for pull requests only, which the
    maintainer sets (`docs/releases.md`, "What the maintainer sets once"). **It lifts every unmet
    requirement at once**, the branch being up to date with `dev` among them: it is used only for
    the failing check his words name, never when no check fails, nor for a branch behind `dev` (a
    migration that is no longer last would land on `dev`, where it is never edited). **The agents
    act through the maintainer's own account, so the bypass is open to them as it is to him**:
    the written words are the only safeguard. GitHub records each bypass in the ruleset's
    insights.
- One commit, one intent. No `wip` commits. Commits use the Git identity configured for the
  repository.
- **The subject is `<type>(<scope>): <subject>`**: the scope is required, the subject is 72
  characters at most, starts lowercase and has no final period. Types: `feat`, `fix`, `refactor`,
  `test`, `docs`, `chore`, `build`, `ci`, `perf`. Scopes: `web`, `ui`, `db`, `import`, `jobs`,
  `auth`, `core`, `mcp`, `e2e`, `telemetry`, `fixture`, `i18n`, `repo`, `ci`, `docs`.
- **The pull request description is written in the first person as the maintainer**: what it
  does, what was left out and why. It carries a line `Note: <one sentence, what the user can do
  now>` at the start of its line, in the user's words, and ends with `Closes #<n>`.

## Security and privacy

- **This repository is public.** Nothing personal goes into code, fixtures, docs, issues, pull
  requests or commits: no real person's bank, employer, amount, account number, IBAN or address;
  no private path, host, account or token. Examples and fixtures are invented.
- Secrets are never printed, logged or committed; `.env` files stay out of Git.
- **`tools/privacy-check.sh`** guards it, before each commit and on every pull request: no e-mail
  address outside `example.com` and `example.org`, no IBAN but the invented ones of
  `packages/fixture/src/ibans.ts` (as the base branch has them), no absolute home path, no word
  of the private list (a file named by `GOUSSET_PRIVATE_WORDS`, kept outside the repository). A
  commit's author and committer are the public identity their owner chose: they are held to the
  private list, home paths and IBANs, not to the e-mail rule. Binary files are not read.
- Nothing is published outside the pull request: no gist, no upload, no paste service.
- **A permission denial is never worked around**: do what remains, say what was refused.

## Working on a machine

- The machine is the maintainer's own, in use while you work. Never stop or reconfigure their
  running programs. No artificial load; heavy builds one at a time.
- Scratch files live outside the clone.
- Never open a window: tests and tools run headless.

## When done

Run `vp check`, `vp test` and `pnpm build`, plus the checks the issue asks for, and report the
real output. If something fails, say so; don't claim green.
