// POST /api/connectors/:id/refresh: connect again and read the tools again; signInUrl if the server
// wants the person to sign in (first, or again).
import { auth } from "@clerk/nextjs/server";
import { InputError, refreshConnector } from "@/lib/connectors";
import { callbackUrl } from "@/lib/origin";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    return Response.json(await refreshConnector(userId, (await params).id, callbackUrl(req)));
  } catch (e) {
    if (e instanceof InputError) return Response.json({ error: e.message }, { status: e.message.startsWith("No such") ? 404 : 400 });
    throw e;
  }
}
