<div align="center">

<img src="brand/png/social-preview.png" alt="Gousset: where did my money go? The month's four totals over a balance curve, and the spending by category with its benchmark" width="100%">

[![Latest release](https://img.shields.io/github/v/release/KristenJestin/gousset)](https://github.com/KristenJestin/gousset/releases/latest)
[![Licence: AGPL-3.0](https://img.shields.io/github/license/KristenJestin/gousset)](LICENSE)
[![CI of dev](https://github.com/KristenJestin/gousset/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/KristenJestin/gousset/actions/workflows/ci.yml?query=branch%3Adev)

</div>

## What it is

A self-hosted app that answers "where did my money go?" from your bank statements, month by month,
and follows your investments.

You download a statement from each bank and give it to Gousset. It reads the lines, proposes a
merchant and a category for each, and you accept or correct. Then you read the month: what came
in, what was spent, what was set aside, what is left. It is for people who host their own tools
and want to understand their personal finances, opening it about once a month. It is open source
(AGPL-3.0), and four principles shape it:

- **Data comes in through files, never through bank credentials.** Nobody's bank login is handed to
  anyone: you import what your bank lets you download. What the project is for and what it
  follows: [`docs/vision.md`](docs/vision.md).
- **One installation, several users, each one's data apart.** Each user has their own accounts,
  in English or in French, and the database keeps their rows from one another. How:
  [`docs/data-model.md`](docs/data-model.md).
- **An AI agent can use it too.** Gousset serves MCP, so Claude Code or another client can read,
  and with your leave change, your own data. What its tools do: [`docs/mcp.md`](docs/mcp.md).
- **The month is the unit, and it is reviewed.** Every figure is read by month, after a review of
  what Gousset was not sure of, and every correction can become a rule. The review is the home
  page: [`docs/vision.md`](docs/vision.md#the-monthly-review).

## How it works

```mermaid
flowchart LR
    bank([Your bank]) -- "statement files you download" --> intake[Import]
    subgraph app [Gousset, on your server]
        intake -- "new lines only" --> review[Review]
        review -- "merchants, categories, rules" --> month[The month]
    end
    you([You, in the browser]) -- "import, review, read" --> app
    agent([An AI agent]) -- "reads, and with leave writes, over MCP" --> app
    app --> db[(PostgreSQL)]
    db -- "pg_dump" --> backups[Your backups]
```

1. **You import your statements.** Download one from each bank (OFX, QFX, QIF, CAMT.053, MT940 or
   CSV) and give them to Gousset. Lines already imported are not imported twice, and an import can
   be undone.
2. **You review the month.** Gousset proposes a merchant and a category for each line; you accept or
   correct, and every correction can become a rule, so the next month asks less.
3. **You read the month.** What came in, what was spent, what was set aside and what is left, each
   category against its usual amount, and your investments next to them.
4. **An agent can do the same over MCP.** From Claude Code or another client, it reads your data,
   and changes it only with the write leave you gave it.
5. **Everything is in your PostgreSQL**, on your server, and in your backups
   ([`docs/install.md`](docs/install.md#backing-up)).

## What it does

**The month** is the home page: what came in, what was spent, what was set aside, what is left,
and each category against its usual amount.

![The month: what came in, what was spent, what was set aside and what is left, and each category against its usual amount](docs/images/month.png)

**It imports your statements.** You download them from your bank and give them to Gousset (OFX, QFX,
QIF, CAMT.053, MT940 or CSV). Lines already imported are not imported twice, and an import can be
undone.

![An import's result: the current account's statement, two new lines and the rest already known](docs/images/import.png)

**A review, month by month.** Gousset proposes a merchant and a category for each line; you accept
or correct, and every correction can become a rule. Then you read the month.

![The review: the lines Gousset was not sure of, one open with its proposal](docs/images/review.png)

**Merchants, categories and subjects.** Who was paid, what kind of expense it was, and what the
money was for (a trip, a car), with receipts attached to lines. An expense is not a bank line:
groceries paid partly with the meal voucher card and the rest by bank card are one expense.

![One expense paid on two accounts: the meal voucher card's part and the bank card's, counted once](docs/images/expense.png)

**Planned payments.** A salary or a bill known in advance, and what is still to come this month.

**Investments.** Positions, operations, value at the latest price, what you put in and what it
earned.

![A PEA: its value at the latest prices, what was put in, the gain, and its positions](docs/images/investments.png)

**Prices.** Once a day, Gousset fetches the last price of every security its users hold from Yahoo
Finance, the one call it makes out of the server. Only an ISIN or Yahoo's symbol for it leaves,
nothing else. The administrator can turn it off, and prices are then entered by hand
([`docs/install.md`](docs/install.md#turning-price-fetching-off)).

**Several users** on one installation, each with their own data, in English or in French.

**An AI agent can use it too.** Gousset serves [MCP](docs/mcp.md), so Claude Code or another
client can read, and with your leave change, your own data.

The screenshots show the real app filled with invented data, the demonstration user's
([Trying Gousset with invented data](docs/install.md#trying-gousset-with-invented-data)).
`tools/readme-captures/run.sh` makes them again, headless, on a throwaway database: the comment at
its top says what it needs.

## Installing

You need Docker with the Compose plugin.

```sh
mkdir gousset && cd gousset
curl -fsSLO https://raw.githubusercontent.com/KristenJestin/gousset/main/docker-compose.yml
mkdir -p secrets
openssl rand -base64 32 > secrets/postgres_password
openssl rand -base64 32 > secrets/better_auth_secret
docker compose up -d
```

Open <http://localhost:3001>: the first account you create is the administrator's.

[`docs/install.md`](docs/install.md) is the whole guide: serving it over HTTPS, connecting an AI
agent, updating, backing up and restoring.

## Documentation

- [`docs/vision.md`](docs/vision.md): what Gousset is for, the principles it follows and its words.
  Start here.
- [`docs/install.md`](docs/install.md): installing, updating, backing up and restoring.
- [`docs/mcp.md`](docs/mcp.md): the MCP server and its tools.
- [`docs/architecture.md`](docs/architecture.md): the stack, data loading, quality, telemetry and
  jobs.
- [`docs/data-model.md`](docs/data-model.md): the tables, money, dates and each user's rows kept
  apart.
- [`docs/design.md`](docs/design.md): the look and the motion.
- [`docs/releases.md`](docs/releases.md): how versions, betas and releases are made.
- [`AGENTS.md`](AGENTS.md): how to work in this repository, for people and agents alike.

## Contributing

[`AGENTS.md`](AGENTS.md) says how the repository works, for people and for coding agents.
[`CONTRIBUTING.md`](CONTRIBUTING.md) says how to propose a change. To report a vulnerability,
follow [`SECURITY.md`](SECURITY.md): privately, never in a public issue.

To run it from a clone you need Node.js 24 and pnpm 12.

```sh
pnpm install
pnpm db:start   # Postgres 18 in Docker
pnpm db:migrate # its schema and the app's role, as an installation gets them
pnpm dev        # http://localhost:3001; sign up
pnpm db:seed    # the made-up accounts and lines for every user who has none
```

The database of development (`docker-compose.dev.yml`) listens on this machine only. To run the
whole stack from the clone with `pnpm docker:up`, make its two secret files first
([`docs/install.md`](docs/install.md)).

The database of development moved to `docker-compose.dev.yml` (project `gousset-dev`). If you ran
`pnpm db:start` before, its old container still holds port 5432: remove it with
`docker rm --force gousset-postgres` (its volume `gousset_gousset_postgres_data` stays). The new one starts empty: `pnpm db:migrate` fills its schema; to keep old data, dump it from
the old container before removing it (`docker exec gousset-postgres pg_dump -U postgres gousset`)
and load it into the new one.

`vp check`, `vp test` and `pnpm build` are the checks. How versions, betas and releases are made
is in [`docs/releases.md`](docs/releases.md).

## Licence

[AGPL-3.0-only](LICENSE).

The image carries the licences of the software it includes, with their texts, in
`/app/THIRD-PARTY-NOTICES.txt`. It is made at build time from the production dependencies
(`tools/write-licence-notices.ts`), which the build refuses if one has no recognised licence.
