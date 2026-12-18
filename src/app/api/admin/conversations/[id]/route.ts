import { adminRefusal } from "@/lib/admin";
import { adminConversation } from "@/lib/db";

// Read-only, for the admin dashboard: one conversation with every message, tool calls included.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const refused = adminRefusal(req);
  if (refused) return refused;
  const { id } = await ctx.params;
  const conversation = adminConversation(id);
  if (!conversation) return Response.json({ error: "No such conversation." }, { status: 404 });
  return Response.json({ conversation }, { headers: { "Cache-Control": "no-store" } });
}
