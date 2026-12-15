// Signing in to a connector that asks for it (MCP authorization: OAuth 2.1 with PKCE). The SDK does
// the protocol: it finds the server's authorization server, registers quirq chat there as a client
// (dynamic client registration), and makes the sign-in URL. This keeps what it needs between steps,
// sealed in the connector's row.
//
// The person signs in in a window of their own, on the server's site; it sends them back to
// /api/connectors/callback with a code, which the SDK trades for tokens. Tokens are refreshed when they
// run out; if that fails, the connector needs signing in to again.
import type { OAuthClientProvider, OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { randomBytes } from "node:crypto";
import { addSignIn, changeSecret, getConnector, readSecret } from "./store";

export class StoredOAuth implements OAuthClientProvider {
  /** Set when the SDK wants the person to sign in: where to send them. */
  signInUrl: URL | null = null;

  constructor(
    private userId: string,
    private id: string,
    private redirect: string,
  ) {}

  private secret() {
    const row = getConnector(this.userId, this.id);
    return row ? readSecret(row) : {};
  }

  get redirectUrl(): string {
    return this.redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "quirq chat",
      client_uri: "https://github.com/quirq-ai/chat",
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none", // a public client with PKCE: what MCP servers support most widely
    };
  }

  state(): string {
    const state = randomBytes(24).toString("base64url");
    addSignIn(state, this.userId, this.id, this.redirect);
    return state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const s = this.secret();
    // A registration is for one redirect URL: if the app is reached at another address, register again.
    return s.client && s.redirectUrl === this.redirect ? s.client : undefined;
  }

  saveClientInformation(client: OAuthClientInformationMixed): void {
    changeSecret(this.userId, this.id, (s) => ({ ...s, client, redirectUrl: this.redirect }));
  }

  tokens(): OAuthTokens | undefined {
    return this.secret().tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    changeSecret(this.userId, this.id, (s) => ({ ...s, tokens, verifier: undefined }));
  }

  redirectToAuthorization(url: URL): void {
    this.signInUrl = url;
  }

  saveCodeVerifier(verifier: string): void {
    changeSecret(this.userId, this.id, (s) => ({ ...s, verifier }));
  }

  codeVerifier(): string {
    const v = this.secret().verifier;
    if (!v) throw new Error("This sign-in has expired. Start it again.");
    return v;
  }

  saveDiscoveryState(discovery: OAuthDiscoveryState): void {
    changeSecret(this.userId, this.id, (s) => ({ ...s, discovery }));
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.secret().discovery;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    changeSecret(this.userId, this.id, (s) => {
      if (scope === "all") return { header: s.header };
      const next = { ...s };
      if (scope === "client") (next.client = undefined), (next.redirectUrl = undefined);
      if (scope === "tokens") next.tokens = undefined;
      if (scope === "verifier") next.verifier = undefined;
      if (scope === "discovery") next.discovery = undefined;
      return next;
    });
  }
}
