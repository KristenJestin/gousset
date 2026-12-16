import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import type {
  OAuthClientMetadata,
  OAuthClientProvider,
  OAuthDiscoveryState,
  StoredOAuthClientInformation,
  StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { TEST_CLIENT_ID, TEST_REDIRECT_URL } from "./oauth-client";

/**
 * An OAuth client held in memory for one test. The authorization step happens in a signed-in
 * page, as a person would do it from their MCP client.
 */
class BrowserOAuthClient implements OAuthClientProvider {
  readonly redirectUrl = TEST_REDIRECT_URL;
  readonly clientMetadataUrl: string | undefined;
  authorizationUrl: URL | undefined;
  #scope: string;
  #information: StoredOAuthClientInformation | undefined;
  #tokens: StoredOAuthTokens | undefined;
  #codeVerifier: string | undefined;
  #discovery: OAuthDiscoveryState | undefined;

  constructor(scope: string, clientMetadataUrl: string | undefined, clientId: string | undefined) {
    this.#scope = scope;
    this.clientMetadataUrl = clientMetadataUrl;
    this.#information = clientId === undefined ? undefined : { client_id: clientId };
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Gousset end-to-end tests",
      redirect_uris: [TEST_REDIRECT_URL],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: this.#scope,
    };
  }

  clientInformation() {
    return this.#information;
  }

  saveClientInformation(information: StoredOAuthClientInformation) {
    this.#information = information;
  }

  tokens() {
    return this.#tokens;
  }

  saveTokens(tokens: StoredOAuthTokens) {
    this.#tokens = tokens;
  }

  redirectToAuthorization(authorizationUrl: URL) {
    this.authorizationUrl = authorizationUrl;
  }

  saveCodeVerifier(codeVerifier: string) {
    this.#codeVerifier = codeVerifier;
  }

  codeVerifier() {
    if (this.#codeVerifier === undefined) {
      throw new Error("No authorization was started.");
    }

    return this.#codeVerifier;
  }

  // Kept so that the client checks the code comes back from the authorization server it found.
  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.#discovery = state;
  }

  discoveryState() {
    return this.#discovery;
  }
}

/**
 * Waits until the consent page the browser was sent to works. The authorization's redirect loads
 * it, and `goto` returns at its load event, which can come before the page hydrates: a click until
 * then does nothing and is lost (#97), and the code never comes back (#179). Every button of the
 * page hydrates at once, so Deny, on every consent, says it for all of them.
 */
export async function untilConsentWorks(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Deny" })).toHaveAttribute("data-hydrated");
}

/** The two protocol revisions Gousset serves (docs/mcp.md, "The door"). */
export type Revision = "2025-11-25" | "2026-07-28";

export type McpConnection = {
  /** The app's address; the MCP door is its `/mcp`. */
  baseURL: string;
  /** A page signed in as the user who authorizes the client. */
  page: Page;
  /** What the user does on the consent page, once the browser is on it. */
  consent: (page: Page) => Promise<void>;
  /** `read`, or `read write` (docs/mcp.md, "Authorization and scopes"). */
  scope: string;
  /** The client's metadata document (CIMD), when the server identifies clients by it. */
  clientMetadataUrl?: string;
  /** A client the server already knows; the harness's own by default (`registerTestClient`). */
  clientId?: string;
  /** The protocol revision the client speaks; 2025-11-25 (`initialize`) by default. */
  revision?: Revision;
  /**
   * Headers every request to `/mcp` carries: the day cookie of `fixDay`, for a scene whose server
   * reads a fixed day (the README's agent transcript, #585). None by default.
   */
  headers?: Readonly<Record<string, string>>;
};

/** A connected client, and the tokens its authorization gave it. */
export type McpSession = {
  client: Client;
  tokens: () => StoredOAuthTokens | undefined;
  /** Another client on the same authorization, speaking another revision. */
  connectAgain: (revision: Revision) => Promise<Client>;
};

function connectedClient(revision: Revision) {
  return new Client(
    { name: "gousset-e2e", version: "0.0.0" },
    revision === "2026-07-28" ? { versionNegotiation: { mode: { pin: revision } } } : {},
  );
}

/**
 * Connects the official MCP client to `/mcp` through the real OAuth flow: the server answers 401,
 * the client finds the authorization server from the protected resource metadata, the signed-in
 * page goes through consent, and the code comes back to the client, which exchanges it for a
 * token bound to `/mcp`.
 */
export async function connectMcp(connection: McpConnection): Promise<McpSession> {
  const endpoint = new URL("/mcp", connection.baseURL);
  const revision = connection.revision ?? "2025-11-25";

  const provider = new BrowserOAuthClient(
    connection.scope,
    connection.clientMetadataUrl,
    connection.clientMetadataUrl === undefined
      ? (connection.clientId ?? TEST_CLIENT_ID)
      : undefined,
  );

  const extra = Object.entries(connection.headers ?? {});

  // The headers go to `/mcp` alone: the authorization server refuses a cookie with no Origin.
  const fetchWithHeaders = async (url: string | URL, init?: RequestInit) => {
    if (extra.length === 0 || new URL(url).pathname !== endpoint.pathname) {
      return fetch(url, init);
    }

    const headers = new Headers(init?.headers);

    for (const [name, value] of extra) {
      headers.set(name, value);
    }

    return fetch(url, { ...init, headers });
  };

  const connectAgain = async (again: Revision) => {
    const client = connectedClient(again);

    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        authProvider: provider,
        fetch: fetchWithHeaders,
      }),
    );

    return client;
  };

  const first = new StreamableHTTPClientTransport(endpoint, {
    authProvider: provider,
    fetch: fetchWithHeaders,
  });

  try {
    const client = connectedClient(revision);

    await client.connect(first);

    return { client, tokens: () => provider.tokens(), connectAgain };
  } catch (error) {
    if (!(error instanceof UnauthorizedError) || provider.authorizationUrl === undefined) {
      throw error;
    }
  }

  const callback = new Promise<URL>((resolve) => {
    void connection.page.route(`${TEST_REDIRECT_URL}**`, async (route) => {
      resolve(new URL(route.request().url()));
      // What a client's own page would say; the harness checks the screen a test ends on.
      await route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><title>Connected</title><main><h1>Connected</h1></main></html>',
      });
    });
  });

  await connection.page.goto(provider.authorizationUrl.toString());
  await untilConsentWorks(connection.page);
  await connection.consent(connection.page);

  const returned = (await callback).searchParams;

  // The request is caught before its navigation ends: the page is left only once it is on the
  // callback, or the test's next navigation would be cut by this one.
  await connection.page.waitForURL(`${TEST_REDIRECT_URL}**`);

  if (returned.get("code") === null) {
    throw new Error(`The authorization came back without a code: ${returned.toString()}`);
  }

  // The whole answer, so that the client checks its issuer (RFC 9207) as well as its code.
  await first.finishAuth(returned);

  return { client: await connectAgain(revision), tokens: () => provider.tokens(), connectAgain };
}
