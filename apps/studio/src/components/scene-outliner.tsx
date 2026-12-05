
import { useMemo, useState, type ReactNode } from "react";
import { Box, ChevronDown, ChevronRight, Eye, EyeOff, Lightbulb, Lock, LockOpen, MapPin, Package, Search, Shapes, Sparkles, Trash2, Undo2 } from "lucide-react";
import type { SceneNodeKind, SceneTreeNode } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { useStudio } from "./studio-controller";

const GROUPS: { kind: SceneNodeKind; label: string; icon: typeof Box }[] = [
  { kind: "custom", label: "Custom Apparatus", icon: Package },
  { kind: "room", label: "Room & Surfaces", icon: Shapes },
  { kind: "light", label: "Lighting", icon: Lightbulb },
  { kind: "interactable", label: "Interactables", icon: Sparkles },
  { kind: "object", label: "Objects", icon: Box },
];

export interface OutlinerExtras {
  /** Delete / duplicate / lock handlers for custom nodes (wired in Phase 3). */
  onDeleteCustom?: (nodeId: string) => void;
  onToggleLock?: (nodeId: string) => void;
  /** Rows for custom lights (Phase 4). */
  customLights?: { id: string; name: string; enabled: boolean }[];
  onToggleLight?: (id: string) => void;
}

