# Gousset

Gousset answers "where did my money go?" from your bank statements, month by month, and follows
your investments. It is open source (AGPL-3.0) and self-hosted: one installation serves several
users, and nobody's bank credentials are handed to anyone.

## What it does

- **Imports your statements**: you download them from your bank and give them to Gousset (OFX, QFX,
  QIF, CAMT.053, MT940 or CSV). Lines already imported are not imported twice, and an import can
  be undone.
- **A review, month by month**: Gousset proposes a merchant and a category for each line; you
  accept or correct, and every correction can become a rule. Then you read the month: what came
  in, what was spent, what was set aside, what is left.
- **Merchants, categories and subjects**: who was paid, what kind of expense it was, and what the
  money was for (a trip, a car), with receipts attached to lines.
- **Planned payments**: a salary or a bill known in advance, and what is still to come this month.
- **Investments**: positions, operations, value at the latest price, what you put in and what it
  earned.
- **Several users** on one installation, each with their own data, in English or in French.
- **An AI agent can use it too**: Gousset serves [MCP](docs/mcp.md), so Claude Code or another
  client can read, and with your leave change, your own data.

It is for people who host their own tools and want to understand their personal finances,
opening it about once a month. [`docs/vision.md`](docs/vision.md) says what it is for and the
principles it follows. No bank credentials are ever asked for: data comes in through files.

## Quick start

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

## Prices

Once a day, Gousset fetches the last price of every security its users hold from Yahoo Finance,
the one call it makes out of the server. Only an ISIN or Yahoo's symbol for it leaves, nothing
else. The administrator can turn it off, and prices are then entered by hand
([`docs/install.md`](docs/install.md#turning-price-fetching-off)).

## Develop

Node.js 24 and pnpm 12.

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

## Contributing

How to work in this repository, for people and agents alike, is in [`AGENTS.md`](AGENTS.md).

[`CONTRIBUTING.md`](CONTRIBUTING.md) says how to propose a change. To report a vulnerability, follow
[`SECURITY.md`](SECURITY.md): privately, never in a public issue.

## Licence

[AGPL-3.0-only](LICENSE).

The image carries the licences of the software it includes, with their texts, in
`/app/THIRD-PARTY-NOTICES.txt`. It is made at build time from the production dependencies
(`tools/write-licence-notices.ts`), which the build refuses if one has no recognised licence.
