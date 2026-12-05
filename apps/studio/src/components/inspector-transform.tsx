
import { useState } from "react";
import { Copy, Crosshair, Lock, LockOpen, Magnet, RotateCcw, Trash2 } from "lucide-react";
import type { CustomApparatusNode, TransformData, Vec3 } from "@forge-studio/sdk/types";
import { EmptyState, Row, Section, TextRow, ToggleRow, Vec3Input } from "./inspector-fields";
import { useStudio } from "./studio-controller";

const RAD = 180 / Math.PI;

/** Transform / object tab: works for custom apparatus, base-scene overrides, waypoints and lights. */
export function InspectorTransform() {
  const s = useStudio();
  const key = s.selection.nodeKey;
  const [uniform, setUniform] = useState(true);
  if (!key) return <EmptyState>Select an object in the viewport or outliner to edit its transform.</EmptyState>;

  const custom: CustomApparatusNode | undefined = key.startsWith("custom:") ? s.manifest.customNodes.find(n => `custom:${n.id}` === key) : undefined;
  const isWaypoint = key.startsWith("waypoint:");
  const isLight = key.startsWith("light:") || s.selection.kind === "light";
  const positionOnly = isWaypoint || key.startsWith("light:");
  const override = s.manifest.nodeOverrides[key];
  const t: TransformData = custom?.transform ?? s.selection.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const mergeKey = `transform:${key}`;
  const commitT = (next: TransformData, label: string) => s.commitTransform(key, next, label, mergeKey);

  const size = s.selection.bounds?.size ?? null;

  return (
    <div>
      <Section
        title={custom ? "Custom apparatus" : isWaypoint ? "Waypoint" : isLight ? "Light" : "Scene object"}
        actions={
          <div className="flex gap-1">
            <IconBtn label="Focus camera (F)" onClick={() => s.focus({ nodeKey: key })}>
              <Crosshair className="h-3.5 w-3.5" />
            </IconBtn>
            {!positionOnly && (
              <IconBtn label="Snap to surface below (G)" onClick={() => void s.snapSelected()}>
                <Magnet className="h-3.5 w-3.5" />
              </IconBtn>
            )}
          </div>
        }
      >
        {custom ? (
          <TextRow label="Name" value={custom.name} onChange={name => s.updateCustomNode(custom.id, n => void (n.name = name.trim() || n.name), "Rename")} />
        ) : (
          <div>
            <div className="text-sm font-semibold truncate">{s.selection.label ?? key}</div>
            <div className="font-mono text-[10px] st-faint break-all">{key}</div>
          </div>
        )}
        {size && (
          <div className="text-[10px] st-faint font-mono">
            size {size.map(v => v.toFixed(2)).join(" × ")} m
          </div>
        )}
      </Section>

      <Section
        title="Transform"
        actions={
          !custom && override?.transform ? (
            <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={() => s.resetOverride(key)} title="Reset to the original lab transform">
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          ) : custom ? (
            <button
              type="button"
              className="st-btn !h-6 !px-1.5 text-[10px]"
              onClick={() => commitT({ ...t, rotation: [0, 0, 0], scale: [1, 1, 1] }, "Reset rotation & scale")}
              title="Reset rotation and scale"
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          ) : null
        }
      >
        {custom?.locked && <p className="text-[11px] text-[var(--st-warn)]">Locked — unlock to move with the gizmo.</p>}
        <Row label="Position (m)">
          <Vec3Input
            value={isWaypoint ? [t.position[0], 0, t.position[2]] : t.position}
            step={s.gizmo.snapGrid ? s.gizmo.gridSize : 0.01}
            onChange={position => commitT({ ...t, position: isWaypoint ? [position[0], 0, position[2]] : position }, "Move")}
          />
        </Row>
        {!positionOnly && (
          <>
            <Row label="Rotation (°)">
              <Vec3Input
                value={t.rotation.map(r => r * RAD) as Vec3}
                step={15}
                precision={1}
                onChange={deg => commitT({ ...t, rotation: deg.map(d => d / RAD) as Vec3 }, "Rotate")}
              />
            </Row>
            <Row label="Scale">
              <Vec3Input
                value={t.scale}
                step={0.05}
                onChange={scale => {
                  if (uniform) {
                    const changed = scale.findIndex((v, i) => v !== t.scale[i]);
                    if (changed >= 0 && t.scale[changed] !== 0) {
                      const k = scale[changed] / t.scale[changed];
                      scale = t.scale.map(v => Number((v * k).toFixed(5))) as Vec3;
                    }
                  }
                  if (scale.some(v => v === 0)) return;
                  commitT({ ...t, scale }, "Scale");
                }}
              />
            </Row>
            <ToggleRow label="Uniform scale" checked={uniform} onChange={setUniform} />
          </>
        )}
      </Section>

      {custom ? (
        <Section title="Object">
          <ToggleRow label="Visible" checked={custom.visible} onChange={v => s.setNodeVisible(key, v)} />
          <ToggleRow label="Cast shadows" checked={custom.castShadow} onChange={v => s.updateCustomNode(custom.id, n => void (n.castShadow = v), "Cast shadows")} />
          <ToggleRow label="Receive shadows" checked={custom.receiveShadow} onChange={v => s.updateCustomNode(custom.id, n => void (n.receiveShadow = v), "Receive shadows")} />
          <div className="grid grid-cols-3 gap-1.5 pt-1">
            <button type="button" className="st-btn justify-center" onClick={() => s.toggleLock(custom.id)} title="Lock (prevents gizmo edits)">
              {custom.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
              {custom.locked ? "Unlock" : "Lock"}
            </button>
            <button type="button" className="st-btn justify-center" onClick={() => s.duplicateCustom(custom.id)} title="Duplicate (Ctrl+D)">
              <Copy className="h-3.5 w-3.5" /> Copy
            </button>
            <button type="button" className="st-btn justify-center hover:!text-[var(--st-danger)]" onClick={() => s.deleteCustom(custom.id)} title="Delete (Del)">
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
          <div className="text-[10px] st-faint font-mono break-all">asset {custom.assetId}</div>
        </Section>
      ) : !isWaypoint && !key.startsWith("light:") ? (
        <Section title="Object">
          <ToggleRow label="Visible" checked={override?.visible !== false} onChange={v => s.setNodeVisible(key, v)} hint="Hiding never deletes lab geometry" />
          {override && (
            <button type="button" className="st-btn w-full justify-center" onClick={() => s.resetOverride(key)}>
              <RotateCcw className="h-3.5 w-3.5" /> Reset all overrides
            </button>
          )}
        </Section>
      ) : null}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="st-btn !h-6 !w-6 !p-0 justify-center" onClick={onClick} title={label} aria-label={label}>
      {children}
    </button>
  );
}
