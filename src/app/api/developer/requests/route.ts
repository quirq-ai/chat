import { ownerFor } from "@/lib/developer";
import { asOwner, failure, noStore, signedIn } from "@/lib/developer-route";
import { requestsFor } from "@/lib/inference";

/** The owner's latest requests at the gateway, 50 at a time: ?owner=&before=<id>&errors=1 */
export async function GET(req: Request) {
  try {
    const userId = await signedIn();
    const q = new URL(req.url).searchParams;
    const owner = await ownerFor(userId, q.get("owner"));
    const before = Number(q.get("before")) || undefined;
    const page = await asOwner(
      owner,
      (k) => requestsFor(k, { limit: 50, beforeId: before, status: q.get("errors") === "1" ? "error" : undefined }),
      { requests: [], next_before_id: null },
    );
    return Response.json(page, { headers: noStore });
  } catch (e) {
    return failure(e, "read the requests");
  }
}
