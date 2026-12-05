
import { useEffect, useState, type ReactNode } from "react";
import {
  Box, ChevronDown, Grid3x3, Hammer, Magnet, Moon, Move3d, Play, Redo2, RefreshCw, Rotate3d, Scale3d, Sun, Undo2, Globe, Crosshair, Plug,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui-dropdown-menu";
import { cn } from "@/lib/utils";
import { isDesktop } from "@/lib/platform";
import { TARGET_PRESETS, useStudio } from "./studio-controller";

function ToolButton({ active, title, onClick, disabled, children, className }: { active?: boolean; title: string; onClick: () => void; disabled?: boolean; children: ReactNode; className?: string }) {
  return (
    <button type="button" title={title} aria-label={title} aria-pressed={active} data-active={active ? "true" : undefined} disabled={disabled} onClick={onClick} className={cn("st-btn", className)}>
      {children}
    </button>
  );
}

export function StudioToolbar({ right }: { right?: ReactNode }) {
  const s = useStudio();
  const [draft, setDraft] = useState(s.labInput);
  useEffect(() => setDraft(s.labInput), [s.labInput]);
  const edit = s.mode === "edit";
  const statusColor = s.status === "connected" ? "var(--st-ok)" : s.status === "timeout" ? "var(--st-danger)" : "var(--st-warn)";

  return (
    <header className="h-12 shrink-0 border-b st-border st-panel flex items-center gap-2 px-2 z-30">
      {/* Brand */}
      <div className="flex items-center gap-2 pr-2 mr-1 border-r st-border h-8" title={`Forge Studio ${isDesktop() ? "(desktop)" : ""}`}>
        <span className="h-7 w-7 rounded-lg bg-gradient-to-br from-purple-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-purple-500/20">
          <Hammer className="h-4 w-4 text-white" />
        </span>
        <span className="hidden 2xl:block leading-none">
          <span className="block text-[13px] font-bold">Forge Studio</span>
          <span className="block text-[9px] uppercase tracking-[0.18em] st-faint">Studio</span>
        </span>
      </div>

      {/* Target URL picker */}
      <form
        className="flex items-center gap-1 min-w-[180px] flex-1 max-w-[560px]"
        onSubmit={e => {
          e.preventDefault();
          s.openLab(draft);
        }}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="st-btn st-btn-outline shrink-0" title="Choose the three.js app to edit">
              <Globe className="h-3.5 w-3.5" /> <span className="hidden 2xl:inline">Target</span> <ChevronDown className="h-3 w-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            <DropdownMenuLabel className="text-xs">Built in</DropdownMenuLabel>
            {TARGET_PRESETS.map(t => (
              <DropdownMenuItem key={t.url} onSelect={() => s.openLab(t.url)} className="text-xs">
                <span>
                  <span className="font-medium">{t.label}</span>
                  <span className="block text-[10px] opacity-60">{t.hint}</span>
                </span>
              </DropdownMenuItem>
            ))}
            {s.recentTargets.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs">Recent</DropdownMenuLabel>
                {s.recentTargets.map(url => (
                  <DropdownMenuItem key={url} onSelect={() => s.openLab(url)} className="text-xs font-mono truncate">
                    {url}
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={e => {
                e.preventDefault();
                s.setAttachMode(!s.attachMode);
              }}
              className="text-xs"
            >
              <Plug className="h-3.5 w-3.5 mr-1.5" />
              <span className="flex-1">
                <span className="font-medium">Zero-code attach {s.attachMode ? "on" : "off"}</span>
                <span className="block text-[10px] opacity-60">
                  {isDesktop() ? "Edit any three.js app without adding the SDK" : "Edit any localhost three.js app without adding the SDK (dev server only)"}
                </span>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="relative flex-1 min-w-0">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 h-2 w-2 rounded-full" style={{ background: statusColor }} title={`Bridge: ${s.status}`} />
          <input className={cn("st-input pl-6 font-mono", s.resolved?.attached && "pr-14")} value={draft} onChange={e => setDraft(e.target.value)} spellCheck={false} aria-label="App URL" placeholder="http://localhost:5173/  or  /sandbox.html" />
          {s.resolved?.attached && (
            <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[9px] px-1.5 py-0.5 rounded border border-cyan-400/40 text-cyan-300" title={s.resolved.frameName ? "Zero-code attach injected by the desktop app" : "Framed through the zero-code attach proxy"}>
              attach
            </span>
          )}
        </div>
        <ToolButton title="Reload app" onClick={s.reload}>
          <RefreshCw className="h-3.5 w-3.5" />
        </ToolButton>
      </form>

      {/* Edit / Playtest */}
      <div className="st-seg ml-1" role="group" aria-label="Editor mode">
        <ToolButton active={edit} title="Edit mode (P)" onClick={() => s.setMode("edit")}>
          <Box className="h-3.5 w-3.5" /> Edit
        </ToolButton>
        <ToolButton active={!edit} title="Playtest mode (P)" onClick={() => s.setMode("playtest")}>
          <Play className="h-3.5 w-3.5" /> Playtest
        </ToolButton>
      </div>

      {/* Gizmo */}
      <div className={cn("st-seg", !edit && "opacity-40 pointer-events-none")} role="group" aria-label="Transform gizmo">
        <ToolButton active={s.gizmo.mode === "translate"} title="Move (W)" onClick={() => s.setGizmo({ mode: "translate" })}>
          <Move3d className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton active={s.gizmo.mode === "rotate"} title="Rotate (E)" onClick={() => s.setGizmo({ mode: "rotate" })}>
          <Rotate3d className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton active={s.gizmo.mode === "scale"} title="Scale (R)" onClick={() => s.setGizmo({ mode: "scale" })}>
          <Scale3d className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton title={`Space: ${s.gizmo.space} (X)`} onClick={() => s.setGizmo({ space: s.gizmo.space === "world" ? "local" : "world" })}>
          <span className="text-[10px] font-semibold uppercase w-9">{s.gizmo.space}</span>
        </ToolButton>
      </div>
      <div className={cn("st-seg", !edit && "opacity-40 pointer-events-none")} role="group" aria-label="Snapping">
        <ToolButton active={s.gizmo.snapGrid !== null} title={`Grid snap (${s.gizmo.gridSize} m)`} onClick={() => s.setGizmo({ snapGrid: s.gizmo.snapGrid === null ? s.gizmo.gridSize : null })}>
          <Grid3x3 className="h-3.5 w-3.5" />
        </ToolButton>
        <select
          className="bg-transparent text-[11px] st-muted outline-none pr-1"
          value={s.gizmo.gridSize}
          aria-label="Grid size"
          onChange={e => {
            const gridSize = Number(e.target.value);
            s.setGizmo({ gridSize, snapGrid: s.gizmo.snapGrid === null ? null : gridSize });
          }}
        >
          {[0.01, 0.05, 0.1, 0.25, 0.5, 1].map(v => (
            <option key={v} value={v}>{v} m</option>
          ))}
        </select>
        <ToolButton active={s.gizmo.surfaceSnap} title="Surface snap while dragging" onClick={() => s.setGizmo({ surfaceSnap: !s.gizmo.surfaceSnap })}>
          <Magnet className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton title="Snap selection to surface below (G)" disabled={!s.selection.nodeKey} onClick={() => void s.snapSelected()}>
          <Crosshair className="h-3.5 w-3.5" />
        </ToolButton>
      </div>

      {/* History */}
      <div className="flex items-center ml-auto">
        <ToolButton title={s.historyState.undoLabel ? `Undo ${s.historyState.undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"} disabled={!s.historyState.canUndo} onClick={s.undo}>
          <Undo2 className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton title={s.historyState.redoLabel ? `Redo ${s.historyState.redoLabel} (Ctrl+Shift+Z)` : "Redo (Ctrl+Shift+Z)"} disabled={!s.historyState.canRedo} onClick={s.redo}>
          <Redo2 className="h-3.5 w-3.5" />
        </ToolButton>
      </div>

      {right}

      <ToolButton title="Toggle theme" onClick={() => s.setTheme(s.theme === "dark" ? "light" : "dark")}>
        {s.theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      </ToolButton>
    </header>
  );
}

