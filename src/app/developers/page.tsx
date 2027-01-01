import type { Metadata } from "next";
import { auth, currentUser } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Developers } from "@/components/developers/Developers";
import { ownersOf } from "@/lib/developer";
import { BASE_URL, configured, gatewayPlans, isChatModel, listAllModels } from "@/lib/inference";
import { keyFor } from "@/lib/key";

export const metadata: Metadata = { title: "Developers · quirq chat" };

/** Keys, usage, code and a playground for the quirq inference API. Signed-out visitors go to the sign-in page. */
export default async function DevelopersPage() {
  await connection();
  if (!configured()) redirect("/");
  const { userId } = await auth();
  if (!userId) redirect("/");

  const [owners, models, plans, user] = await Promise.all([
    ownersOf(userId),
    keyFor(userId)
      .then((k) => listAllModels(k))
      .catch(() => [] as string[]),
    gatewayPlans(),
    currentUser(),
  ]);
  const chatModels = models.filter(isChatModel);
  const preferred = process.env.INFERENCE_MODEL;
  const defaultModel = preferred && chatModels.includes(preferred) ? preferred : (chatModels[0] ?? "qwen4-35b-a3b");
  return (
    <Developers
      base={BASE_URL}
      owners={owners}
      models={models}
      chatModels={chatModels.length ? chatModels : [defaultModel]}
      defaultModel={defaultModel}
      stt={models.includes("whisper-large-v3-turbo") ? "whisper-large-v3-turbo" : (models.find((m) => /whisper/i.test(m)) ?? "whisper-large-v3-turbo")}
      tts={models.includes("kokoro") ? "kokoro" : (models.find((m) => /kokoro|tts/i.test(m)) ?? "kokoro")}
      plans={plans}
      userName={user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress || "You"}
    />
  );
}
