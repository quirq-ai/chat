import { auth } from "@clerk/nextjs/server";
import { keyFor } from "@/lib/key";
import { GatewayError, listModels, supportsTools } from "@/lib/inference";

export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    let models: string[];
    try {
      models = await listModels(await keyFor(userId));
    } catch (e) {
      if (!(e instanceof GatewayError && e.status === 401)) throw e;
      models = await listModels(await keyFor(userId, true));
    }
    const preferred = process.env.INFERENCE_MODEL;
    const fallback = preferred && models.includes(preferred) ? preferred : models[0] ?? null;
    return Response.json({ models, default: fallback, tools: models.filter(supportsTools) });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Could not list the models.";
    return Response.json({ error: message, models: [], default: null, tools: [] }, { status: 502 });
  }
}
