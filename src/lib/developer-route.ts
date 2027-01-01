// What every /api/developer route shares: who is asking, and errors as JSON the page can show.
import { auth } from "@clerk/nextjs/server";
import { DevError, type Owner, readingKey } from "./developer";
import { GatewayError } from "./inference";

export async function signedIn(): Promise<string> {
  const { userId } = await auth();
  if (!userId) throw new DevError(401, "Sign in first.");
  return userId;
}

export function failure(e: unknown, what: string): Response {
  if (e instanceof DevError) return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof GatewayError) return Response.json({ error: e.message }, { status: e.status === 403 ? 403 : 502 });
  console.error(`developers: ${what}:`, e);
  return Response.json({ error: `Could not ${what}. Try again in a moment.` }, { status: 502 });
}

/** Runs `read` with a key that reads the owner's usage; once more with a fresh one if the gateway refused it. */
export async function asOwner<T>(owner: Owner, read: (key: string) => Promise<T>, none: T): Promise<T> {
  const key = await readingKey(owner);
  if (!key) return none;
  try {
    return await read(key);
  } catch (e) {
    if (!(e instanceof GatewayError && e.status === 401)) throw e;
    const again = await readingKey(owner, true);
    return again ? read(again) : none;
  }
}

export const noStore = { "Cache-Control": "no-store" };
