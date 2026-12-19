import { auth } from "@clerk/nextjs/server";
import { getConversation } from "@/lib/db";
import { GatewayError } from "@/lib/inference";
import { keyFor } from "@/lib/key";
import { validZone } from "@/lib/tools";
import { mintVoiceSession, voiceInstructions } from "@/lib/voice";

/** A single-use secret (valid for a minute) for the browser to open the realtime voice API with. */
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { conversationId?: unknown; timeZone?: unknown };
  const timeZone = typeof body.timeZone === "string" && validZone(body.timeZone) ? body.timeZone : "UTC";
  const conv = typeof body.conversationId === "string" ? getConversation(userId, body.conversationId) : null;
  const today = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const instructions = voiceInstructions({ today, timeZone, earlier: conv?.messages ?? [] });
  try {
    try {
      return Response.json(await mintVoiceSession(await keyFor(userId), instructions));
    } catch (e) {
      if (!(e instanceof GatewayError && e.status === 401)) throw e;
      return Response.json(await mintVoiceSession(await keyFor(userId, true), instructions));
    }
  } catch (e) {
    const status = e instanceof GatewayError && e.status === 429 ? 429 : 502;
    return Response.json({ error: e instanceof Error ? e.message : "Voice is not available right now." }, { status });
  }
}
