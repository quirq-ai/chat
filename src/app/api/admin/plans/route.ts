import { adminRefusal } from "@/lib/admin";
import { setPlan } from "@/lib/developer";

const PLANS = new Set(["free", "pro"]);

// For the admin dashboard, with the write token: {subject: user_... | org_..., plan: "free" | "pro", by}. Sets the plan
// in the user's or team's metadata and on every inference key they have now.
export async function POST(req: Request) {
  const refused = adminRefusal(req, true);
  if (refused) return refused;
  const b = (await req.json().catch(() => ({}))) as { subject?: string; plan?: string };
  if (typeof b.subject !== "string" || !/^(user|org)_[A-Za-z0-9]+$/.test(b.subject)) {
    return Response.json({ error: { message: "subject is a user (user_...) or team (org_...) id." } }, { status: 400 });
  }
  if (typeof b.plan !== "string" || !PLANS.has(b.plan)) return Response.json({ error: { message: "plan is free or pro." } }, { status: 400 });
  try {
    return Response.json({ subject: b.subject, plan: b.plan, ...(await setPlan(b.subject, b.plan)) });
  } catch (e) {
    // 400 and not 404 for someone unknown: the dashboard takes a 404 to mean this route is missing.
    const status = (e as { status?: number }).status === 404 ? 400 : 502;
    return Response.json({ error: { message: status === 400 ? "No such user or team." : "Clerk did not take the change." } }, { status });
  }
}
