import { createKey, listKeys, ownerFor } from "@/lib/developer";
import { asOwner, failure, noStore, signedIn } from "@/lib/developer-route";
import { keyFor } from "@/lib/key";
import { keyUseFor, listAllModels } from "@/lib/inference";

/** The owner's keys, each with its requests and tokens in the last 30 days. */
export async function GET(req: Request) {
  try {
    const userId = await signedIn();
    const owner = await ownerFor(userId, new URL(req.url).searchParams.get("owner"));
    const [keys, use] = await Promise.all([listKeys(owner), asOwner(owner, (k) => keyUseFor(k, 30), []).catch(() => null)]);
    const byId = new Map((use ?? []).map((u) => [u.key_id, u]));
    return Response.json(
      {
        keys: keys.map((k) => {
          const u = byId.get(k.id);
          return { ...k, use: u ? { requests: u.requests, tokens: u.prompt_tokens + u.completion_tokens, lastUsed: u.last_used } : null };
        }),
        useKnown: use !== null,
      },
      { headers: noStore },
    );
  } catch (e) {
    return failure(e, "list the keys");
  }
}

/** Makes a key: {owner, name, days: null | 30 | 90 | 365, models: []}. The answer has its secret, once. */
export async function POST(req: Request) {
  try {
    const userId = await signedIn();
    const body = (await req.json().catch(() => ({}))) as { owner?: string; name?: string; days?: number | null; models?: unknown };
    const owner = await ownerFor(userId, body.owner ?? null, true);
    const models = Array.isArray(body.models) ? body.models.filter((m): m is string => typeof m === "string") : [];
    const known = models.length ? await listAllModels(await keyFor(userId)) : [];
    const made = await createKey(userId, owner, { name: String(body.name ?? ""), days: body.days ?? null, models, known });
    return Response.json(made, { status: 201, headers: noStore });
  } catch (e) {
    return failure(e, "make the key");
  }
}
