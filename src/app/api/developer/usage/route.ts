import { ownerFor } from "@/lib/developer";
import { asOwner, failure, noStore, signedIn } from "@/lib/developer-route";
import { type Usage, usageFor } from "@/lib/inference";

/** The owner's usage and limits; usage null: a team with no keys yet. */
export async function GET(req: Request) {
  try {
    const userId = await signedIn();
    const owner = await ownerFor(userId, new URL(req.url).searchParams.get("owner"));
    const usage = await asOwner<Usage | null>(owner, usageFor, null);
    return Response.json({ usage }, { headers: noStore });
  } catch (e) {
    return failure(e, "read the usage");
  }
}
