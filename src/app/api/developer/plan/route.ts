import { currentUser } from "@clerk/nextjs/server";
import { cancelPlanRequest, createPlanRequest, latestPlanRequest } from "@/lib/db";
import { DevError } from "@/lib/developer";
import { failure, noStore, signedIn } from "@/lib/developer-route";
import { planOf } from "@/lib/key";

/** The user's plan and their latest request to change it. */
export async function GET() {
  try {
    const userId = await signedIn();
    const user = await currentUser();
    return Response.json({ plan: planOf(user?.publicMetadata), request: latestPlanRequest(userId) }, { headers: noStore });
  } catch (e) {
    return failure(e, "read your plan");
  }
}

/** Asks an admin for the Pro plan: {note}. */
export async function POST(req: Request) {
  try {
    const userId = await signedIn();
    const user = await currentUser();
    const from = planOf(user?.publicMetadata);
    if (from === "pro") throw new DevError(400, "You are on the Pro plan already.");
    const { note } = (await req.json().catch(() => ({}))) as { note?: unknown };
    const made = createPlanRequest({
      userId,
      email: user?.primaryEmailAddress?.emailAddress ?? "",
      name: [user?.firstName, user?.lastName].filter(Boolean).join(" ") || user?.username || "",
      plan: "pro",
      fromPlan: from,
      note: typeof note === "string" ? note : "",
    });
    if (!made) throw new DevError(409, "You have a request waiting already.");
    return Response.json({ request: made }, { status: 201 });
  } catch (e) {
    return failure(e, "send your request");
  }
}

/** Withdraws the user's waiting request. */
export async function DELETE() {
  try {
    const userId = await signedIn();
    if (!cancelPlanRequest(userId)) throw new DevError(404, "You have no request waiting.");
    return Response.json({ request: latestPlanRequest(userId) });
  } catch (e) {
    return failure(e, "withdraw your request");
  }
}
