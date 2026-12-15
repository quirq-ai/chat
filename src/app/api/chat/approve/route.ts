// POST /api/chat/approve {id, decision: "allow" | "always" | "deny"}: the person's answer to a
// connector tool that asked first, for the answer that is waiting on it (lib/approvals).
import { auth } from "@clerk/nextjs/server";
import { decide } from "@/lib/approvals";

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const decision = body?.decision;
  if (!id || !["allow", "always", "deny"].includes(decision)) return Response.json({ error: "Say allow, always or deny." }, { status: 400 });
  return decide(id, userId, decision)
    ? Response.json({ ok: true })
    : Response.json({ error: "That question is no longer waiting: the answer ended." }, { status: 404 });
}
