import {
  createIgnoredForwardWarning,
  createSignInLimits,
  guardAttempt,
  resolveClientAddress,
  signInEmailOf,
  withClientAddress,
} from "@gousset/auth";
import { createFileRoute } from "@tanstack/react-router";
import { getRequestIP } from "@tanstack/react-start/server";
import { Effect, Option, Schema } from "effect";

import { forgetUnallowedClients } from "@gousset/auth/mcp-door";
import { createRequestLimit } from "@gousset/auth/mcp-guards";

import { ENV } from "../../../env.server";
import { isDoorOpen, notFound } from "../../../lib/mcp-door";
import { auth, db } from "../../../services";

/**
 * The reverse proxies the app was started behind. The environment is passed whole: written
 * `ENV.TRUSTED_PROXIES`, a public variable is replaced by its build-time value (`security.ts` says
 * the same), and the list stayed empty whatever the installation set (#245).
 */
function trustedProxiesOf(env: { readonly TRUSTED_PROXIES?: string }): ReadonlyArray<string> {
  return (env.TRUSTED_PROXIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

const trustedProxies = trustedProxiesOf(ENV);

const shouldWarnIgnoredForward = createIgnoredForwardWarning();

/** Attempts at a password, signing in or changing it, counted in this process. */
const passwordAttempts = createSignInLimits();

/**
 * The authorization requests one address may make in a minute, as the app was started with. The
 * environment is passed whole: written `ENV.MCP_AUTHORIZE_PER_MINUTE`, a public variable is
 * replaced by its build-time value (`security.ts` says the same), and the limit stayed 30 whatever
 * the app was given (#244).
 */
function authorizePerMinute(env: { readonly MCP_AUTHORIZE_PER_MINUTE?: number }): number {
  return env.MCP_AUTHORIZE_PER_MINUTE ?? 30;
}

const AUTHORIZE_PATH = "/api/auth/oauth2/authorize";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Authorization requests per client address: each may make the server fetch a client's metadata
 * document and write a client, before anyone signs in. A person connecting agents makes a few;
 * MCP_AUTHORIZE_PER_MINUTE raises it where many clients share one address (the end-to-end tests).
 */
const authorizeRequests = createRequestLimit(authorizePerMinute(ENV), MINUTE);

let lastClientCleanup = 0;

/**
 * Forgets, at most once an hour, the clients that came by their metadata document a day ago or
 * more and that nobody allowed: anyone can make one exist by starting an authorization.
 */
async function forgetUnallowedClientsNow(now: number) {
  if (now - lastClientCleanup < HOUR) {
    return;
  }

  lastClientCleanup = now;
  await forgetUnallowedClients(db, new Date(now - 24 * HOUR));
}

const refusalCodeOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ code: Schema.String })),
);

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** A wrong current password, as better-auth answers it on /change-password. */
async function isWrongCurrentPassword(response: Response) {
  if (response.status !== 400) {
    return false;
  }

  const refusal = refusalCodeOf(await response.clone().text());

  return Option.isSome(refusal) && refusal.value.code === "INVALID_PASSWORD";
}

/**
 * better-auth, given the client's address as the app resolved it from the connection. Signing in
 * and changing a password go through the attempt limits, keyed on the e-mail tried or on the
 * signed-in user.
 */
async function handle(request: Request) {
  const forwardedFor = request.headers.get("x-forwarded-for");

  if (shouldWarnIgnoredForward(forwardedFor, trustedProxies)) {
    Effect.runSync(
      Effect.logWarning(
        "A request carries X-Forwarded-For, but TRUSTED_PROXIES is empty: it is ignored, and failed sign-ins are counted against the connection's address. Behind a reverse proxy, set TRUSTED_PROXIES to its address.",
      ),
    );
  }

  const address = resolveClientAddress(getRequestIP(), forwardedFor, trustedProxies);
  const authRequest = await withClientAddress(request, address);
  const path = new URL(request.url).pathname;

  // The OAuth endpoints exist for the MCP door only: they close with it.
  if (path.startsWith("/api/auth/oauth2/") && !(await isDoorOpen())) {
    return notFound();
  }

  if (path === AUTHORIZE_PATH) {
    // better-auth also takes the parameters from a form POST; the guards of `hooks.before` read
    // the query, and no MCP client posts here, so only a GET is answered.
    if (request.method !== "GET") {
      return new Response("Authorize with a GET request.", {
        status: 405,
        headers: { Allow: "GET" },
      });
    }

    const now = Date.now();

    // An address the app could not read counts with every other one like it.
    if (!authorizeRequests.admit(address ?? "unknown", now)) {
      return new Response("Too many authorization requests: try again in a minute.", {
        status: 429,
        headers: { "Retry-After": "60" },
      });
    }

    await forgetUnallowedClientsNow(now);
  }

  const run = () => auth.handler(authRequest);
  const attempt = { address, now: Date.now, sleep };

  // Every sign-in goes through the limit: a body whose e-mail cannot be read never runs.
  if (request.method === "POST" && path === "/api/auth/sign-in/email") {
    const body = await signInEmailOf(authRequest);

    if ("refused" in body) {
      return body.refused;
    }

    return guardAttempt(passwordAttempts, { ...attempt, account: body.email }, run, (r) =>
      Promise.resolve(r.status === 401),
    );
  }

  if (request.method === "POST" && path === "/api/auth/change-password") {
    const session = await auth.api.getSession({ headers: authRequest.headers });

    if (session) {
      return guardAttempt(
        passwordAttempts,
        { ...attempt, account: `user:${session.user.id}` },
        run,
        isWrongCurrentPassword,
      );
    }
  }

  return run();
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
