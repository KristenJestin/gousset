# Gousset

Gousset answers "where did my money go?" from your bank statements, month by month, and follows
your investments. It is open source (AGPL-3.0) and self-hosted: one installation serves several
users, and nobody's bank credentials are handed to anyone.

**Nothing works yet.** The repository holds the documents that describe what will be built
([`docs/`](docs/)) and the empty project they will be built in.

## Install

With Docker Compose: `docker-compose.yml`, its secrets and its variables are described in
[`docs/releases.md`](docs/releases.md), "Installing", with how versions, betas and releases are
made.

## Prices

Once a day (05:17 UTC), Gousset fetches the last price of every security its users hold from
Yahoo Finance, the one call it makes out of the server. Yahoo's API is unofficial and may change;
the tests never call it. What leaves the server is an ISIN or Yahoo's symbol for it, and nothing
else: no account, quantity, amount, user, cookie or credential. Two requests, to
`https://query2.finance.yahoo.com`, each with the headers `Accept: application/json` and
`User-Agent: Mozilla/5.0 (compatible; Gousset)`:

- `GET /v1/finance/search?q=<ISIN>&quotesCount=1&newsCount=0&listsCount=0&enableFuzzyQuery=false`,
  once per ISIN, to find its symbol, which is kept (an ISIN with none is asked again a week later);
- `GET /v8/finance/chart/<symbol>?range=5d&interval=1d`, each day, for its last close.

The administrator turns fetching off in the settings: the job then asks nothing, and prices are
entered by hand, which is possible for any security at any time.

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
([`docs/releases.md`](docs/releases.md), "Installing").

The database of development moved to `docker-compose.dev.yml` (project `gousset-dev`). If you ran
`pnpm db:start` before, its old container still holds port 5432: remove it with
`docker rm --force gousset-postgres` (its volume `gousset_gousset_postgres_data` stays). The new one starts empty: `pnpm db:migrate` fills its schema; to keep old data, dump it from
the old container before removing it (`docker exec gousset-postgres pg_dump -U postgres gousset`)
and load it into the new one.

`vp check`, `vp test` and `pnpm build` are the checks. How to work in this repository, for
people and agents alike, is in [`AGENTS.md`](AGENTS.md).

## Licence

[AGPL-3.0-only](LICENSE).

The image carries the licences of the software it includes, with their texts, in
`/app/THIRD-PARTY-NOTICES.txt`. It is made at build time from the production dependencies
(`tools/write-licence-notices.ts`), which the build refuses if one has no recognised licence.
