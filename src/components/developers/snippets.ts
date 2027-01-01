// Code for the Developers page: the same requests in curl, Python and JavaScript (the OpenAI SDKs), and the settings
// popular tools need. `base` is the API's address (ending in /v1); the key is read from QUIRQ_API_KEY.
export type Lang = "curl" | "python" | "js";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "curl", label: "curl" },
  { id: "python", label: "Python" },
  { id: "js", label: "JavaScript" },
];

export type Ctx = { base: string; model: string; stt: string; tts: string };
type Example = { id: string; label: string; what: string; code: (c: Ctx) => Record<Lang, string> };

const AUTH = `-H "Authorization: Bearer $QUIRQ_API_KEY"`;
const PY_CLIENT = (c: Ctx) => `import os
from openai import OpenAI

client = OpenAI(base_url="${c.base}", api_key=os.environ["QUIRQ_API_KEY"])`;
const JS_CLIENT = (c: Ctx) => `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${c.base}", apiKey: process.env.QUIRQ_API_KEY });`;
const ASK = "Write a haiku about the sea.";

export const EXAMPLES: Example[] = [
  {
    id: "chat",
    label: "Chat",
    what: "Ask once and get the whole answer. reasoning_effort sets how long the model thinks first: none, low, high or xhigh.",
    code: (c) => ({
      curl: `curl ${c.base}/chat/completions \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${c.model}",
    "reasoning_effort": "low",
    "messages": [{"role": "user", "content": "${ASK}"}]
  }'`,
      python: `${PY_CLIENT(c)}

reply = client.chat.completions.create(
    model="${c.model}",
    reasoning_effort="low",
    messages=[{"role": "user", "content": "${ASK}"}],
)
print(reply.choices[0].message.content)`,
      js: `${JS_CLIENT(c)}

const reply = await client.chat.completions.create({
  model: "${c.model}",
  reasoning_effort: "low",
  messages: [{ role: "user", content: "${ASK}" }],
});
console.log(reply.choices[0].message.content);`,
    }),
  },
  {
    id: "stream",
    label: "Stream",
    what: "Get the answer word by word as it is written. The model's thinking streams first, in delta.reasoning.",
    code: (c) => ({
      curl: `curl -N ${c.base}/chat/completions \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${c.model}",
    "stream": true,
    "messages": [{"role": "user", "content": "${ASK}"}]
  }'`,
      python: `${PY_CLIENT(c)}

stream = client.chat.completions.create(
    model="${c.model}",
    messages=[{"role": "user", "content": "${ASK}"}],
    stream=True,
)
for chunk in stream:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="", flush=True)`,
      js: `${JS_CLIENT(c)}

const stream = await client.chat.completions.create({
  model: "${c.model}",
  messages: [{ role: "user", content: "${ASK}" }],
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? "");`,
    }),
  },
  {
    id: "tools",
    label: "Tool calling",
    what: "Give the model functions it may call. It answers with the call; you run it and send back the result.",
    code: (c) => ({
      curl: `curl ${c.base}/chat/completions \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${c.model}",
    "messages": [{"role": "user", "content": "Do I need an umbrella in Amsterdam today?"}],
    "tools": [{
      "type": "function",
      "function": {
        "name": "get_weather",
        "description": "The current weather in a city.",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}
      }
    }]
  }'`,
      python: `import json
${PY_CLIENT(c)}

tools = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "The current weather in a city.",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]},
    },
}]
messages = [{"role": "user", "content": "Do I need an umbrella in Amsterdam today?"}]

reply = client.chat.completions.create(model="${c.model}", messages=messages, tools=tools)
call = reply.choices[0].message.tool_calls[0]
print(call.function.name, json.loads(call.function.arguments))

# Run the tool yourself, then send its result back for the final answer.
messages += [reply.choices[0].message,
             {"role": "tool", "tool_call_id": call.id, "content": json.dumps({"rain": "80%"})}]
final = client.chat.completions.create(model="${c.model}", messages=messages, tools=tools)
print(final.choices[0].message.content)`,
      js: `${JS_CLIENT(c)}

const tools = [{
  type: "function",
  function: {
    name: "get_weather",
    description: "The current weather in a city.",
    parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  },
}];
const messages = [{ role: "user", content: "Do I need an umbrella in Amsterdam today?" }];

const reply = await client.chat.completions.create({ model: "${c.model}", messages, tools });
const call = reply.choices[0].message.tool_calls[0];
console.log(call.function.name, JSON.parse(call.function.arguments));

// Run the tool yourself, then send its result back for the final answer.
messages.push(reply.choices[0].message, { role: "tool", tool_call_id: call.id, content: JSON.stringify({ rain: "80%" }) });
const final = await client.chat.completions.create({ model: "${c.model}", messages, tools });
console.log(final.choices[0].message.content);`,
    }),
  },
  {
    id: "image",
    label: "Images",
    what: "Show the model a photo with your question, as a data: URL (JPEG, PNG or WebP).",
    code: (c) => ({
      curl: `# The photo goes into the request body as base64, so write the body to a file first.
{ printf '{"model": "${c.model}", "messages": [{"role": "user", "content": [{"type": "text", "text": "What is in this photo?"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,'
  base64 < photo.jpg | tr -d '\\n'
  printf '"}}]}]}'; } > body.json

curl ${c.base}/chat/completions \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  --data-binary @body.json`,
      python: `import base64
${PY_CLIENT(c)}

with open("photo.jpg", "rb") as f:
    photo = base64.b64encode(f.read()).decode()

reply = client.chat.completions.create(
    model="${c.model}",
    messages=[{"role": "user", "content": [
        {"type": "text", "text": "What is in this photo?"},
        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{photo}"}},
    ]}],
)
print(reply.choices[0].message.content)`,
      js: `import fs from "node:fs";
${JS_CLIENT(c)}

const photo = fs.readFileSync("photo.jpg").toString("base64");
const reply = await client.chat.completions.create({
  model: "${c.model}",
  messages: [{
    role: "user",
    content: [
      { type: "text", text: "What is in this photo?" },
      { type: "image_url", image_url: { url: \`data:image/jpeg;base64,\${photo}\` } },
    ],
  }],
});
console.log(reply.choices[0].message.content);`,
    }),
  },
  {
    id: "stt",
    label: "Speech to text",
    what: "Send an audio file (mp3, wav, m4a, webm and more) and get back what was said.",
    code: (c) => ({
      curl: `curl ${c.base}/audio/transcriptions \\
  ${AUTH} \\
  -F model=${c.stt} \\
  -F file=@audio.mp3`,
      python: `${PY_CLIENT(c)}

with open("audio.mp3", "rb") as f:
    text = client.audio.transcriptions.create(model="${c.stt}", file=f)
print(text.text)`,
      js: `import fs from "node:fs";
${JS_CLIENT(c)}

const text = await client.audio.transcriptions.create({ model: "${c.stt}", file: fs.createReadStream("audio.mp3") });
console.log(text.text);`,
    }),
  },
  {
    id: "tts",
    label: "Text to speech",
    what: "Turn text into speech. Voices include af_heart, af_bella and am_adam; formats mp3, wav, opus, flac, aac and pcm.",
    code: (c) => ({
      curl: `curl ${c.base}/audio/speech \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${c.tts}", "voice": "af_heart", "input": "Hello from quirq!", "response_format": "mp3"}' \\
  --output hello.mp3`,
      python: `${PY_CLIENT(c)}

with client.audio.speech.with_streaming_response.create(
    model="${c.tts}", voice="af_heart", input="Hello from quirq!", response_format="mp3",
) as speech:
    speech.stream_to_file("hello.mp3")`,
      js: `import fs from "node:fs";
${JS_CLIENT(c)}

const speech = await client.audio.speech.create({ model: "${c.tts}", voice: "af_heart", input: "Hello from quirq!", response_format: "mp3" });
fs.writeFileSync("hello.mp3", Buffer.from(await speech.arrayBuffer()));`,
    }),
  },
  {
    id: "usage",
    label: "Usage",
    what: "What you have used and have left, and your latest requests. These routes are quirq's own, so they use plain HTTP.",
    code: (c) => ({
      curl: `# tokens used and left in each window, per model
curl "${c.base}/usage?days=1" ${AUTH}

# your latest requests, newest first (?status=error for failed ones only)
curl "${c.base}/usage/requests?limit=20" ${AUTH}`,
      python: `import os
import requests

headers = {"Authorization": f"Bearer {os.environ['QUIRQ_API_KEY']}"}
usage = requests.get("${c.base}/usage", headers=headers).json()
for w in usage["limits"]["tokens"]:
    print(f"{w['window']}: {w['used']:,} of {w['limit']:,} tokens used")`,
      js: `const res = await fetch("${c.base}/usage", { headers: { Authorization: \`Bearer \${process.env.QUIRQ_API_KEY}\` } });
const usage = await res.json();
for (const w of usage.limits.tokens) console.log(\`\${w.window}: \${w.used} of \${w.limit} tokens used\`);`,
    }),
  },
];

