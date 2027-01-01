"use client";
// Models: every model the API serves right now, what it does, and where to start with it.
import { CopyButton } from "./Code";
import { KIND_LABEL, infoFor } from "./catalog";
import type { Ctx } from "./snippets";

const ORDER = ["chat", "transcription", "speech", "embedding"];
/** Chat models first, then speech to text, text to speech and embeddings; by name within each. */
const byKind = (a: string, b: string) => ORDER.indexOf(infoFor(a).kind) - ORDER.indexOf(infoFor(b).kind) || a.localeCompare(b);

export function Models({ models, ctx, onExample, onPlay }: { models: string[]; ctx: Ctx; onExample: (id: string) => void; onPlay: () => void }) {
  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Models</h1>
          <p className="dev-lead">What the API serves right now. Use the name in the request&apos;s model field.</p>
        </div>
      </div>
      {models.length === 0 && <p className="form-error">Could not read the models: the API did not answer. Try again in a minute.</p>}
      <div className="model-grid">
        {[...models].sort(byKind).map((id) => {
          const m = infoFor(id);
          return (
            <article key={id} className="model-card" data-testid={`model-${id}`}>
              <div className="model-top">
                <span className="pill pill--quiet">{KIND_LABEL[m.kind]}</span>
                <span className="status status--ok">● Running</span>
              </div>
              <h2>{m.title}</h2>
              <div className="model-id">
                <code>{id}</code>
                <CopyButton text={id} />
              </div>
              <p>{m.about}</p>
              {m.abilities.length > 0 && (
                <ul className="chips">
                  {m.abilities.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
              <p className="model-endpoint">
                <code>POST {ctx.base.replace(/^https?:\/\/[^/]+/, "")}{m.endpoint}</code>
              </p>
              <div className="form-actions model-actions">
                {m.kind === "chat" && (
                  <button type="button" className="btn btn--ghost btn--small" onClick={onPlay}>
                    Try in playground
                  </button>
                )}
                {m.example && (
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => onExample(m.example)}>
                    Example code
                  </button>
                )}
              </div>
            </article>
          );
        })}
        <article className="model-card">
          <div className="model-top">
            <span className="pill pill--quiet">Voice</span>
          </div>
          <h2>Voice calls</h2>
          <p>
            <code>/v1/realtime</code> runs a whole spoken conversation over one WebSocket: your audio in, speech to text, the model&apos;s answer,
            and its speech back, sentence by sentence, with turn detection. It takes the same keys. quirq chat&apos;s voice mode is built on it.
          </p>
        </article>
      </div>
    </>
  );
}
