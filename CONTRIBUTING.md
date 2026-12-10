# Contributing to Gousset

Thank you for wanting to help. This page is short on purpose. [`AGENTS.md`](AGENTS.md) is the
contract for people and agents alike, and it holds the detail: read it before you start.

## Before you write code

Read [`docs/`](docs/): [`vision.md`](docs/vision.md) says what Gousset is and for whom,
[`architecture.md`](docs/architecture.md) the stack and how it is checked,
[`design.md`](docs/design.md) the look and the motion, [`mcp.md`](docs/mcp.md) the MCP server and
[`data-model.md`](docs/data-model.md) the tables. They are the specification.

## Issues first

Work starts from an issue. A ticket stands alone: what to do, where, how to verify it, and the
base branch. If you have an idea, open an issue and talk about it before you write it. If a ticket
leaves something out, ask rather than guess.

## Set up

```
pnpm install
pnpm hooks:setup     # once per clone: the Git hooks
pnpm db:start        # Postgres 18 in Docker
pnpm db:migrate
pnpm dev             # the app on http://localhost:3001
```

`vp check` formats, lints and type checks. `vp test` runs the unit tests. `pnpm build` builds
everything. Run all three before you open a pull request. The whole list of commands is in
[`AGENTS.md`](AGENTS.md#commands).

## Branches, commits and pull requests

- Start from `origin/dev`, never from `main`. One branch per issue: `feat/<n>-<topic>`,
  `fix/<n>-<topic>`, `chore/<n>-<topic>` or `docs/<n>-<topic>`.
- A commit subject is `<type>(<scope>): <subject>`: the scope is required, the subject is 72
  characters at most, starts lowercase and has no final period. One commit, one intent. The types
  and scopes are listed in [`AGENTS.md`](AGENTS.md#git-and-pull-requests).
- Open the pull request into `dev`. It is merged by squash, so the title is the commit's subject.
  Fill in [the template](.github/pull_request_template.md): what it does, what you left out and
  why, a `Note:` line, and `Closes #<n>`.
- Never push to `dev` or `main`. Never use `--no-verify`.

## Tests

- **The failing test first.** Write the test, see it fail, then make it pass. A bug gets a test
  that reproduces it, then the fix.
- **End to end first.** Each scenario of an issue's "How to verify" is a Playwright test, run on
  the built app with a real database. Unit tests are for dense pure logic only. No module
  mocking.
- **You do not need every browser on your machine.** CI runs them. See
  [`AGENTS.md`](AGENTS.md#testing).

## A feature ships with its MCP tool

Everything you can do in the browser can be done by an AI agent through the MCP server, in the
same pull request. The two exceptions (administering users, attaching a receipt) and the rules for
a tool are in [`AGENTS.md`](AGENTS.md#mcp) and [`docs/mcp.md`](docs/mcp.md).

## Code

Everything is written in English. The server goes through Effect, the interface through
components from `packages/ui`, and the lint rules are errors: fix the code, not the rule. See
[`AGENTS.md`](AGENTS.md#code-style) and [`AGENTS.md`](AGENTS.md#lint).

## Nothing personal

This repository is public. Put no real data in code, fixtures, docs, issues, pull requests or
commits: no real bank, employer, amount, account number, IBAN, address, e-mail address, path or
token. Examples are invented (`packages/fixture`). [`tools/privacy-check.sh`](tools/privacy-check.sh)
checks it before each commit and on every pull request.

## Reporting a vulnerability

Do not open a public issue. Follow [`SECURITY.md`](SECURITY.md).

## Licence

Gousset is under the AGPL-3.0 ([`LICENSE`](LICENSE)). What you contribute is under it too.
