"use client";
// Quickstart: the API's address, how to authenticate, and the same requests in curl, Python and JavaScript.
// Tools: the settings that point popular coding tools and libraries at the API.
import { useState } from "react";
import { Code, CopyButton, LangCode } from "./Code";
import { EXAMPLES, TOOLS, type Ctx } from "./snippets";
import { infoFor } from "./catalog";

export function Quickstart({ ctx, example, setExample }: { ctx: Ctx; example: string; setExample: (id: string) => void }) {
  const ex = EXAMPLES.find((e) => e.id === example) ?? EXAMPLES[0];
  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Quickstart</h1>
          <p className="dev-lead">
            The API speaks OpenAI&apos;s format, so any OpenAI SDK or tool works: point it at the address below and give it one of your keys.
          </p>
        </div>
      </div>

      <div className="facts">
        <div className="fact">
          <span>Base URL</span>
          <code data-testid="base-url">{ctx.base}</code>
          <CopyButton text={ctx.base} />
        </div>
        <div className="fact">
          <span>Authentication</span>
          <code>Authorization: Bearer $QUIRQ_API_KEY</code>
        </div>
        <div className="fact">
          <span>Model</span>
          <code>{ctx.model}</code>
          <CopyButton text={ctx.model} />
        </div>
      </div>
      <p className="dialog-note">
        The examples read your key from QUIRQ_API_KEY: run <code>export QUIRQ_API_KEY=ak_…</code> first. For Python, <code>pip install openai</code>; for
        JavaScript, <code>npm install openai</code>.
      </p>

      <div className="seg seg--wrap" role="tablist" aria-label="Example">
        {EXAMPLES.map((e) => (
          <button key={e.id} type="button" role="tab" aria-pressed={e.id === ex.id} onClick={() => setExample(e.id)}>
            {e.label}
          </button>
        ))}
      </div>
      <p className="dev-what">{ex.what}</p>
      <LangCode code={ex.code(ctx)} />

      <section className="dev-section">
        <h2>When something is refused</h2>
        <p className="dev-lead">Errors use OpenAI&apos;s shape, so the SDKs raise the right exception. They retry 429 and 503 on their own.</p>
        <ul className="limits errors">
          <li><span><code>401 invalid_api_key</code></span><b>No key, or a key that is unknown, revoked or expired</b></li>
          <li><span><code>403 model_not_allowed</code></span><b>The key is limited to other models</b></li>
          <li><span><code>429 rate_limit</code></span><b>Too many requests a minute, or at once: wait for Retry-After</b></li>
          <li><span><code>429 token_limit</code></span><b>The tokens for 6 hours or 7 days are used: Retry-After says when they free up</b></li>
          <li><span><code>503 model_not_loaded</code></span><b>That model is not running right now; the message lists the ones that are</b></li>
        </ul>
      </section>
    </>
  );
}

export function Tools({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(TOOLS[0].id);
  const title = infoFor(ctx.model).title;
  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Use it in your tools</h1>
          <p className="dev-lead">Settings for coding tools and libraries that take an OpenAI-compatible model. Make a key first, on API keys.</p>
        </div>
      </div>
      <div className="tools">
        {TOOLS.map((t) => (
          <section key={t.id} className={`tool ${open === t.id ? "tool--open" : ""}`}>
            <button type="button" className="tool-head" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? "" : t.id)}>
              <b>{t.name}</b>
              {t.file && <code>{t.file}</code>}
            </button>
            {open === t.id && (
              <div className="tool-body">
                <ol>
                  {t.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
                <Code title={t.file ?? t.name} code={t.code({ ...ctx, title })} />
              </div>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
