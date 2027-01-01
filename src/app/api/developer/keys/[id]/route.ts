import { ownerFor, revokeKey } from "@/lib/developer";
import { failure, signedIn } from "@/lib/developer-route";

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await signedIn();
    const owner = await ownerFor(userId, new URL(req.url).searchParams.get("owner"), true);
    await revokeKey(userId, owner, (await params).id);
    return Response.json({ ok: true });
  } catch (e) {
    return failure(e, "revoke the key");
  }
}
