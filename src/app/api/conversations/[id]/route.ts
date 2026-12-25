import { auth } from "@clerk/nextjs/server";
import { deleteConversationAndFiles } from "@/lib/attachments";
import { getConversation, renameConversation } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };
const unauthorized = () => Response.json({ error: "Sign in first." }, { status: 401 });
const notFound = () => Response.json({ error: "No such conversation." }, { status: 404 });

export async function GET(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return unauthorized();
  const conv = getConversation(userId, (await params).id);
  return conv ? Response.json({ conversation: conv }) : notFound();
}

export async function PATCH(req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return unauthorized();
  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title : "";
  if (!title.trim()) return Response.json({ error: "Give it a title." }, { status: 400 });
  return renameConversation(userId, (await params).id, title) ? Response.json({ ok: true }) : notFound();
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return unauthorized();
  return (await deleteConversationAndFiles(userId, (await params).id)) ? Response.json({ ok: true }) : notFound();
}
