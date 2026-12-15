import { auth } from "@clerk/nextjs/server";
import { listConversations } from "@/lib/db";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  return Response.json({ conversations: listConversations(userId) });
}
