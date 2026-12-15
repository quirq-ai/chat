// GET /api/connectors/callback?code&state: where a connector's sign-in comes back to. Checks that the
// sign-in was started by the person who is signed in here, trades the code for tokens, reads the
// connector's tools, then tells the app's window (and closes this one, when it was opened for this).
import { auth } from "@clerk/nextjs/server";
import { failSignIn, finishSignIn } from "@/lib/connectors";
import { takeSignIn } from "@/lib/connectors/store";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const { userId } = await auth();
  if (!userId) return page("Sign in to quirq chat in this browser first, then connect again.", false, null);
  const signIn = takeSignIn(q.get("state") ?? "");
  if (!signIn || signIn.userId !== userId) {
    return page("This sign-in has expired or was started somewhere else. Start it again from Connectors.", false, null);
  }
  const id = signIn.connectorId;
  const error = q.get("error");
  if (error) {
    const reason = error === "access_denied" ? "You didn't allow access." : `The server said: ${q.get("error_description") || error}`;
    failSignIn(userId, id, reason);
    return page(reason, false, id);
  }
  const code = q.get("code");
  if (!code) return page("The server sent no sign-in code back.", false, id);
  const { connector } = await finishSignIn(userId, id, code, signIn.redirectUrl);
  return connector.status === "ok"
    ? page(`Connected ${connector.name}: ${connector.tools.length} tool${connector.tools.length === 1 ? "" : "s"}. You can close this window.`, true, id)
    : page(connector.error || "Signing in didn't work.", false, id);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(text: string, ok: boolean, id: string | null): Response {
  const msg = JSON.stringify({ type: "quirq-connector", id, ok }).replace(/</g, "\\u003c");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${ok ? "Connected" : "Not connected"} · quirq chat</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141414;color:#EDEDED;font:15px/22px system-ui,sans-serif}
main{max-width:420px;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{color:#ACACAC;margin:0 0 16px}a{color:#83D63A}</style></head>
<body><main><h1>${ok ? "Connected" : "Not connected"}</h1><p>${esc(text)}</p><a href="/?connectors=1">Back to quirq chat</a></main>
<script>
(function () {
  var msg = ${msg};
  try { new BroadcastChannel("quirq-connectors").postMessage(msg); } catch (e) {}
  try { if (window.opener) window.opener.postMessage(msg, location.origin); } catch (e) {}
  ${ok ? 'setTimeout(function () { window.close(); }, 800); setTimeout(function () { location.replace("/?connectors=1"); }, 2500);' : ""}
})();
</script></body></html>`;
  return new Response(html, {
    status: ok ? 200 : 400,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
