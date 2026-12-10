# Security policy

## Supported versions

Only the latest release is supported, before 1.0 and after. If you find a problem in an older
version, update first, then check that it is still there.

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a vulnerability.**

Report it in private through GitHub:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Say what you found, where, and how to reproduce it. Use invented data, never real data.

## What to expect

- An acknowledgement of your report.
- A fix in a patch release, once the problem is understood.
- Credit in the release notes if you want it. Tell us how you want to be named.

Gousset is maintained by one person, so no delay is promised. Please keep the report private until
the fix is released.

## Scope

In scope:

- the app: its pages, server functions, API and background jobs;
- the MCP door (`/mcp`) and its OAuth;
- the container image and [`docker-compose.yml`](docker-compose.yml).

Out of scope:

- an installation's own reverse proxy, TLS setup and host;
- a problem that needs access to the server or the database first.

How an installation is set up is in [`docs/releases.md`](docs/releases.md).
