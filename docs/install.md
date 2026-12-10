# Installing Gousset

How to run Gousset on your own server, keep it up to date and back it up. It is written for the person who installs it. How releases are made is in [`releases.md`](releases.md). What Gousset does and why is in [`vision.md`](vision.md).

Every command below is run in the folder that holds `docker-compose.yml`, unless it says otherwise. Every address, name and e-mail in the examples is invented.

## What you need

- A machine that runs Docker with the Compose plugin (`docker compose version` must answer). Linux is what Gousset is tested on.
- Room for the database and the receipts users attach to lines (photos and PDFs). A few gigabytes is plenty to start.
- `curl` and `openssl`, to fetch the compose file and make the two secrets.
- For anything beyond your own machine: a name for the server and a reverse proxy that serves it over HTTPS (see [Serving it over HTTPS](#serving-it-over-https)).

## Install

```sh
mkdir gousset && cd gousset
curl -fsSLO https://raw.githubusercontent.com/KristenJestin/gousset/main/docker-compose.yml
mkdir -p secrets
openssl rand -base64 32 > secrets/postgres_password
openssl rand -base64 32 > secrets/better_auth_secret
docker compose up -d
```

`docker-compose.yml` starts three things, in this order:

1. **Postgres 18**, the database. It is published on no port of the machine.
2. **`migrate`**, which makes the database's tables and exits.
3. **The app**, which waits for `migrate` to have succeeded, on port 3001.

Both secrets are required. Without either file, Compose refuses to start, and nothing falls back to a default password. `postgres_password` is the database's password; `better_auth_secret` signs sign-ins. The app and `migrate` read the database password from the same file as Postgres, so there is one password to keep.

Check that it runs:

```sh
docker compose ps
curl -fsS http://localhost:3001/health
```

`/health` answers 200 only when the app can serve someone: its secret is read and the database answers. It needs no sign-in.

Then open `http://localhost:3001` in a browser.

## The first user

On a new installation, the first visit goes to a page that creates the first account. **That account is the administrator.** Until it exists, whoever reaches the app first makes it: create it right after installing, before you open the app to anyone else. Choose its e-mail and password with care: the administrator creates every other user.

Nobody else can sign themselves up. After the first account exists, the page is gone and visitors see the sign-in page.

The administrator, in Settings, Users:

- creates a user, who signs in with a temporary password and must choose their own at their first sign-in;
- resets a user's password the same way.

Each user has their own accounts and data. The administrator is a user like the others for data: they cannot read another user's rows.

The interface is in English and in French. It follows the browser until a language is chosen in Settings, General, "Language", on that device.

## Serving it over HTTPS

Gousset is meant to be served over HTTPS, behind a reverse proxy (Caddy, nginx, Traefik or any other) that holds the certificate and passes requests to port 3001.

**The port is published on every interface by default.** `docker-compose.yml` publishes `3001` on the machine's every address, so anyone who can reach the machine can reach the app, in plain HTTP, unless a firewall stops them. To publish it on the machine itself only, so that the reverse proxy is the one way in, put this in a `.env` file beside `docker-compose.yml`:

```sh
GOUSSET_PORT=127.0.0.1:3001
```

and run `docker compose up -d` again.

Tell the app its public address in the same `.env` file, with the address people type in their browser:

```sh
BETTER_AUTH_URL=https://gousset.example.com
```

It defaults to `http://localhost:3001`. A wrong address breaks sign-in and the MCP connection below.

## Connecting an AI agent (MCP)

Each user can reach their own data from an AI agent, such as Claude Code or claude.ai, over MCP at `<your address>/mcp`. The agent sees only that user's data. The tools and their rules are in [`mcp.md`](mcp.md).

- **It needs HTTPS**, or the machine's own address (`localhost`). Over plain HTTP on another address, Settings says MCP access is unavailable.
- **The administrator can turn it off** for the whole installation, in Settings, General, "MCP access".

To connect Claude Code:

```sh
claude mcp add --transport http gousset https://gousset.example.com/mcp
```

Then start `claude`, run `/mcp` and choose `gousset` to sign in. The agent's client opens your browser on Gousset: sign in if you are not, then choose what to allow, **read**, or **read and write**. Allow read only unless you want the agent to change your data for you. Other clients take the same address and ask for the same permission.

Each user sees the clients they allowed in Settings, General, and revokes one there. Revoking cuts it off at once. A change of password does the same for every client of that user.

Managing users has no MCP tool: only the browser does it. Attaching a receipt to a line is also done in the browser; an agent can read and delete receipts.

## Settings you may change

Variables, from the shell or a `.env` file beside `docker-compose.yml`. After a change, run `docker compose up -d` again.

| Variable                      | What                                                                 | Default                 |
| ----------------------------- | -------------------------------------------------------------------- | ----------------------- |
| `GOUSSET_VERSION`             | the image tag: `latest`, `beta`, or a version such as `1.0.0`        | `latest`                |
| `BETTER_AUTH_URL`             | the address the app is reached at                                    | `http://localhost:3001` |
| `GOUSSET_PORT`                | the port it is published on (`127.0.0.1:3001` for this machine only) | `3001`                  |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | a telemetry collector of yours                                       | unset: no telemetry     |
| `RECEIPT_MAX_MB`              | the largest receipt a user may attach, in megabytes                  | `50`                    |
| `RECEIPT_TYPES`               | the kinds a receipt may be, among `pdf,jpeg,png,heic`                | all four                |
| `RECEIPT_QUOTA_COUNT`         | how many receipts one user may keep                                  | `2000`                  |
| `RECEIPT_QUOTA_MB`            | how many megabytes of receipts one user may keep                     | `2000` (2 GB)           |

**Receipts** are files, not database rows. They are kept in the image's `/var/lib/gousset/receipts`, which `docker-compose.yml` mounts as the volume `gousset_receipts`. A dump of the database alone does not hold them: [back them up too](#backing-up). A file's kind is read from its first bytes, never from its name. A word of `RECEIPT_TYPES` that is none of the four stops the app at its start.

**The quotas** are per user, so that one user, or an agent that loops, cannot fill the volume the others share. Unset, empty or `0` takes the default, never "unlimited". Lowering a quota deletes nothing: a user over it keeps their receipts and attaches no more until they delete enough.

**Telemetry is off** unless you set `OTEL_EXPORTER_OTLP_ENDPOINT` to a collector of your own. The image also turns off the usage statistics of Varlock's command line, which reads its settings. Nothing else leaves your server but the prices below, and you can turn those off.

## Turning price fetching off

Once a day (05:17 UTC), Gousset fetches the last price of every security its users hold from Yahoo Finance. It is the one call the server makes to the outside. Yahoo's API is unofficial and may change; the tests never call it.

What leaves the server is an ISIN, or Yahoo's symbol for it, and nothing else: no account, quantity, amount, user, cookie or credential. Two requests, to `https://query2.finance.yahoo.com`, each with the headers `Accept: application/json` and `User-Agent: Mozilla/5.0 (compatible; Gousset)`:

- `GET /v1/finance/search?q=<ISIN>&quotesCount=1&newsCount=0&listsCount=0&enableFuzzyQuery=false`, once per ISIN, to find its symbol, which is kept (an ISIN with none is asked again a week later);
- `GET /v8/finance/chart/<symbol>?range=5d&interval=1d`, each day, for its last close.

**To turn it off**, the administrator opens Settings, General, "Prices", and switches fetching off. The job then asks nothing. Prices are entered by hand, which is possible for any security at any time.

## Updating

1. **Back up first** ([Backing up](#backing-up): a dump, the receipts' volume and `secrets/`).
2. Pull the new image and start it:

```sh
docker compose pull && docker compose up -d
```

`migrate` runs again before the app and brings the database up to date. It is safe to run again: what is applied is not applied twice.

Migrations only go forward. An update that went wrong is undone by restoring the dump you made in step 1 under the previous image ([Going back](#going-back)), never by running the previous image on the updated database.

To follow a fixed version rather than `latest`, set `GOUSSET_VERSION` in `.env`. `beta` is the last commit of development: not for data you care about.

If your installation is older than receipts, fetch `docker-compose.yml` again once before `up` (`curl -fsSLO …/docker-compose.yml`, as when installing, keeping your `.env`). It mounts the volume `receipts`. With the older file, receipts attached would be left in a volume no container uses after a `docker compose down`.

## Backing up

An installation is its database, its receipts' files and its two secrets. Back up all three, together, away from the machine.

Each user can also take their own data away from Settings, Data: an archive of JSON and CSV files, readable without Gousset. It does not replace a backup, and Gousset does not import it back. The administrator's backup is the whole installation: every user's data, passwords and connected MCP clients.

**The secrets.** Keep `secrets/` with every backup. `better_auth_secret` signs the sessions, and the keys the MCP connection signs its tokens with are encrypted by it: a database restored beside another secret keeps its users and passwords, but nobody's session or MCP client works until they sign in and connect again. `postgres_password` is the password of the database's owner (`gousset`).

**A dump of the database**, made while the app serves (it reads one consistent snapshot):

```sh
docker compose exec -T postgres pg_dump -U gousset -d gousset --format=custom > gousset-$(date +%F).dump
```

`-T` gives no terminal, so that the binary dump comes out whole. A dump holds the tables, their rows, the background jobs and the grants. It does not hold the database roles: `gousset_app` and `gousset_user` belong to the Postgres server, not to one database, and a restore makes them first.

**The receipts' files**, in the volume `gousset_receipts`, copied right after the dump, while the app serves, with Postgres's image, which is already there:

```sh
docker run --rm -v gousset_receipts:/data:ro -v "$PWD":/backup postgres:18.7 tar -czf /backup/gousset-receipts-$(date +%F).tgz -C /data .
```

A file is written whole before its row, so a copy made after the dump holds every receipt the dump names. A receipt attached in between is a file no row names, which an hourly sweep deletes once restored. This copy is not covered by an automated test.

## Restoring

Into an empty installation (a new machine, or a lost volume): the same `docker-compose.yml`, the same `secrets/`, and the `GOUSSET_VERSION` the dump was made with. Update afterwards, as always.

```sh
docker compose up -d postgres
docker compose run --rm migrate                  # makes the roles gousset_app and gousset_user
docker compose exec -T postgres dropdb -U gousset gousset
docker compose exec -T postgres createdb -U gousset gousset
docker compose exec -T postgres pg_restore -U gousset -d gousset --exit-on-error --single-transaction < gousset-2026-11-23.dump
```

Then put the receipts back into the volume, before the app starts:

```sh
docker run --rm -v gousset_receipts:/data -v "$PWD":/backup postgres:18.7 tar -xzf /backup/gousset-receipts-2026-11-23.tgz -C /data
docker compose up -d                             # migrate again (it lets gousset_app log in), then the app
```

`migrate` makes the roles on the new server. Then the database it filled gives way to an empty one, so that the dump comes in whole, in one transaction: a restore that fails leaves the database empty, never half restored. Restoring the dump without the receipts leaves every receipt's row without its file: its download answers that it no longer exists.

Over an installation that still has its volume, run `docker compose down` first. The same steps then replace its database, and every row in it, with the dump's.

The end-to-end test `apps/e2e/tests/backup.spec.ts` runs these `pg_dump` and `pg_restore` options against a database the migrations' roles already exist for, starts an app on it, signs a user in with their password and finds their export unchanged.

**A copy of the volume**, the other way: stop the installation, so that Postgres writes nothing during the copy, then copy the volume `gousset_postgres` with Postgres's image:

```sh
docker compose stop
docker run --rm -v gousset_postgres:/data:ro -v "$PWD":/backup postgres:18.7 tar -czf /backup/gousset-volume.tgz -C /data .
docker compose start
```

It restores into an empty volume of the same name (`tar -xzf … -C /data`, the installation stopped), on the same major version of Postgres only (18). A dump is the one that moves to a later Postgres. This copy is not covered by an automated test.

### Going back

An update that goes wrong is undone with the dump made just before it, under the image that made it. The previous image never runs on a database a later `migrate` changed: its code does not know the new columns and tables, and nothing removes them.

One line at a time, stopping at the first that fails. `<dump>` is the file of that dump, as `gousset-$(date +%F).dump` named it, and `<version>` the version it was made with:

```sh
test -s <dump> && echo found                     # the dump is there and not empty: go on only then
docker compose down                              # the app and migrate stop; the volume stays
echo GOUSSET_VERSION=<version> >> .env           # the previous image, as 0.1.1
docker compose up -d postgres
docker compose exec -T postgres dropdb -U gousset gousset
docker compose exec -T postgres createdb -U gousset gousset
docker compose exec -T postgres pg_restore -U gousset -d gousset --exit-on-error --single-transaction < <dump>
```

Only once `pg_restore` ended without an error, start the previous image's `migrate` (nothing to apply) and its app:

```sh
docker compose up -d
```

If `pg_restore` failed, the database is empty: do not start the app, which would offer the first-user page to whoever reaches it first. Mend what failed and run the last three lines again.

The roles are there already: the same server keeps them. What was written after the dump, under the new version, is lost with it. Take `GOUSSET_VERSION` out of `.env` to follow `latest` again once a fixed release is out. These are the restore's steps above, on a server that has its roles; the end-to-end test of the restore runs them, not this way back as a whole.

## Changing the database password

Postgres takes `secrets/postgres_password` when its volume is first made, and never reads it again. Changing the file alone leaves the database on the old password: `migrate` fails and `/health` answers 503. Change it in the database first, then in the file, then restart:

```sh
docker compose exec postgres psql -U gousset -d gousset -c "ALTER USER gousset PASSWORD 'the new one'"
# write the new one into secrets/postgres_password
docker compose up -d --force-recreate
```

`migrate` runs again first, and gives `gousset_app` the password derived from the new one.

To start over on a fresh volume instead, run `docker compose down --volumes`, which deletes all the data.

## The administrator forgot their password

The administrator resets any user's password but their own. If the administrator forgets it, whoever runs the installation gives them a temporary one from the server, in the running app's container:

```sh
docker compose exec web gousset recover-admin admin@example.com
```

The password becomes a temporary one, drawn at random and printed once in your terminal. The administrator must replace it with their own at the next sign-in, before anything else. Every session of theirs ends, and every MCP client they allowed loses its access. The old password no longer works.

The command is refused, changing nothing, for any e-mail but the administrator's, and then names the administrator's. It logs nothing: the temporary password stays in the terminal it was run from, and is kept nowhere but as a hash.

`gousset` is the image's entry point: called this way, it reads the database password from its secret as the app does, and logs in as the database's owner, like `migrate`. The code is `packages/auth/src/recover-admin.ts`.

Without Compose, `docker run --rm` the image with the same `DATABASE_URL` and password, and `recover-admin <e-mail>` as its command.

## Trying Gousset with invented data

To try Gousset before importing statements of your own, make the demonstration user from the running app's container:

```sh
docker compose exec web gousset demo            # a password is drawn and printed once
docker compose exec web gousset demo my-password # or one of your choice (8 to 128 characters)
```

It makes the user `demo@example.com`, an ordinary user (not the administrator) who signs in at once with that password, filled with invented data: four accounts and their lines for the last six months, categories, transfers, merchants and a PEA's investments. The code is `packages/auth/src/demo.ts`; the data is `packages/fixture`'s, the same `pnpm db:seed` gives in development.

It is safe to run again: a demonstration user who has accounts is left as they are, with a message, and no row changes; one without accounts (a run cut short, or their data deleted) is filled, their password unchanged. A password drawn is printed once and kept nowhere but as its hash; one given as an argument is not printed, but stays in the shell's history. Deleting the demonstration user from Settings, Users removes their data as for any user, and the command can then make it again.

Without Compose, `docker run --rm` the image with the same `DATABASE_URL` and password, and `demo` as its command. User administration has no MCP tool ([`mcp.md`](mcp.md)), so this has none.

## Good to know

**The database's roles** are made by the migrations, not by hand. Postgres's image makes its user `gousset` (`POSTGRES_USER`), a superuser, which owns the tables and runs `migrate`. The migrations make `gousset_app`, the role the app logs in with, and `gousset_user`, which a user's transaction acts as. `migrate` gives `gousset_app` a password derived from `gousset`'s, and the app derives the same one from the URL it is given: the installation keeps one secret. The app never logs in as the owner.

**A database of your own** works the same way when `DATABASE_URL` names a superuser. A role that is none needs the right to create and grant these roles and to take on `gousset_app` (this is not tested). The owner's password is read from `DATABASE_URL` (or `DATABASE_PASSWORD`) only, never from `PGPASSWORD` or a password file. Roles belong to the whole Postgres server, so **one server holds one Gousset**: two installations on one server, each with its own owner, would each give `gousset_app` a password of their own and lock the other out.

**Secrets come from files.** For each variable `<NAME>_FILE`, the image reads the file it names into `<NAME>`, as Compose's `secrets:` provide them; setting both is refused. `DATABASE_PASSWORD`, when set, goes into `DATABASE_URL` percent-encoded, so any password works, `/` and `#` included.

**An installation made before the app had a role of its own** needs nothing more than an update: its next `migrate` makes `gousset_app` and lets it log in, with the same `docker-compose.yml` and the same secret.

**In a clone of the repository**, `docker compose up --build` builds the image instead of pulling it. The database of development is another file, `docker-compose.dev.yml` (`pnpm db:start`), with its own project and volume, so that it never shares a database, nor a password, with an installation.

**The image** carries the licences of the software it includes, in `/app/THIRD-PARTY-NOTICES.txt`.
