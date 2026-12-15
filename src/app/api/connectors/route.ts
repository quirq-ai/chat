// GET /api/connectors: the user's connectors (never their keys or tokens).
// POST /api/connectors {url, name?, headerName?, headerValue?}: add one and connect to it. The answer
// has the connector, and signInUrl when the server wants the person to sign in first.
import { auth } from "@clerk/nextjs/server";
import { addConnector, InputError, listViews } from "@/lib/connectors";
import { callbackUrl } from "@/lib/origin";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  return Response.json({ connectors: listViews(userId) });
}

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = await req.json().catch(() => null);
  try {
    return Response.json(await addConnector(userId, body ?? {}, callbackUrl(req)));
  } catch (e) {
    if (e instanceof InputError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
