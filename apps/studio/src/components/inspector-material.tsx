
import { RotateCcw } from "lucide-react";
import type { MaterialOverride } from "@forge-studio/sdk/types";
import { ColorRow, EmptyState, NumberInput, Row, Section, SelectRow, SliderRow, ToggleRow } from "./inspector-fields";
import { useStudio } from "./studio-controller";

type TextureSlot = "mapAssetId" | "normalMapAssetId" | "roughnessMapAssetId";

const SLOTS: { slot: TextureSlot; label: string }[] = [
  { slot: "mapAssetId", label: "Albedo map" },
  { slot: "normalMapAssetId", label: "Normal map" },
  { slot: "roughnessMapAssetId", label: "Roughness map" },
];

/** Material tab: recolor / PBR tweaks / textures. Always edits per-instance clones in the lab. */
export function InspectorMaterial() {
  const s = useStudio();
  const key = s.selection.nodeKey;
  if (!key) return <EmptyState>Select an object to recolor or retexture it.</EmptyState>;
  if (key.startsWith("waypoint:") || key.startsWith("light:") || s.selection.kind === "light") {
    return <EmptyState>Waypoints and lights have no surface material. Use the Lights tab for light colour.</EmptyState>;
  }
  const summary = s.selection.material;
  if (!summary || summary.meshCount === 0) return <EmptyState>This object has no meshes to edit.</EmptyState>;

  const custom = key.startsWith("custom:") ? s.manifest.customNodes.find(n => `custom:${n.id}` === key) : undefined;
  const current: MaterialOverride = (custom ? custom.materialOverride : s.manifest.nodeOverrides[key]?.materialOverride) ?? {};
  const textures = s.assets.filter(a => a.category === "texture");

  const update = (patch: Partial<MaterialOverride>, label: string, merge = true) =>
    s.commit(
      label,
      m => {
        if (custom) {
          const node = m.customNodes.find(n => n.id === custom.id);
          if (node) node.materialOverride = { ...(node.materialOverride ?? {}), ...patch };
        } else {
          const o = (m.nodeOverrides[key] ??= { targetKey: key });
          o.materialOverride = { ...(o.materialOverride ?? {}), ...patch };
        }
      },
      merge ? `material:${key}:${Object.keys(patch).join(",")}` : undefined,
    );

  const reset = () =>
    s.commit("Reset material", m => {
      if (custom) {
        const node = m.customNodes.find(n => n.id === custom.id);
        if (node) delete node.materialOverride;
        return;
      }
      const o = m.nodeOverrides[key];
      if (!o) return;
      delete o.materialOverride;
      const { targetKey: _t, ...rest } = o;
      void _t;
      if (Object.keys(rest).length === 0) delete m.nodeOverrides[key];
    });

  const v = <K extends keyof MaterialOverride>(k: K, fallback: NonNullable<MaterialOverride[K]>): NonNullable<MaterialOverride[K]> =>
    (current[k] ?? (summary as unknown as Record<string, unknown>)[k] ?? fallback) as NonNullable<MaterialOverride[K]>;
  const hasOverride = Object.keys(current).length > 0;
  const repeat = current.uvRepeat ?? [1, 1];

  return (
    <div>
      <Section
        title="Surface"
        actions={
          hasOverride ? (
            <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={reset} title="Restore the original material">
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          ) : null
        }
      >
        <p className="text-[10px] st-faint">
          {summary.meshCount} mesh{summary.meshCount === 1 ? "" : "es"} · edits apply to cloned materials only.
        </p>
        <ColorRow label="Base color" value={v("color", "#ffffff")} onChange={color => update({ color }, "Material color")} />
        <SliderRow label="Roughness" value={v("roughness", 0.5)} min={0} max={1} onChange={roughness => update({ roughness }, "Roughness")} />
        <SliderRow label="Metalness" value={v("metalness", 0)} min={0} max={1} onChange={metalness => update({ metalness }, "Metalness")} />
        <SliderRow label="Opacity" value={v("opacity", 1)} min={0.05} max={1} onChange={opacity => update({ opacity, transparent: opacity < 1 }, "Opacity")} />
        <ToggleRow label="Wireframe" checked={v("wireframe", false)} onChange={wireframe => update({ wireframe }, "Wireframe", false)} />
      </Section>

      <Section title="Emission">
        <ColorRow label="Emissive" value={v("emissive", "#000000")} onChange={emissive => update({ emissive }, "Emissive color")} />
        <SliderRow label="Intensity" value={v("emissiveIntensity", 0)} min={0} max={5} step={0.05} onChange={emissiveIntensity => update({ emissiveIntensity }, "Emissive intensity")} />
      </Section>

      <Section title="Textures">
        {textures.length === 0 ? (
          <p className="text-[11px] st-faint">Import .png / .jpg / .webp textures from the Assets tab to use them here.</p>
        ) : (
          <>
            {SLOTS.map(({ slot, label }) => (
              <SelectRow
                key={slot}
                label={label}
                value={current[slot] ?? ""}
                options={[{ value: "", label: "— original —" }, ...textures.map(t => ({ value: t.id, label: t.name }))]}
                onChange={id => update({ [slot]: id || null } as Partial<MaterialOverride>, label, false)}
              />
            ))}
            <Row label="UV repeat">
              <NumberInput label="U repeat" value={repeat[0]} step={0.25} min={0.01} onChange={u => update({ uvRepeat: [u, repeat[1]] }, "UV repeat")} />
              <NumberInput label="V repeat" value={repeat[1]} step={0.25} min={0.01} onChange={vv => update({ uvRepeat: [repeat[0], vv] }, "UV repeat")} />
            </Row>
          </>
        )}
      </Section>
    </div>
  );
}