export function SceneOutliner({ extras = {} }: { extras?: OutlinerExtras }) {
  const s = useStudio();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ object: true });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const selectedKey = s.selection.nodeKey;
  const q = query.trim().toLowerCase();

  const lockedById = useMemo(() => new Map(s.manifest.customNodes.map(n => [n.id, n.locked])), [s.manifest.customNodes]);
  const overridden = s.manifest.nodeOverrides;

  const { byGroup, children } = useMemo(() => {
    const keys = new Set(s.tree.map(n => n.key));
    const children = new Map<string, SceneTreeNode[]>();
    const byGroup = new Map<SceneNodeKind, SceneTreeNode[]>();
    for (const node of s.tree) {
      if (node.parentKey && keys.has(node.parentKey) && !q) {
        const list = children.get(node.parentKey) ?? [];
        list.push(node);
        children.set(node.parentKey, list);
        continue;
      }
      if (q && !node.label.toLowerCase().includes(q) && !node.key.toLowerCase().includes(q)) continue;
      // A child whose parent lives in another group still shows at its own group's root.
      const list = byGroup.get(node.kind) ?? [];
      list.push(node);
      byGroup.set(node.kind, list);
    }
    return { byGroup, children };
  }, [s.tree, q]);

  const row = (node: SceneTreeNode, depth: number): ReactNode => {
    const kids = children.get(node.key) ?? [];
    const open = expanded[node.key];
    const customId = node.customNodeId;
    const locked = customId ? lockedById.get(customId) : false;
    const hasOverride = !!overridden[node.key];
    return (
      <div key={node.key}>
        <div
          role="treeitem"
          aria-selected={selectedKey === node.key}
          data-selected={selectedKey === node.key ? "true" : undefined}
          className="st-row group flex items-center gap-1 h-7 pr-1 rounded-md cursor-pointer text-[12px]"
          style={{ paddingLeft: 6 + depth * 12 }}
          onClick={() => s.select(node.key)}
          onDoubleClick={() => s.focus({ nodeKey: node.key })}
        >
          {kids.length ? (
            <button
              type="button"
              aria-label={open ? "Collapse" : "Expand"}
              className="h-4 w-4 flex items-center justify-center st-faint"
              onClick={e => {
                e.stopPropagation();
                setExpanded(x => ({ ...x, [node.key]: !open }));
              }}
            >
              {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
          ) : (
            <span className="w-4" />
          )}
          <span className={cn("truncate flex-1", !node.visible && "opacity-40")}>{node.label}</span>
          {hasOverride && (
            <button
              type="button"
              title="Reset to original"
              className="opacity-0 group-hover:opacity-100 h-5 w-5 flex items-center justify-center st-faint hover:text-[var(--st-text)]"
              onClick={e => {
                e.stopPropagation();
                s.resetOverride(node.key);
              }}
            >
              <Undo2 className="h-3 w-3" />
            </button>
          )}
          {customId && extras.onToggleLock && (
            <button
              type="button"
              title={locked ? "Unlock" : "Lock"}
              className={cn("h-5 w-5 flex items-center justify-center", locked ? "st-accent" : "opacity-0 group-hover:opacity-100 st-faint")}
              onClick={e => {
                e.stopPropagation();
                extras.onToggleLock?.(customId);
              }}
            >
              {locked ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
            </button>
          )}
          {customId && extras.onDeleteCustom && (
            <button
              type="button"
              title="Delete"
              className="opacity-0 group-hover:opacity-100 h-5 w-5 flex items-center justify-center st-faint hover:text-[var(--st-danger)]"
              onClick={e => {
                e.stopPropagation();
                extras.onDeleteCustom?.(customId);
              }}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            title={node.visible ? "Hide" : "Show"}
            className={cn("h-5 w-5 flex items-center justify-center", node.visible ? "opacity-0 group-hover:opacity-100 st-faint" : "st-muted")}
            onClick={e => {
              e.stopPropagation();
              s.setNodeVisible(node.key, !node.visible);
            }}
          >
            {node.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
          </button>
        </div>
        {open && kids.map(k => row(k, depth + 1))}
      </div>
    );
  };

  const groupHeader = (key: string, label: string, Icon: typeof Box, count: number) => (
    <button
      type="button"
      className="w-full flex items-center gap-1.5 h-7 px-1.5 rounded-md st-row text-[11px] font-semibold"
      onClick={() => setCollapsed(c => ({ ...c, [key]: !c[key] }))}
    >
      {collapsed[key] ? <ChevronRight className="h-3 w-3 st-faint" /> : <ChevronDown className="h-3 w-3 st-faint" />}
      <Icon className="h-3.5 w-3.5 st-accent" />
      <span className="flex-1 text-left">{label}</span>
      <span className="st-faint font-normal">{count}</span>
    </button>
  );

  const waypoints = s.waypoints.filter(w => !q || w.label.toLowerCase().includes(q));

  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="p-2 border-b st-border">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 st-faint" />
          <input className="st-input pl-7" placeholder="Search scene…" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search scene" />
        </div>
      </div>
      <div className="flex-1 overflow-auto st-scroll p-1.5 space-y-0.5" role="tree" aria-label="Scene outliner">
        {!s.tree.length && <div className="text-xs st-muted p-3">{s.status === "connected" ? "Scene is empty." : "Waiting for the lab to connect…"}</div>}
        {GROUPS.map(g => {
          const nodes = byGroup.get(g.kind) ?? [];
          const lightRows = g.kind === "light" ? (extras.customLights ?? []) : [];
          if (!nodes.length && !lightRows.length) return null;
          return (
            <div key={g.kind}>
              {groupHeader(g.kind, g.label, g.icon, nodes.length + lightRows.length)}
              {!collapsed[g.kind] && (
                <div>
                  {lightRows.map(l => (
                    <div
                      key={l.id}
                      data-selected={selectedKey === `light:${l.id}` ? "true" : undefined}
                      className="st-row group flex items-center gap-1 h-7 pr-1 pl-[22px] rounded-md cursor-pointer text-[12px]"
                      onClick={() => s.select(`light:${l.id}`)}
                    >
                      <Lightbulb className="h-3 w-3 text-amber-300" />
                      <span className={cn("truncate flex-1", !l.enabled && "opacity-40")}>{l.name}</span>
                      <button type="button" title={l.enabled ? "Disable" : "Enable"} className="h-5 w-5 flex items-center justify-center st-faint" onClick={e => { e.stopPropagation(); extras.onToggleLight?.(l.id); }}>
                        {l.enabled ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                      </button>
                    </div>
                  ))}
                  {nodes.map(n => row(n, 0))}
                </div>
              )}
            </div>
          );
        })}
        {waypoints.length > 0 && (
          <div>
            {groupHeader("waypoints", "Waypoints", MapPin, waypoints.length)}
            {!collapsed.waypoints &&
              waypoints.map(w => (
                <div
                  key={w.id}
                  data-selected={selectedKey === `waypoint:${w.id}` ? "true" : undefined}
                  className="st-row flex items-center gap-1.5 h-7 pl-[22px] pr-1 rounded-md cursor-pointer text-[12px]"
                  onClick={() => s.select(`waypoint:${w.id}`)}
                  onDoubleClick={() => s.focus({ waypointId: w.id })}
                >
                  <span className="w-4 text-center">{w.icon}</span>
                  <span className="truncate">{w.label}</span>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
