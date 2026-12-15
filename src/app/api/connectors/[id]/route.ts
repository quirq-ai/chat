// PATCH /api/connectors/:id {name?, enabled?, permissions?: {tool: "allow"|"ask"|"off"}}
// DELETE /api/connectors/:id: removes it, with its key or tokens.
import { auth } from "@clerk/nextjs/server";
import { changeConnector, InputError, removeConnector } from "@/lib/connectors";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = await req.json().catch(() => null);
  try {
    return Response.json({ connector: changeConnector(userId, (await params).id, body ?? {}) });
  } catch (e) {
    if (e instanceof InputError) return Response.json({ error: e.message }, { status: e.message.startsWith("No such") ? 404 : 400 });
    throw e;
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  return removeConnector(userId, (await params).id)
    ? Response.json({ ok: true })
    : Response.json({ error: "No such connector." }, { status: 404 });
}
