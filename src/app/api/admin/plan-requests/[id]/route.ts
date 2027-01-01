import { adminRefusal } from "@/lib/admin";
import { decidePlanRequest, planRequest } from "@/lib/db";
import { setPlan } from "@/lib/developer";

// For the admin dashboard, with the write token: {decision: "approve" | "decline", by, reply?}. Approving moves the
// user to the requested plan first (their metadata and every key's plan claim), then records the decision.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = adminRefusal(req, true);
  if (refused) return refused;
  const r = planRequest((await params).id);
  if (!r) return Response.json({ error: { message: "No such request." } }, { status: 404 });
  if (r.status !== "pending") return Response.json({ error: { message: `This request was ${r.status} already.` } }, { status: 400 });
  const b = (await req.json().catch(() => ({}))) as { decision?: string; by?: string; reply?: string };
  if (b.decision !== "approve" && b.decision !== "decline") {
    return Response.json({ error: { message: "decision is approve or decline." } }, { status: 400 });
  }
  let keys = 0;
  if (b.decision === "approve") {
    try {
      keys = (await setPlan(r.userId, r.plan)).keys;
    } catch (e) {
      console.error("plan request: could not set the plan:", e);
      return Response.json({ error: { message: "Clerk did not take the plan change; the request is still pending." } }, { status: 502 });
    }
  }
  decidePlanRequest(r.id, b.decision === "approve" ? "approved" : "declined", String(b.by ?? ""), String(b.reply ?? ""));
  return Response.json({ request: planRequest(r.id), keys });
}
