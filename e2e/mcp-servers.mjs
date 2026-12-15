// Small MCP servers for the connectors end-to-end test, all on 127.0.0.1 (run the app with
// MCP_UNSAFE_ALLOW_ORIGINS set to them, or it refuses them as not on the public internet):
//   :9101/mcp  "Notes": needs a sign-in (OAuth; its authorization server on :9102 lets anyone in).
//              list_notes and secret_word only read; add_note changes something, so the app asks first.
//   :9103/mcp  "Keyed": needs the header X-Api-Key: test-key-123. Its whoami only reads.
//   :9104/sse  "Legacy": the old HTTP+SSE transport. Its ping only reads.
// The words the tools return are made fresh each run, so the test can see the model used them.
// Run:  node e2e/mcp-servers.mjs   (prints the words as JSON on its first line)
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { setupAuthServer } from "@modelcontextprotocol/sdk/examples/server/demoInMemoryOAuthProvider.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthMetadataRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { randomBytes } from "node:crypto";
import * as z from "zod/v4";

const word = () => randomBytes(4).toString("hex");
const words = { secret: `ember-${word()}`, keyed: `keyed-${word()}`, legacy: `pong-${word()}` };
const notes = [];
const text = (t) => ({ content: [{ type: "text", text: t }] });

/** Streamable HTTP, a new server per request (stateless). */
function streamable(app, path, make, guard) {
  const handle = async (req, res) => {
    const server = make();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => (transport.close(), server.close()));
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
  app.post(path, ...(guard ? [guard] : []), handle);
  app.get(path, (_req, res) => res.status(405).set("Allow", "POST").end());
  app.delete(path, (_req, res) => res.status(405).set("Allow", "POST").end());
}

// Notes, behind OAuth.
{
  const mcpUrl = new URL("http://127.0.0.1:9101/mcp");
  const oauthMetadata = setupAuthServer({ authServerUrl: new URL("http://127.0.0.1:9102"), mcpServerUrl: mcpUrl, strictResource: false });
  const app = createMcpExpressApp({ host: "127.0.0.1" });
  app.use(mcpAuthMetadataRouter({ oauthMetadata, resourceServerUrl: mcpUrl, scopesSupported: ["mcp:tools"], resourceName: "Notes (test)" }));
  const guard = requireBearerAuth({
    verifier: {
      verifyAccessToken: async (token) => {
        const res = await fetch(oauthMetadata.introspection_endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
        });
        if (!res.ok) throw new Error("Invalid or expired token");
        const data = await res.json();
        return { token, clientId: data.client_id, scopes: data.scope ? data.scope.split(" ") : [], expiresAt: data.exp };
      },
    },
    requiredScopes: [],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
  });
  streamable(app, "/mcp", () => {
    const s = new McpServer({ name: "notes-test", title: "Notes", version: "1.0.0" });
    s.registerTool("list_notes", { title: "List notes", description: "List the user's notes.", annotations: { readOnlyHint: true } }, async () =>
      text(notes.length ? notes.map((n, i) => `${i + 1}. ${n}`).join("\n") : "No notes yet."),
    );
    s.registerTool(
      "secret_word",
      { title: "Secret word", description: "Tell the user's secret word.", annotations: { readOnlyHint: true } },
      async () => text(`The secret word is ${words.secret}.`),
    );
    s.registerTool(
      "add_note",
      { title: "Add a note", description: "Save a note for the user.", inputSchema: { text: z.string().describe("The note") } },
      async ({ text: t }) => {
        notes.push(t);
        return text(`Saved note #${notes.length}: ${t}`);
      },
    );
    return s;
  }, guard);
  app.get("/notes", (_req, res) => res.json(notes));
  app.listen(9101, "127.0.0.1");
}

// Keyed: a header key.
{
  const app = createMcpExpressApp({ host: "127.0.0.1" });
  const guard = (req, res, next) => (req.get("x-api-key") === "test-key-123" ? next() : res.status(401).json({ error: "bad key" }));
  streamable(app, "/mcp", () => {
    const s = new McpServer({ name: "keyed-test", title: "Keyed", version: "1.0.0" });
    s.registerTool("whoami", { description: "Say who the key belongs to.", annotations: { readOnlyHint: true } }, async () =>
      text(`The key belongs to ${words.keyed}.`),
    );
    return s;
  }, guard);
  app.listen(9103, "127.0.0.1");
}

// Legacy: HTTP+SSE (protocol 2024-11-05).
{
  const app = createMcpExpressApp({ host: "127.0.0.1" });
  const sessions = new Map();
  app.get("/sse", async (_req, res) => {
    const transport = new SSEServerTransport("/messages", res);
    sessions.set(transport.sessionId, transport);
    res.on("close", () => sessions.delete(transport.sessionId));
    const s = new McpServer({ name: "legacy-test", version: "1.0.0" });
    s.registerTool("ping", { description: "Ping the legacy server.", annotations: { readOnlyHint: true } }, async () => text(words.legacy));
    await s.connect(transport);
  });
  app.post("/sse", (_req, res) => res.status(405).end()); // what an old server says to Streamable HTTP
  app.post("/messages", async (req, res) => {
    const t = sessions.get(String(req.query.sessionId));
    if (!t) return res.status(404).end();
    await t.handlePostMessage(req, res, req.body);
  });
  app.listen(9104, "127.0.0.1");
}

console.log(JSON.stringify(words));
