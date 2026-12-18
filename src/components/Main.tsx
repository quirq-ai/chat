import { auth, currentUser } from "@clerk/nextjs/server";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getConversation, listConversations } from "@/lib/db";
import { configured } from "@/lib/inference";
import { keyFor } from "@/lib/key";
import { ChatApp } from "./ChatApp";
import { QuirqIcon } from "./Icons";

/** The whole app for one URL: the sign-in page, or the chat with `id` open (null: a new chat). */
export async function Main({ id }: { id: string | null }) {
  await connection(); // always at request time: settings come from the running server's environment
  if (!configured()) return <Setup />;
  const { userId } = await auth();
  if (!userId) return <Landing />;

  const conversation = id ? getConversation(userId, id) : null;
  if (id && !conversation) redirect("/");

  // Signing in is when the user's inference key is found, or made if they have none.
  let keyError: string | null = null;
  const [user] = await Promise.all([
    currentUser(),
    keyFor(userId).catch((e: Error) => {
      keyError = `Could not set up your inference key: ${e.message}`;
    }),
  ]);
  const name = user?.firstName || user?.username || user?.primaryEmailAddress?.emailAddress || "You";

  return (
    <ChatApp
      conversations={listConversations(userId)}
      initial={conversation}
      userName={name}
      keyError={keyError}
    />
  );
}

function Landing() {
  return (
    <main className="landing">
      <div className="landing-card">
        <QuirqIcon size={56} />
        <h1>quirq chat</h1>
        <p>Chat with the open models running on quirq inference. Sign in with your xo account to start.</p>
        <SignInButton mode="modal">
          <button type="button" className="btn btn--primary">
            Sign in with xo
          </button>
        </SignInButton>
        <SignUpButton mode="modal">
          <button type="button" className="btn btn--ghost">
            Create an xo account
          </button>
        </SignUpButton>
      </div>
      <p className="landing-foot">Your chats are private to your account, except that quirq admins may review them for safety and support.</p>
    </main>
  );
}

function Setup() {
  return (
    <main className="landing">
      <div className="landing-card">
        <QuirqIcon size={56} />
        <h1>Almost there</h1>
        <p>
          This server is missing its settings. Set <code>CLERK_SECRET_KEY</code>, <code>NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY</code> and{" "}
          <code>INFERENCE_BASE_URL</code> in its environment, then restart it.
        </p>
      </div>
    </main>
  );
}
