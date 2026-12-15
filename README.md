# xo chat

A small chat app for the inference API, in xo-coworker's look: sign in with your xo account, chat with
the models the gateway serves, and find your conversations on the left.

- **Sign in with xo.** Clerk, the same application xo and the inference gateway use.
- **Your key, made for you.** On sign-in the server finds your inference key (a Clerk API key with the
  `inference` scope: the one named `xo-chat` first, else any live one you already have) or makes one
  named `xo-chat`. Its secret is fetched from Clerk, kept in the server's memory and never sent to the
  browser. If the gateway later refuses it (revoked), the server finds or makes another, once.
- **Chat.** `POST /api/chat` sends the whole conversation to `/v1/chat/completions` with the user's
  key and streams the answer back. **Think** off sends `reasoning_effort: "none"` (fast); on, the
  model's default, and its thoughts show folded above the answer. Stop ends an answer part-way and
  keeps what came.
- **History.** Conversations and messages are kept in SQLite (`node:sqlite`) under `DATA_DIR`, per
  user. New chats get a short title from the model. Rename and delete from a row's `…` menu.
- **Limits** are the user's plan at the gateway (free: 20 requests a minute, 2 at once, 200,000
  tokens a day); the gateway's refusal is shown under the message, with **Try again**.

Stack: Next.js 16 (App Router, standalone output), `@clerk/nextjs` 7, `react-markdown`, plain CSS with
xo-coworker's tokens and fonts (Geist, DM Sans, JetBrains Mono).

## Run it

```bash
cp .env.example .env.local     # Clerk keys and the gateway URL
npm install
npm run dev                    # http://localhost:3000
```

| Variable | |
|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | the xo Clerk application's publishable key (public) |
| `CLERK_SECRET_KEY` | its secret key; only in the running server's environment |
| `INFERENCE_BASE_URL` | the gateway, ending in `/v1` |
| `INFERENCE_MODEL` | optional: the model new chats start with (default: the first the gateway lists) |
| `DATA_DIR` | where the SQLite file goes (default `./data`; `/data` in the image) |

## Deploy on Launchpad

A `blank` app (your own image) on port 3000, health check `/healthz`, with a disk at `/data`. The
public settings go in as build args; `CLERK_SECRET_KEY` goes only in the app's **Environment** tab,
marked sensitive.

```bash
docker build --platform linux/amd64 \
  --build-arg NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_... \
  --build-arg INFERENCE_BASE_URL=https://<gateway>/v1 \
  -t REPOSITORY:latest .
printf '%s' "$PASSWORD" | docker login SERVER -u USERNAME --password-stdin
docker push REPOSITORY:latest && docker logout SERVER    # a push deploys by itself
```

The container fixes the disk's owner at start and runs as `node`.

## End-to-end check

`e2e/flow.mjs` makes a throwaway Clerk user, signs in as it and checks: one `xo-chat` key made at
sign-in and reused after, streaming, context, Think, code blocks, history after reload, new chat,
stop, rename, delete, and the phone layout. Then it revokes the user's keys and deletes the user.

```bash
npm run build && npx next start -p 3210 &
node --env-file=.env.local e2e/flow.mjs http://localhost:3210 e2e/shots
```
