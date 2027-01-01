import { adminRefusal } from "@/lib/admin";
import { type PlanRequestStatus, planRequests } from "@/lib/db";

const STATUSES = new Set(["pending", "approved", "declined", "cancelled"]);

// Read-only, for the admin dashboard: requests to change plan, newest first. ?status=pending
export async function GET(req: Request) {
  const refused = adminRefusal(req);
  if (refused) return refused;
  const status = new URL(req.url).searchParams.get("status");
  return Response.json(
    { requests: planRequests(status && STATUSES.has(status) ? (status as PlanRequestStatus) : undefined) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
