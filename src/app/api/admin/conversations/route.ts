import { adminRefusal } from "@/lib/admin";
import { adminConversations } from "@/lib/db";

// Read-only, for the admin dashboard: every user's conversations. ?user=&q=&before=&limit=
export async function GET(req: Request) {
  const refused = adminRefusal(req);
  if (refused) return refused;
  const p = new URL(req.url).searchParams;
  const conversations = adminConversations({
    userId: p.get("user") || undefined,
    q: p.get("q")?.trim().slice(0, 200) || undefined,
    before: Number(p.get("before")) || undefined,
    limit: Number(p.get("limit")) || undefined,
  });
  return Response.json({ conversations }, { headers: { "Cache-Control": "no-store" } });
}
