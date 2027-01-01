# quirq chat

A small chat app for quirq inference, in xo-coworker's look with quirq's logo: sign in with your xo
account, chat with the models the gateway serves, find your conversations on the left, and see how
much of your plan you have used.

- **Sign in with xo.** Clerk, the same application xo and the inference gateway use.
- **Your key, made for you.** On sign-in the server finds your inference key (a Clerk API key with the
  `inference` scope: the one named `quirq-chat` first (or `xo-chat`, the app's old name), else any
  live one you already have; never one limited to certain models by a `model:<name>` scope) or makes one
  named `quirq-chat`. Its secret is fetched from Clerk, kept in the server's memory and never sent to the
  browser. If the gateway later refuses it (revoked), the server finds or makes another, once.
- **Chat.** `POST /api/chat` sends the whole conversation to `/v1/chat/completions` with the user's
  key and streams the answer back. **Think** off sends `reasoning_effort: "none"` (fast); on, the
  model's default, and its thoughts show folded above the answer. Stop ends an answer part-way and
  keeps what came.
- **History.** Conversations and messages are kept in SQLite (`node:sqlite`) under `DATA_DIR`, per
  user. New chats get a short title from the model. Rename and delete from a row's `…` menu.
- **Usage.** The card at the foot of the sidebar shows the tokens left and used against the plan's
  token limit, or, with several (6 hours and 7 days, say), the one with the least left; click it for
  the details: used, left and limit for each, and requests and tokens by model for the last 24 hours
  and 30 days. `GET /api/usage` reads the gateway's `/v1/usage` with the user's key. Limits count
  tokens in and out over rolling windows, across all the user's keys. The card refreshes when an
  answer ends and when the window gets focus.
- **Tools.** Models that can call tools get the tools in `src/lib/tools/`:
  - `web_search`: searches the web through SearXNG, which runs in the same container on
    `127.0.0.1:8888` (no one outside the container can reach it). It returns the top 8 results with
    their links, and the model is asked to cite what it uses.
  - `read_page`: fetches a page and keeps its main text (Readability), up to 8,000 characters. It
    only reaches the public internet: http(s) on ports 80 and 443, with every address checked when
    the connection is made (also after each redirect), so it can't read the cluster, the cloud
    metadata server or the tailnet (`src/lib/tools/fetch.ts`).
  - `get_current_time` (in the browser's time zone) and `calculate` (its own parser, no `eval`).

  When the model calls one, the app's server runs it, sends the result back and asks again, for at
  most 6 rounds. The calls show in the answer as rows that open to their input and result; they are
  saved with it (the `steps` column) and sent back as history on later turns. Each request also
  carries a line with the user's date and time zone. The tools' descriptions cost about 480 prompt
  tokens a message, and a web answer typically a few thousand more (results, a page, and each round
  sending the conversation again).
- **Connectors (MCP).** Each user can connect remote MCP servers (Streamable HTTP, or the older
  HTTP+SSE) from **Connectors** in the sidebar, and switch them on and off from the composer. Their
  tools go to the model next to the built-in ones, named `<connector>__<tool>`. See
  [Connectors](#connectors-mcp) below.
- **Photos and clips.** The paper clip in the composer (or pasting, or dropping files on the page) adds
  up to 6 photos and clips to a message, at most 3 of them clips. The browser makes them small first:
  photos are scaled to at most 2048 px and saved as JPEG (which drops their EXIF data, such as where they
  were taken); clips are converted with [Mediabunny](https://mediabunny.dev) (WebCodecs) to an MP4 at most
  720 px and 24 frames a second, turned upright, and cut to their first 60 s (the message says "First 1:00
  of 2:15"). A browser that can't convert a clip sends it as it is, if it is at most 25 MB and 60 s.
  Files upload as soon as they are picked (`POST /api/uploads`), are kept under `DATA_DIR/uploads`, are
  served only to the person who sent them (`GET /api/uploads/<id>`, with byte ranges for video), and are
  deleted with their chat; uploads never sent go after a day. Each person keeps at most 500 MB, and no
  uploads are taken while the disk has less than `MIN_FREE_BYTES` left, so the chats keep working. A clip's
  speech is written down once, at upload, by the gateway's speech to text (Whisper), because the model
  sees a clip's frames but can't hear it. Only the clip's sound track is sent for that (copied out on the
  server with Mediabunny, not re-encoded: a 30 MB clip carries about 250 KB of sound), and nothing for a
  clip with no sound. The newest 6 photos and clips of a chat go to the model in full
  on every request (`image_url` / `video_url` data URLs, with the clip's words next to it), so follow-ups
  can ask about them; older ones become a note. A photo costs the model about 1,000 to 3,000 tokens, a
  minute of clip about 12,000. Limits are in `src/lib/media-limits.ts`.
- **Developers** (`/developers`, from the sidebar) is where people use the inference API outside the chat:
  - **API keys**: make keys (a name, an expiry of 30, 90 or 365 days or none, and every model or only
    the ones picked, as `model:<name>` scopes), see each one's requests and tokens in the last 30 days,
    and revoke them. A secret is shown once, with a curl to try it. Up to 5 live keys each, not counting
    the chat's own key (which can't be revoked here), and 10 new keys a day. Keys carry the owner's plan
    as the claim `plan`.
  - **Teams**: everyone in a Clerk organization (an xo team) can pick it at the top and see its keys and
    usage; its admins (`org:admin`) can make and revoke its keys, which belong to the team (`subject` is
    the `org_` id) and count toward the team's limits.
  - **Usage**: the same meters as the sidebar card, when tokens free up again once a limit is reached,
    and the latest requests (`/v1/usage/requests` on the gateway: time, key, model, tokens, time to the
    first token, and in words why one failed), with all or only failed ones, and older pages.
  - **Quickstart** and **Tools**: the base URL, examples in curl, Python and JavaScript (chat, streaming,
    tool calling, images, speech to text, text to speech, usage), and the setup for opencode, Continue,
    Cursor, Aider and LangChain.
  - **Models**: what the gateway serves now (`/v1/models`), what each is for and its endpoint.
  - **Playground**: try a chat model with a system prompt, reasoning effort, temperature and max tokens;
    it streams through the server with the person's own key (`POST /api/developer/playground`) and shows
    tokens and timings, and **View code** turns the conversation into an API call.
  - **Plan**: the plans side by side (from the gateway's `/v1/plans`), and **Request Pro** with a note.
    An admin answers in chat-admin's Plans page, through `/api/admin/plan-requests` (read token) and
    `/api/admin/plan-requests/<id>` and `/api/admin/plans` (write token: HKDF info `chat admin write api
    v1`, or `CHAT_ADMIN_WRITE_TOKEN`). Approving sets `plan` in the person's Clerk public metadata and
    on every key they have, so the gateway applies it at once.
- **Limits** are the user's plan at the gateway: requests a minute, requests at once, and tokens over
  one or more windows of time. An answer with tools makes a request per round, so it can hit the
  per-minute limit part-way: it then waits as long as the gateway says (up to a minute, shown under
  the answer) and goes on. Past that (a token limit) the gateway's refusal is shown, with **Try again**.
  If an admin blocked the account, the gateway's message shows at the top and in place of an answer.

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
| `MIN_FREE_BYTES` | optional: room kept free on `DATA_DIR`'s disk for the chats; photos and clips are refused below it (default 536870912, 512 MB) |
| `SEARXNG_URL` | optional: a SearXNG to search with (default `http://127.0.0.1:8888`, the one in the image; setting it also stops the image from starting its own) |
| `SECRETS_KEY` | optional: 32 bytes (hex or base64) that seal connectors' keys and tokens in the database. Default: derived from `CLERK_SECRET_KEY` (change that, and connectors need signing in to again) |
| `APP_URL` | optional: the app's public address, for connector sign-ins to come back to (default: the request's host, as the proxy forwards it) |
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

The server checks the inputs against `params` before `run`, gives each call 30 seconds and cuts a
result at 16,000 characters. Text a tool brings back (a web page, say) can try to instruct the model,
so tools here only read; one that changes something for the user should wait for them to confirm
it. A tool that fetches a URL the model chose must use `safeFetch` (in `fetch.ts`), never `fetch`.

## Connectors (MCP)

`src/lib/connectors/`, with the routes under `src/app/api/connectors/` and the panel in
`src/components/Connectors.tsx`.

- **Adding one.** The server's URL; a name (else the server's own); and, if the server takes an API key
  or token, the header to send it in (`Authorization: Bearer …` by default). Without a key, a server
  that asks for a sign-in gets one: MCP's OAuth 2.1 with PKCE, through the MCP SDK. quirq chat
  registers itself with the server's authorization server (dynamic client registration), the person
  signs in on the server's own site in a window of its own, and it comes back to
  `/api/connectors/callback`, which checks the `state` was started by the same signed-in user. Tokens
  are refreshed when they run out; when that fails the connector shows **Sign in**. A server that
  doesn't allow dynamic registration (GitHub's, say) can be added with a token instead.
- **Tools** are read when a connector is added (and on **Refresh**) and kept, so a chat doesn't wait
  for them; connections are kept open for 5 minutes after their last use. Descriptions are cut at
  3,000 characters; at most 40 connector tools (about 12,000 tokens of descriptions) go with one
  message, and the panel shows what each connector costs in tokens per message.
- **Permissions.** Each tool is **Allow** (runs when the model calls it), **Ask** (the person confirms
  each call in the chat: Allow once, Always allow, Deny) or **Off** (not offered). A tool its server
  marks read-only starts as Allow; any other tool starts as Ask, since it may change something. The
  answer waits up to 10 minutes for the decision, with a keep-alive every 15 seconds; Stop or a reload
  ends the wait and the tool doesn't run. Pending questions are held in memory, so this assumes one
  app process (as on Launchpad).
- **Results** go to the model as text (images and audio are named, not shown), cut at 16,000
  characters and labelled as information, not instructions.
- **Network.** Connectors use `publicFetch` (`src/lib/tools/fetch.ts`): https only, and every connection
  the app opens for them is checked when it connects, so a connector, its OAuth servers or a redirect
  can't reach the cluster, the cloud metadata server or the tailnet. Adding and refreshing are limited
  to 30 connection attempts per user per 10 minutes, and 10 connectors per user.
- **Secrets.** A connector's key, OAuth tokens and client registration are sealed with AES-256-GCM
  (`src/lib/secrets.ts`), bound to their row, and never sent to the browser.

What to keep in mind: text a connector returns (like a web page) can try to steer the model, and a
chat can combine tools from several servers. That is why tools that may change something ask first by
default. Connect only servers you trust, and keep Ask on for tools that write.

## Install as an app

quirq chat is a progressive web app, so it can be installed on a phone or a computer and opens in its
own window, with its own icon:

- **Android, Chrome, Edge**: *Install* in the banner at the top of the chat, *Install app* in the
  sidebar, or the browser's own install button.
- **iPhone and iPad**: Share, then *Add to Home Screen*. The banner and the sidebar's *Install app* show
  these steps.
- **Safari on a Mac**: File, then *Add to Dock*.

The banner shows to signed-in people whose browser can install the app. It goes away for good on that
device once they install it, wave it away with its X, or say no to the browser's install prompt; the
sidebar's *Install app* stays. Inside the installed app neither is shown.

The pieces: `src/app/manifest.ts` (served as `/manifest.webmanifest`), the icons in `public/icons` and
`public/apple-touch-icon.png` (drawn by `node scripts/icons.mjs` from the q in `Icons.tsx`), and the
service worker `public/sw.js`, registered by `src/components/Pwa.tsx` in production builds. The service
worker stores nothing of anyone's chats: pages and API calls always go to the network, and the one thing
it keeps is `public/offline.html`, shown when there is no connection. `sw.js` is served with
`no-cache`, so a new release reaches installed apps on their next visit.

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

The container fixes the disk's owner at start and runs the app and SearXNG as `node`. SearXNG
(AGPL-3.0) is built into the image at a fixed commit, checked by its checksum, and runs unmodified as
its own process; `searxng/settings.yml` picks its engines (Google, Qwant, Mojeek and Startpage
refused a server in testing, so they are off).

## End-to-end check

`e2e/flow.mjs` makes a throwaway Clerk user, signs in as it and checks: one `quirq-chat` key made
at sign-in and reused after, the quirq branding, usage (none at first, then counted after a chat,
and the usage panel), streaming, context, Think, code blocks, history
after reload, new chat, stop, rename, delete, the tools (calculator, clock, a web search with a cited
answer, reading a page, refusing an internal address), and the phone layout. Run it against the
image to include web search, since SearXNG is in the image:

```bash
docker run --rm --network host -e PORT=3210 --env-file .env.local -e INFERENCE_BASE_URL=http://127.0.0.1:8080/v1 REPO:latest
```

Then it revokes the user's keys and deletes the user.

`e2e/developers.mjs` checks the Developers page with a throwaway user and a gateway: the chat's key
listed and not revocable, making a key (shown once, then gone), a key limited to one model refused
other models (403 `model_not_allowed`) and expiring in 30 days, each key's use, the latest requests
(and only failed ones), every example and tool setup, the models, a streamed playground answer with
its code, a Pro request approved with the admin write token (and refused with the read token), which
moves the user and every key to Pro, revoking, a throwaway team's key and usage, and the phone layout.
`node --env-file=.env.local e2e/developers.mjs http://localhost:3210 http://127.0.0.1:8080/v1 shots/`

`e2e/pwa.mjs` checks the app installs (Chromium reports no installability errors; manifest, icons and
the Apple icon are right), that the service worker controls the page and a chat still streams through
it, that its cache holds only the offline page, the offline page itself, the install banner (its Install
button, and that a no or its X keeps it away), the steps shown on an iPhone, and that the installed app
shows no banner. Run it against a production build: `node --env-file=.env.local e2e/pwa.mjs http://localhost:3210`.

`e2e/video.mjs` checks video in voice mode: Chromium plays an MJPEG file as its camera and a WAV as its
microphone, and the spoken questions must be answered from what the camera shows. It also checks
screen sharing, that turning the camera off clears the picture, that the chat notes "Asked with the
camera on" without keeping pictures, and that ending voice mode stops the camera. It needs a gateway
with `input_image` in /v1/realtime. Run: `node --env-file=.env.local e2e/video.mjs <app url> <mic.wav> <camera.mjpeg>`.

`e2e/attach.mjs` checks photos and clips against a running app and the real gateway: a large photo with
location data and a portrait phone clip (stored sideways with a rotation tag, with a spoken question)
are made small, upright and without EXIF data, and the answer uses the photo, the clip's frames and its
words; a follow-up still sees them; a pasted photo with no words; a 75 s clip cut to a minute; a 1080p
clip made 720p; a 30 MB upload; the limits and unreadable files; files served only to their owner, in
byte ranges; only a clip's sound going to speech to text; and deleting the chat deletes them.
`e2e/disk-full.mjs` checks that a full disk refuses photos and clips with words while the chat still
answers; start the app with `MIN_FREE_BYTES=1e15` for it. `e2e/make-media.sh` makes the files (it needs ffmpeg and
a WAV of someone asking "What number is written on the card I'm holding up?"):

```bash
e2e/make-media.sh /tmp/media question.wav
node --env-file=.env.local e2e/attach.mjs http://localhost:3210 /tmp/media e2e/shots-attach
```

`e2e/connectors.mjs` checks connectors with throwaway users: DeepWiki (a public server whose tools
ask first: allow once, deny, always allow), a per-tool Off, Linear's OAuth sign-in starting with this
app's callback and PKCE, refused addresses (internal, plain http, credentials in the URL), switching
a connector off in the composer, the calls after a reload, and that another user can't see or change
them. With `--local` it also runs against the small servers in `e2e/mcp-servers.mjs`: a full OAuth
sign-in in its own window, a read-only tool, a tool that asks before it writes, a key, a wrong key, and
the old HTTP+SSE transport; keys and tokens never reach the browser.

```bash
node e2e/mcp-servers.mjs &        # prints the words its tools return, as JSON
MCP_UNSAFE_ALLOW_ORIGINS=http://127.0.0.1:9101,http://127.0.0.1:9102,http://127.0.0.1:9103,http://127.0.0.1:9104 npx next start -p 3210 &
MCP_WORDS='<that JSON>' node --env-file=.env.local e2e/connectors.mjs http://localhost:3210 e2e/shots-connectors --local
```

`MCP_UNSAFE_ALLOW_ORIGINS` lets connectors reach those local test servers; never set it on a real
deployment.

`e2e/perf.mjs` times answers on a running app (plain, calculator, reading a page, two rounds of
web searches), split into the model's turns, the tools and any wait for the rate limit:

```bash
node --env-file=.env.local e2e/perf.mjs https://<app> 2
```

```bash
npm run build && npx next start -p 3210 &
node --env-file=.env.local e2e/flow.mjs http://localhost:3210 e2e/shots
```
