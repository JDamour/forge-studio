
import { useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, Plug, ShieldAlert } from "lucide-react";
import { EXTERNAL_SDK_SNIPPET } from "@forge-studio/sdk/bridge";
import type { CameraPreset } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { useStudio } from "./studio-controller";

const PRESETS: { id: CameraPreset; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "bench", label: "Close-up" },
  { id: "top", label: "Top" },
  { id: "front", label: "Front" },
];

export function StudioViewport() {
  const s = useStudio();
  const [copied, setCopied] = useState(false);
  const src = s.resolved?.frameSrc;
  const crossOrigin = s.resolved && !s.resolved.sameOrigin;

  return (
    <div className="relative flex-1 min-w-0 min-h-0 bg-black">
      {src && (
        <iframe
          key={`${src}#${s.frameKey}#${s.resolved?.frameName ?? ""}`}
          ref={s.iframeRef}
          name={s.resolved?.frameName}
          src={src}
          onLoad={s.onFrameLoad}
          title="Live app"
          className="absolute inset-0 h-full w-full border-0"
          allow="fullscreen; autoplay"
        />
      )}

      {/* Camera pills + stats (edit mode) */}
      {s.status === "connected" && s.mode === "edit" && (
        <div className="absolute top-3 left-3 flex items-center gap-1 rounded-full bg-black/70 backdrop-blur border border-white/10 p-1 text-white">
          {PRESETS.map(p => (
            <button key={p.id} type="button" onClick={() => s.focus({ preset: p.id })} className="px-2.5 py-1 rounded-full text-[11px] text-white/70 hover:text-white hover:bg-white/10">
              {p.label}
            </button>
          ))}
        </div>
      )}
      {s.status === "connected" && s.stats && (
        <div className="absolute bottom-3 left-3 rounded-lg bg-black/70 backdrop-blur border border-white/10 px-2.5 py-1.5 font-mono text-[10px] text-white/75 flex gap-3 pointer-events-none">
          <span className={cn(s.stats.fps < 40 ? "text-amber-300" : "text-emerald-300")}>{s.stats.fps} fps</span>
          <span>{s.stats.drawCalls} calls</span>
          <span>{(s.stats.triangles / 1000).toFixed(1)}k tris</span>
          <span>{s.stats.geometries} geo</span>
          <span>{s.stats.textures} tex</span>
        </div>
      )}
      {s.status === "connected" && s.mode === "edit" && (
        <div className="absolute bottom-3 right-3 text-[10px] text-white/55 bg-black/60 backdrop-blur rounded-lg px-2.5 py-1.5 border border-white/10 pointer-events-none hidden md:block">
          <span className="2xl:hidden">Drop models here · Orbit: drag · Pan: right-drag</span>
          <span className="hidden 2xl:inline">Drop .glb / .gltf / .obj / .fbx / .hdr / .exr here · Orbit: drag · Pan: right-drag · Shift+click: parent</span>
        </div>
      )}
      {s.mode === "playtest" && s.status === "connected" && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-emerald-500/90 text-black text-[11px] font-bold shadow-lg pointer-events-none">
          PLAYTEST — press P to return to Edit
        </div>
      )}

      {/* Status overlays */}
      {s.status === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="flex items-center gap-2 rounded-xl bg-black/75 border border-white/10 px-4 py-2.5 text-xs text-white/80">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> Connecting to app…
          </div>
        </div>
      )}
      {s.status === "timeout" && (
        <div className="absolute inset-x-0 top-0 p-4 flex justify-center">
          <div role="alert" className="max-w-xl w-full rounded-2xl bg-slate-950/95 border border-amber-400/40 p-4 text-white shadow-2xl">
            <div className="flex items-start gap-3">
              {crossOrigin ? <ShieldAlert className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" /> : <AlertTriangle className="h-5 w-5 text-amber-300 shrink-0 mt-0.5" />}
              <div className="min-w-0 flex-1">
                <div className="font-bold text-sm">This page did not answer the Studio handshake</div>
                <p className="text-xs text-white/65 mt-1 leading-relaxed">
                  {s.resolved?.attached
                    ? s.resolved.frameName
                      ? "Zero-code attach found no rendering three.js scene (it must call WebGLRenderer.render with a PerspectiveCamera), or the page refused to be framed (X-Frame-Options / CSP frame-ancestors)."
                      : "The attach proxy framed the page but found no rendering three.js scene (it must call WebGLRenderer.render with a PerspectiveCamera), or the page failed to load through the proxy."
                    : crossOrigin
                      ? `It is served from ${s.resolved?.pageUrl.origin}. Either add @forge-studio/sdk to the app (below), or switch on zero-code attach to edit it without code changes.`
                      : "The page loaded but did not call registerStudioBridge()."}
                </p>
                {crossOrigin && !s.resolved?.attached && (
                  <button type="button" onClick={() => s.setAttachMode(true)} className="mt-2 inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-cyan-400/15 border border-cyan-400/40 text-cyan-200 hover:bg-cyan-400/25">
                    <Plug className="h-3.5 w-3.5" /> Try zero-code attach
                  </button>
                )}
                <div className="relative mt-3">
                  <pre className="text-[10.5px] leading-relaxed bg-black/60 border border-white/10 rounded-lg p-3 overflow-auto max-h-48 font-mono text-cyan-100/90">{EXTERNAL_SDK_SNIPPET}</pre>
                  <button
                    type="button"
                    className="absolute top-2 right-2 inline-flex items-center gap-1 text-[10px] px-2 py-1 rounded-md bg-white/10 hover:bg-white/20"
                    onClick={() => {
                      void navigator.clipboard?.writeText(EXTERNAL_SDK_SNIPPET);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <button type="button" onClick={s.reload} className="mt-3 text-xs px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20">
                  Retry
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toasts */}
      <div className="absolute top-14 right-3 space-y-1.5 w-72 pointer-events-none z-10" aria-live="polite">
        {s.toasts.map(t => (
          <div
            key={t.id}
            className={cn(
              "rounded-lg px-3 py-2 text-[11.5px] border bg-slate-950/90 backdrop-blur text-white shadow-xl",
              t.level === "success" && "border-emerald-400/50",
              t.level === "info" && "border-cyan-400/40",
              t.level === "warn" && "border-amber-400/50",
              t.level === "error" && "border-red-400/60",
            )}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
