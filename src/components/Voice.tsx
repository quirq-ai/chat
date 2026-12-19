"use client";
// Voice mode: talk with the model out loud. The microphone streams to the gateway's realtime API
// (straight from the browser, with a one-minute single-use secret from /api/voice/session). The
// server decides when you have finished talking, answers with Qwen4 and speaks the answer back
// sentence by sentence. Talk over it to interrupt. Each exchange is saved in the chat as text.
import { useEffect, useRef, useState } from "react";
import { CloseIcon, MicIcon, MicOffIcon } from "./Icons";

type Phase = "connecting" | "listening" | "hearing" | "thinking" | "speaking" | "error";
export type SavedTurn = {
  conversationId: string;
  title: string | null;
  user: string;
  assistant: string;
  stopped: boolean;
  userMessageId: number;
  assistantMessageId: number;
};

const OUT_RATE = 24000;
const LABEL: Record<Phase, string> = {
  connecting: "Connecting…",
  listening: "Listening",
  hearing: "Listening",
  thinking: "Thinking…",
  speaking: "Speaking · talk to interrupt",
  error: "Voice stopped",
};

export function VoiceMode({
  ctx,
  conversationId,
  onSaved,
  onClose,
}: {
  ctx: AudioContext;
  conversationId: string | null;
  onSaved: (t: SavedTurn) => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [said, setSaid] = useState("");
  const [reply, setReply] = useState("");
  const mutedRef = useRef(false);
  const orbRef = useRef<HTMLDivElement>(null);
  const savedRef = useRef(onSaved);
  savedRef.current = onSaved;

  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let stream: MediaStream | null = null;
    let frame = 0;
    let phaseNow: Phase = "connecting";
    const go = (p: Phase) => {
      if (phaseNow === "error") return;
      phaseNow = p;
      setPhase(p);
    };
    const fail = (message: string) => {
      setError(message);
      go("error");
      phaseNow = "error";
    };

    // ---- playback of the reply (24 kHz PCM) on the shared context
    const out = ctx.createGain();
    const outLevel = ctx.createAnalyser();
    outLevel.fftSize = 512;
    out.connect(outLevel).connect(ctx.destination);
    let sources: AudioBufferSourceNode[] = [];
    let playUntil = 0;
    let odd: Uint8Array | null = null; // a byte left over from a chunk that split a sample
    let dropping: string | null = null; // the interrupted reply: its late audio is dropped
    let playing: string | null = null;

    const stopPlayback = () => {
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          /* already ended */
        }
      }
      sources = [];
      playUntil = 0;
      odd = null;
    };
    const play = (data: ArrayBuffer) => {
      let bytes = new Uint8Array(data);
      if (odd) {
        const joined = new Uint8Array(odd.length + bytes.length);
        joined.set(odd);
        joined.set(bytes, odd.length);
        bytes = joined;
        odd = null;
      }
      if (bytes.length % 2) {
        odd = bytes.slice(-1);
        bytes = bytes.slice(0, -1);
      }
      if (!bytes.length) return;
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
      const buf = ctx.createBuffer(1, pcm.length, OUT_RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(out);
      const at = Math.max(ctx.currentTime + 0.03, playUntil);
      src.start(at);
      playUntil = at + buf.duration;
      sources.push(src);
      src.onended = () => (sources = sources.filter((s) => s !== src));
    };

    // ---- what each reply was, to save it when it ends
    const turns = new Map<string, { user: string; text: string; saved: boolean }>();
    let chain: Promise<unknown> = Promise.resolve();
    let convId = conversationId;
    const save = (id: string, assistant: string, stopped: boolean) => {
      const t = turns.get(id);
      if (!t || t.saved || !t.user) return;
      t.saved = true;
      chain = chain.then(async () => {
        try {
          const res = await fetch("/api/voice/turn", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ conversationId: convId, user: t.user, assistant, stopped }),
          });
          if (!res.ok) return;
          const body = (await res.json()) as Omit<SavedTurn, "user" | "assistant" | "stopped">;
          convId = body.conversationId;
          savedRef.current({ ...body, user: t.user, assistant, stopped });
        } catch {
          /* the next exchange still works; this one is just not in the chat */
        }
      });
    };

    const onEvent = (ev: Record<string, unknown>) => {
      const id = typeof ev.response_id === "string" ? ev.response_id : "";
      switch (ev.type) {
        case "session.created":
          go("listening");
          break;
        case "input_audio.speech_started":
          if (ev.interrupted) {
            dropping = playing;
            stopPlayback();
          }
          go("hearing");
          break;
        case "input_audio.speech_stopped":
          go("thinking");
          break;
        case "transcript":
          turns.set(id, { user: String(ev.text || ""), text: "", saved: false });
          setSaid(String(ev.text || ""));
          setReply("");
          setNotice(null);
          break;
        case "response.text.delta": {
          const t = turns.get(id);
          if (t && id !== dropping) {
            t.text += String(ev.delta || "");
            setReply(t.text);
          }
          break;
        }
        case "response.audio.start":
          if (id !== dropping) {
            dropping = null;
            playing = id;
          }
          break;
        case "response.interrupted":
          save(id, String(ev.heard_text || ""), true);
          setReply(String(ev.heard_text || ""));
          break;
        case "response.done": {
          const t = turns.get(id);
          if (ev.status === "completed" && t) save(id, t.text, false);
          if (ev.status === "empty") setNotice("I didn't catch that.");
          if (phaseNow === "thinking" && ev.status !== "completed") go("listening");
          break;
        }
        case "error":
          setNotice(String(ev.message || "Something went wrong with that answer."));
          if (phaseNow === "thinking") go("listening");
          break;
      }
    };

    // ---- the orb follows your voice while listening and the reply while speaking
    const micLevel = ctx.createAnalyser();
    micLevel.fftSize = 512;
    const level = (a: AnalyserNode) => {
      const d = new Float32Array(a.fftSize);
      a.getFloatTimeDomainData(d);
      let s = 0;
      for (const v of d) s += v * v;
      return Math.sqrt(s / d.length);
    };
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const speaking = ctx.currentTime < playUntil - 0.02;
      if (speaking && (phaseNow === "thinking" || phaseNow === "listening")) go("speaking");
      if (!speaking && phaseNow === "speaking") go("listening");
      const v = phaseNow === "speaking" ? level(outLevel) : mutedRef.current ? 0 : level(micLevel);
      orbRef.current?.style.setProperty("--level", String(Math.min(1, v * 6)));
    };

    (async () => {
      try {
        await ctx.resume();
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          });
        } catch {
          return fail("Allow the microphone for this site to talk with quirq.");
        }
        if (closed) return;
        await ctx.audioWorklet.addModule("/voice-worklet.js");
        const res = await fetch("/api/voice/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ conversationId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
        const session = (await res.json()) as { url?: string; clientSecret?: string; error?: string };
        if (!res.ok || !session.url || !session.clientSecret) return fail(session.error || "Voice is not available right now.");
        if (closed) return;
        ws = new WebSocket(`${session.url}?client_secret=${encodeURIComponent(session.clientSecret)}`);
        ws.binaryType = "arraybuffer";
        ws.onmessage = (m) => {
          if (typeof m.data === "string") onEvent(JSON.parse(m.data));
          else if (!dropping) play(m.data as ArrayBuffer);
        };
        ws.onclose = () => {
          if (!closed) fail("The voice connection closed.");
        };
        const mic = ctx.createMediaStreamSource(stream);
        const pcm = new AudioWorkletNode(ctx, "pcm16k");
        const sink = ctx.createGain();
        sink.gain.value = 0;
        mic.connect(micLevel);
        mic.connect(pcm).connect(sink).connect(ctx.destination);
        pcm.port.onmessage = (m) => {
          if (ws?.readyState !== WebSocket.OPEN) return;
          // muted: send silence, so a turn in progress still ends
          ws.send(mutedRef.current ? new ArrayBuffer((m.data as ArrayBuffer).byteLength) : (m.data as ArrayBuffer));
        };
        frame = requestAnimationFrame(tick);
      } catch {
        fail("Voice could not start in this browser.");
      }
    })();

    return () => {
      closed = true;
      cancelAnimationFrame(frame);
      ws?.close();
      stopPlayback();
      stream?.getTracks().forEach((t) => t.stop());
      void ctx.close();
    };
  }, [ctx, conversationId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="voice" role="dialog" aria-modal="true" aria-label="Voice mode">
      <div className="voice-stage">
        <div ref={orbRef} className={`voice-orb voice-orb--${phase}`} aria-hidden="true">
          <i />
        </div>
        <p className="voice-status" aria-live="polite">
          {muted && phase !== "error" ? "Muted" : LABEL[phase]}
        </p>
        <div className="voice-captions">
          {error ? (
            <p className="voice-error">{error}</p>
          ) : (
            <>
              {said && <p className="voice-said">{said}</p>}
              {reply && <p className="voice-reply">{reply}</p>}
              {notice && <p className="voice-notice">{notice}</p>}
              {!said && !reply && phase === "listening" && <p className="voice-hint">Say something. quirq answers when you pause.</p>}
            </>
          )}
        </div>
      </div>
      <div className="voice-controls">
        <button
          type="button"
          className={`voice-btn${muted ? " voice-btn--on" : ""}`}
          aria-pressed={muted}
          aria-label={muted ? "Unmute" : "Mute"}
          title={muted ? "Unmute" : "Mute"}
          onClick={() => {
            mutedRef.current = !mutedRef.current;
            setMuted(mutedRef.current);
          }}
          disabled={phase === "error"}
        >
          {muted ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
        </button>
        <button type="button" className="voice-btn voice-btn--end" aria-label="End voice mode" title="End (Esc)" onClick={onClose}>
          <CloseIcon size={22} />
        </button>
      </div>
    </div>
  );
}
