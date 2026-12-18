import { adminRefusal } from "@/lib/admin";
import { adminUsers } from "@/lib/db";

// Read-only, for the admin dashboard: every user who has a conversation, with counts and activity.
export async function GET(req: Request) {
  const refused = adminRefusal(req);
  if (refused) return refused;
  return Response.json({ users: adminUsers() }, { headers: { "Cache-Control": "no-store" } });
}
