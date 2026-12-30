import { auth } from "@clerk/nextjs/server";
import { keyFor } from "@/lib/key";
import { GatewayError, usageFor } from "@/lib/inference";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    try {
      return Response.json(await usageFor(await keyFor(userId)));
    } catch (e) {
      if (!(e instanceof GatewayError && e.status === 401)) throw e;
      return Response.json(await usageFor(await keyFor(userId, true)));
    }
  } catch (e) {
    const status = e instanceof GatewayError && e.status === 403 ? 403 : 502; // 403: an admin blocked the account
    return Response.json({ error: e instanceof Error ? e.message : "Could not read your usage." }, { status });
  }
}