/** The playground's request, as code. */
export function playgroundCode(
  c: Ctx,
  r: { model: string; system: string; messages: { role: string; content: string }[]; effort: string; temperature: number | null; maxTokens: number | null },
): Record<Lang, string> {
  const messages = [...(r.system ? [{ role: "system", content: r.system }] : []), ...r.messages];
  const extra: [string, unknown][] = [];
  if (r.effort) extra.push(["reasoning_effort", r.effort]);
  if (r.temperature !== null) extra.push(["temperature", r.temperature]);
  if (r.maxTokens !== null) extra.push(["max_tokens", r.maxTokens]);
  const body = { model: r.model, ...Object.fromEntries(extra), messages };
  const json = JSON.stringify(body, null, 2);
  const shellJson = json.replace(/'/g, "'\\''");
  const pyMessages = JSON.stringify(messages, null, 4)
    .replace(/\n/g, "\n    ")
    .replace(/\btrue\b/g, "True")
    .replace(/\bfalse\b/g, "False")
    .replace(/\bnull\b/g, "None");
  const pyExtra = extra.map(([k, v]) => `    ${k}=${JSON.stringify(v)},\n`).join("");
  const jsMessages = JSON.stringify(messages, null, 2).replace(/\n/g, "\n  ");
  const jsExtra = extra.map(([k, v]) => `  ${k}: ${JSON.stringify(v)},\n`).join("");
  return {
    curl: `curl ${c.base}/chat/completions \\
  ${AUTH} \\
  -H "Content-Type: application/json" \\
  -d '${shellJson}'`,
    python: `${PY_CLIENT(c)}

reply = client.chat.completions.create(
    model=${JSON.stringify(r.model)},
${pyExtra}    messages=${pyMessages},
)
print(reply.choices[0].message.content)`,
    js: `${JS_CLIENT(c)}

const reply = await client.chat.completions.create({
  model: ${JSON.stringify(r.model)},
${jsExtra}  messages: ${jsMessages},
});
console.log(reply.choices[0].message.content);`,
  };
}

export type Tool = { id: string; name: string; steps: string[]; file?: string; code: (c: Ctx & { title: string }) => string };

export const TOOLS: Tool[] = [
  {
    id: "opencode",
    name: "opencode",
    file: "opencode.json",
    steps: [
      "Save this as opencode.json in your project, or merge it into ~/.config/opencode/opencode.json.",
      "Set QUIRQ_API_KEY in your shell, start opencode and pick the model with /models.",
    ],
    code: (c) => `{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "quirq": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "quirq inference",
      "options": {
        "baseURL": "${c.base}",
        "apiKey": "{env:QUIRQ_API_KEY}"
      },
      "models": {
        "${c.model}": { "name": "${c.title}", "tool_call": true, "reasoning": true }
      }
    }
  }
}`,
  },
  {
    id: "continue",
    name: "Continue",
    file: "~/.continue/config.yaml",
    steps: ["Add this model to Continue's config.yaml (VS Code or JetBrains), with your key in place of the placeholder.", "Pick it in Continue's model menu."],
    code: (c) => `name: quirq
version: 1.0.0
schema: v1
models:
  - name: ${c.title} (quirq)
    provider: openai
    model: ${c.model}
    apiBase: ${c.base}
    apiKey: <your quirq key>
    roles:
      - chat
      - edit
      - apply`,
  },
  {
    id: "cursor",
    name: "Cursor",
    steps: [
      "Open Cursor Settings → Models.",
      "Under API Keys, turn on OpenAI API Key and paste your quirq key.",
      "Turn on Override OpenAI Base URL and enter the address below.",
      "Add a custom model with the name below, and turn it on. Chat and agent use it when you pick it; Tab completion keeps using Cursor's own models.",
    ],
    code: (c) => `Base URL:  ${c.base}
Model:     ${c.model}`,
  },
  {
    id: "aider",
    name: "Aider",
    steps: ["Aider talks to any OpenAI-compatible API. Set these two variables, then start it with the model name prefixed by openai/."],
    code: (c) => `export OPENAI_API_BASE=${c.base}
export OPENAI_API_KEY=$QUIRQ_API_KEY
aider --model openai/${c.model}`,
  },
  {
    id: "langchain",
    name: "LangChain",
    steps: ["Use ChatOpenAI with the API's address (pip install langchain-openai, or npm install @langchain/openai)."],
    code: (c) => `# Python
import os
from langchain_openai import ChatOpenAI

llm = ChatOpenAI(model="${c.model}", base_url="${c.base}", api_key=os.environ["QUIRQ_API_KEY"])
print(llm.invoke("${ASK}").content)

// JavaScript
import { ChatOpenAI } from "@langchain/openai";

const llm = new ChatOpenAI({ model: "${c.model}", apiKey: process.env.QUIRQ_API_KEY, configuration: { baseURL: "${c.base}" } });
console.log((await llm.invoke("${ASK}")).content);`,
  },
  {
    id: "other",
    name: "Anything else",
    steps: ["Any app that lets you set an OpenAI-compatible endpoint works: give it these three settings."],
    code: (c) => `Base URL:  ${c.base}
API key:   your quirq key
Model:     ${c.model}`,
  },
];
