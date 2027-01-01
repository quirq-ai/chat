"use client";
// A block of code with a copy button, and optionally a choice of language that every block on the page shares.
import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon } from "../Icons";
import { LANGS, type Lang } from "./snippets";

const KEY = "quirq.dev.lang";
const listeners = new Set<(l: Lang) => void>();

/** The language the reader picked last, on any block: remembered in this browser. */
export function useLang(): [Lang, (l: Lang) => void] {
  const [lang, setLang] = useState<Lang>("curl");
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    if (saved === "curl" || saved === "python" || saved === "js") setLang(saved);
    listeners.add(setLang);
    return () => void listeners.delete(setLang);
  }, []);
  const pick = (l: Lang) => {
    localStorage.setItem(KEY, l);
    listeners.forEach((f) => f(l));
  };
  return [lang, pick];
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="code-copy"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
      <span>{done ? "Copied" : label}</span>
    </button>
  );
}

export function Code({ code, title }: { code: string; title?: string }) {
  return (
    <div className="code">
      <div className="code-head">
        <span className="code-title">{title}</span>
        <CopyButton text={code} />
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** The same code in each language, with tabs to switch. */
export function LangCode({ code }: { code: Record<Lang, string> }) {
  const [lang, setLang] = useLang();
  return (
    <div className="code">
      <div className="code-head">
        <div className="code-tabs" role="tablist" aria-label="Language">
          {LANGS.map((l) => (
            <button key={l.id} type="button" role="tab" aria-selected={lang === l.id} onClick={() => setLang(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
        <CopyButton text={code[lang]} />
      </div>
      <pre>
        <code>{code[lang]}</code>
      </pre>
    </div>
  );
}
