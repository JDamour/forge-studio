
import { Crosshair, Eye, MapPin, Plus, RotateCcw, Trash2 } from "lucide-react";
import { diffWaypoints, makeId } from "@forge-studio/sdk/manifest";
import type { Vec3, WaypointPatch } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { EmptyState, Row, Section, TextRow, Vec3Input } from "./inspector-fields";
import { useStudio } from "./studio-controller";

const ICONS = ["📍", "🚪", "⚗️", "🧪", "🌫️", "🚿", "🧯", "🗑️", "🔬", "⚖️", "🔥", "⚠️", "🧤", "🥽", "🧑‍🔬", "📋"];

/** Travel tab: edit Quick Travel waypoints (stored as a diff against the lab's own list). */
export function InspectorWaypoints() {
  const s = useStudio();
  if (!s.ready) return <EmptyState>Connect to a lab to edit its Quick Travel points.</EmptyState>;
  if (!s.ready.capabilities.waypoints) {
    return <EmptyState>This lab does not expose a waypoint hook (setWaypoints), so Quick Travel cannot be edited here.</EmptyState>;
  }
  const base = s.ready.baseWaypoints;
  const list = s.waypoints;
  const selectedId = s.selection.nodeKey?.startsWith("waypoint:") ? s.selection.nodeKey.slice("waypoint:".length) : null;
  const baseIds = new Set(base.map(w => w.id));

  const commitList = (next: WaypointPatch[], label: string, mergeKey?: string) =>
    s.commit(label, m => void (m.waypoints = diffWaypoints(base, next)), mergeKey);
  const edit = (id: string, patch: Partial<WaypointPatch>, label: string, mergeKey?: string) =>
    commitList(
      list.map(w => (w.id === id ? { ...w, ...patch } : w)),
      label,
      mergeKey ? `wp:${id}:${mergeKey}` : undefined,
    );

  const addFromCamera = async () => {
    const cam = await s.bridgeRef.current?.request("GET_CAMERA", {}, { timeoutMs: 3000 }).catch(() => null);
    let position: Vec3 = [0, 0, 3];
    let lookAt: Vec3 = [0, 1, 0];
    if (cam) {
      if (cam.mode === "playtest") {
        position = [cam.position[0], 0, cam.position[2]];
        lookAt = cam.target;
      } else {
        // Stand ~2.2 m in front of what the editor camera is looking at, facing it.
        const dx = cam.position[0] - cam.target[0];
        const dz = cam.position[2] - cam.target[2];
        const len = Math.hypot(dx, dz) || 1;
        position = [cam.target[0] + (dx / len) * 2.2, 0, cam.target[2] + (dz / len) * 2.2];
        lookAt = [cam.target[0], Math.max(0.9, cam.target[1]), cam.target[2]];
      }
    }
    const round = (v: Vec3) => v.map(n => Math.round(n * 100) / 100) as Vec3;
    const wp: WaypointPatch = { id: makeId("wp"), label: `Point ${list.length + 1}`, icon: "📍", position: round(position), lookAt: round(lookAt) };
    await commitList([...list, wp], "Add waypoint");
    s.select(`waypoint:${wp.id}`);
  };

  const removed = base.filter(b => !list.some(w => w.id === b.id));

  return (
    <div>
      <Section
        title={`Quick Travel · ${list.length}`}
        actions={
          <button type="button" className="st-btn st-btn-primary !h-6 !px-2 text-[10px]" onClick={() => void addFromCamera()} title="Add a waypoint in front of the current view">
            <Plus className="h-3 w-3" /> From view
          </button>
        }
      >
        <p className="text-[10.5px] st-faint leading-snug">Drag the floor markers in the viewport to move them. Changes appear in the lab&apos;s Quick Travel bar and minimap.</p>
        <div className="space-y-1">
          {list.map(w => {
            const selected = w.id === selectedId;
            const changed = s.manifest.waypoints.some(p => p.id === w.id);
            return (
              <div key={w.id} className={cn("rounded-md border bg-[var(--st-panel-2)]", selected ? "border-[var(--st-accent)]" : "st-border")}>
                <div className="flex items-center gap-2 px-2 py-1.5">
                  <button type="button" className="flex items-center gap-2 flex-1 min-w-0 text-left text-xs" onClick={() => s.select(`waypoint:${w.id}`)} aria-label={`Select ${w.label}`}>
                    <span className="w-5 text-center">{w.icon}</span>
                    <span className="truncate font-medium">{w.label}</span>
                    {!baseIds.has(w.id) ? <span className="text-[9px] px-1 rounded bg-[var(--st-active)] st-accent">new</span> : changed ? <span className="text-[9px] st-faint">edited</span> : null}
                  </button>
                  <button type="button" className="st-faint hover:text-[var(--st-text)]" onClick={() => s.focus({ waypointId: w.id })} aria-label={`Preview ${w.label}`} title="Preview the view from here">
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                  {changed && baseIds.has(w.id) && (
                    <button
                      type="button"
                      className="st-faint hover:text-[var(--st-text)]"
                      onClick={() => s.commit("Reset waypoint", m => void (m.waypoints = m.waypoints.filter(p => p.id !== w.id)))}
                      aria-label={`Reset ${w.label}`}
                      title="Reset to the lab's original"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="st-faint hover:text-[var(--st-danger)]"
                    onClick={() => {
                      void commitList(list.filter(x => x.id !== w.id), "Delete waypoint");
                      if (selected) s.select(null);
                    }}
                    aria-label={`Delete ${w.label}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                {selected && (
                  <div className="px-2 pb-2 pt-2 space-y-2 border-t st-border">
                    <TextRow label="Label" value={w.label} onChange={v => edit(w.id, { label: v || w.label }, "Rename waypoint")} />
                    <div className="space-y-1">
                      <span className="st-label block">Icon</span>
                      <div className="flex flex-wrap gap-1">
                        {ICONS.map(icon => (
                          <button
                            key={icon}
                            type="button"
                            onClick={() => edit(w.id, { icon }, "Waypoint icon")}
                            className={cn("h-7 w-7 rounded border text-sm", icon === w.icon ? "border-[var(--st-accent)] bg-[var(--st-active)]" : "st-border hover:bg-[var(--st-hover)]")}
                            aria-label={`Icon ${icon}`}
                          >
                            {icon}
                          </button>
                        ))}
                      </div>
                    </div>
                    <Row label="Stand at">
                      <Vec3Input value={[w.position[0], 0, w.position[2]]} step={0.1} onChange={v => edit(w.id, { position: [v[0], 0, v[2]] }, "Move waypoint", "pos")} />
                    </Row>
                    <Row label="Look at">
                      <Vec3Input value={w.lookAt ?? [w.position[0], 1.2, w.position[2] - 1]} step={0.1} onChange={v => edit(w.id, { lookAt: v }, "Waypoint look-at", "look")} />
                    </Row>
                    <button
                      type="button"
                      className="st-btn w-full justify-center"
                      onClick={async () => {
                        const res = await s.bridgeRef.current?.request("RAYCAST_SURFACE", { ndc: [0, 0] }, { timeoutMs: 3000 }).catch(() => null);
                        if (res?.point) edit(w.id, { lookAt: res.point.map(n => Math.round(n * 100) / 100) as Vec3 }, "Waypoint look-at");
                      }}
                      title="Aim this waypoint at whatever is in the centre of the viewport"
                    >
                      <Crosshair className="h-3.5 w-3.5" /> Look at view centre
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Section>
      {removed.length > 0 && (
        <Section title="Removed lab waypoints">
          {removed.map(w => (
            <div key={w.id} className="flex items-center gap-2 text-xs">
              <MapPin className="h-3.5 w-3.5 st-faint" />
              <span className="flex-1 truncate st-muted line-through">{w.label}</span>
              <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={() => s.commit("Restore waypoint", m => void (m.waypoints = m.waypoints.filter(p => p.id !== w.id)))}>
                <RotateCcw className="h-3 w-3" /> Restore
              </button>
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}
