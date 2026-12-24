import { auth } from "@clerk/nextjs/server";
import { addMessage, cleanTitle, createConversation, getConversation, renameConversation, type Shown } from "@/lib/db";
import { titleFor } from "@/lib/inference";
import { keyFor } from "@/lib/key";
import { VOICE_MODEL } from "@/lib/voice";

const MAX = 20_000;

/** Saves one spoken exchange (what the user said, what they heard back) in the conversation;
 *  starts a conversation when there is none yet. `shown`: the user's camera or screen was on as
 *  they asked (only that is noted; the pictures themselves are not kept). */
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as
    | { conversationId?: unknown; user?: unknown; assistant?: unknown; stopped?: unknown; shown?: unknown }
    | null;
  const user = typeof body?.user === "string" ? body.user.trim().slice(0, MAX) : "";
  const assistant = typeof body?.assistant === "string" ? body.assistant.trim().slice(0, MAX) : "";
  if (!user) return Response.json({ error: "Nothing was said." }, { status: 400 });
  const shown: Shown = body?.shown === "camera" || body?.shown === "screen" ? body.shown : "";
  let conversationId = typeof body?.conversationId === "string" ? body.conversationId : null;
  let title: string | null = null;
  if (conversationId) {
    if (!getConversation(userId, conversationId)) return Response.json({ error: "No such conversation." }, { status: 404 });
  } else {
    conversationId = createConversation(userId, user, VOICE_MODEL);
    const named = await titleFor(await keyFor(userId).catch(() => ""), VOICE_MODEL, user);
    title = cleanTitle(named || user);
    if (named) renameConversation(userId, conversationId, named);
  }
  const userMessageId = addMessage(conversationId, { role: "user", content: user, model: VOICE_MODEL, shown });
  const assistantMessageId = addMessage(conversationId, {
    role: "assistant",
    content: assistant,
    model: VOICE_MODEL,
    status: body?.stopped ? "stopped" : "done",
  });
  return Response.json({ conversationId, title, userMessageId, assistantMessageId });
}
