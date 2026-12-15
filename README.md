# quirq chat

A small chat app for quirq inference, in xo-coworker's look with quirq's logo: sign in with your xo
account, chat with the models the gateway serves, find your conversations on the left, and see how
much of your plan you have used.

- **Sign in with xo.** Clerk, the same application xo and the inference gateway use.
- **Your key, made for you.** On sign-in the server finds your inference key (a Clerk API key with the
  `inference` scope: the one named `quirq-chat` first (or `xo-chat`, the app's old name), else any
  live one you already have) or makes one named `quirq-chat`. Its secret is fetched from Clerk, kept in the server's memory and never sent to the
  browser. If the gateway later refuses it (revoked), the server finds or makes another, once.
- **Chat.** `POST /api/chat` sends the whole conversation to `/v1/chat/completions` with the user's
  key and streams the answer back. **Think** off sends `reasoning_effort: "none"` (fast); on, the
  model's default, and its thoughts show folded above the answer. Stop ends an answer part-way and
  keeps what came.
- **History.** Conversations and messages are kept in SQLite (`node:sqlite`) under `DATA_DIR`, per
  user. New chats get a short title from the model. Rename and delete from a row's `…` menu.
- **Usage.** The card at the foot of the sidebar shows the tokens left and used in the last 24 hours
  against the plan's limit; click it for the details: used, left, the plan's limits, and requests and
  tokens by model for the last 24 hours and 30 days. `GET /api/usage` reads the gateway's
  `/v1/usage` with the user's key. The limit counts tokens in and out over a rolling 24 hours, across
  all the user's keys. The card refreshes when an answer ends and when the window gets focus.
- **Tools.** Models that can call tools get the tools in `src/lib/tools/`: for now a clock
  (`get_current_time`, in the browser's time zone) and a calculator (`calculate`, its own parser, no
  `eval`). When the model calls one, the server runs it, sends the result back and asks again, for
  at most 6 rounds; the calls show in the answer as rows that open to their input and result, and
  are saved with it (the `steps` column) and sent back as history on later turns. Each request with
  tools costs about 300 more prompt tokens, for the tools' descriptions.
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
| `TOOL_MODELS` | optional: models that get tools, comma-separated (default `qwen4-35b-a3b,devstral-small-2-24b,glm-4.7-flash`, the ones whose vLLM has `--enable-auto-tool-choice`). A model that refuses tools anyway is asked again without them. |

## Add a tool

Add one object to the `tools` list in `src/lib/tools/index.ts`:

```ts
{
  name: "get_weather",                              // what the model calls
  description: "Current weather for a city.",       // for the model: what it does, when to use it (keep it short)
  params: { city: { type: "string", description: "e.g. Amsterdam", required: true } },
  label: (a) => `Checked the weather in ${a.city}`, // for the person, shown on the call's row
  run: async (a, ctx) => {                          // returns text for the model; throw to report a failure
    const res = await fetch(`https://…?q=${encodeURIComponent(String(a.city))}`, { signal: ctx.signal });
    return await res.text();
  },
}
```

The server checks the inputs against `params` before `run`, gives each call 20 seconds and cuts a
result at 16,000 characters. Text a tool brings back (a web page, say) can try to instruct the model,
so tools here only read; one that changes something for the user should wait for them to confirm
it. A tool that fetches URLs must refuse private and internal addresses.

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

`e2e/flow.mjs` makes a throwaway Clerk user, signs in as it and checks: one `quirq-chat` key made
at sign-in and reused after, the quirq branding, usage (none at first, then counted after a chat,
with used + left = the limit, and the usage panel), streaming, context, Think, code blocks, history
after reload, new chat, stop, rename, delete, and the phone layout. Then it revokes the user's keys and deletes the user.

```bash
npm run build && npx next start -p 3210 &
node --env-file=.env.local e2e/flow.mjs http://localhost:3210 e2e/shots
```
