
import { useRef } from "react";
import { Check, RotateCcw, Upload } from "lucide-react";
import { applyEnvironmentPreset, ENVIRONMENT_PRESETS } from "@forge-studio/sdk/environment-presets";
import type { EnvironmentPatch, MaterialOverride, RoomSurfaceId, RoomSurfaces, ToneMappingId } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { currentEnvironment, updateEnvironment } from "./environment-actions";
import { ColorRow, EmptyState, Row, Section, SelectRow, SliderRow, ToggleRow, NumberInput } from "./inspector-fields";
import { useStudio } from "./studio-controller";

const SURFACE_LABELS: Record<RoomSurfaceId, string> = {
  floor: "Floor",
  walls: "Walls",
  ceiling: "Ceiling",
  benchTop: "Bench top",
  benchEdge: "Bench frame",
};

const TONE_MAPPINGS: { value: ToneMappingId; label: string }[] = [
  { value: "ACESFilmic", label: "ACES Filmic" },
  { value: "Neutral", label: "Khronos Neutral" },
  { value: "Reinhard", label: "Reinhard" },
  { value: "Linear", label: "Linear" },
];

/** Environment tab: presets, background/HDRI, fog, tone mapping, room surfaces. */
export function InspectorEnvironment() {
  const s = useStudio();
  const hdriInput = useRef<HTMLInputElement>(null);
  if (!s.ready) return <EmptyState>Connect to a lab to edit its environment.</EmptyState>;

  const env = currentEnvironment(s);
  const patched = !!s.manifest.environment;
  const caps = s.ready.capabilities;
  const hdris = s.assets.filter(a => a.category === "hdri");
  const textures = s.assets.filter(a => a.category === "texture");
  const set = <K extends keyof EnvironmentPatch>(key: K, value: EnvironmentPatch[K], label: string, merge = true) =>
    updateEnvironment(s, e => void (e[key] = value), label, merge ? `env:${String(key)}` : undefined);

  const applyPreset = (id: Parameters<typeof applyEnvironmentPreset>[0]) =>
    s.commit(`Preset: ${ENVIRONMENT_PRESETS.find(p => p.id === id)?.label ?? "Lab default"}`, m => {
      const next = applyEnvironmentPreset(id, m);
      m.environment = next.environment;
      m.lighting = next.lighting;
    });

  const surfaces: RoomSurfaces = env.roomSurfaces ?? {};
  const setSurface = (id: RoomSurfaceId, patch: Partial<MaterialOverride> | null, label: string, merge = true) =>
    updateEnvironment(
      s,
      e => {
        const rs: RoomSurfaces = { ...(e.roomSurfaces ?? {}) };
        if (patch === null) delete rs[id];
        else rs[id] = { ...(rs[id] ?? {}), ...patch };
        e.roomSurfaces = Object.keys(rs).length ? rs : undefined;
      },
      label,
      merge ? `env:surface:${id}:${patch ? Object.keys(patch).join(",") : "reset"}` : undefined,
    );

  return (
    <div>
      <Section
        title="Presets"
        actions={
          patched ? (
            <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={() => applyPreset("default")} title="Remove all environment changes">
              <RotateCcw className="h-3 w-3" /> Lab default
            </button>
          ) : null
        }
      >
        <div className="grid grid-cols-2 gap-1.5">
          {ENVIRONMENT_PRESETS.map(p => {
            const active = env.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={cn(
                  "text-left rounded-md border p-1.5 transition hover:border-[var(--st-border-strong)]",
                  active ? "border-[var(--st-accent)] bg-[var(--st-active)]" : "st-border bg-[var(--st-panel-2)]",
                )}
                title={p.description}
                aria-pressed={active}
              >
                <div className="flex h-6 rounded overflow-hidden mb-1">
                  {p.swatch.map(c => (
                    <span key={c} className="flex-1" style={{ background: c }} />
                  ))}
                </div>
                <div className="text-[11px] font-medium flex items-center gap-1">
                  {active && <Check className="h-3 w-3 st-accent" />}
                  {p.label}
                </div>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Background & IBL">
        <div className="st-seg grid grid-cols-3" role="radiogroup" aria-label="Background type">
          {(["color", "gradient", "hdri"] as const).map(t => (
            <button key={t} type="button" role="radio" aria-checked={env.backgroundType === t} data-active={env.backgroundType === t ? "true" : undefined} onClick={() => set("backgroundType", t, "Background type", false)}>
              {t === "hdri" ? "HDRI" : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
        <ColorRow label={env.backgroundType === "gradient" ? "Top" : "Color"} value={env.backgroundColor} onChange={v => set("backgroundColor", v, "Background color")} />
        {env.backgroundType === "gradient" && <ColorRow label="Bottom" value={env.backgroundColor2 ?? env.backgroundColor} onChange={v => set("backgroundColor2", v, "Background gradient")} />}

        <SelectRow
          label="HDRI map"
          value={env.hdriAssetId ?? ""}
          options={[{ value: "", label: hdris.length ? "— none —" : "— import .hdr / .exr —" }, ...hdris.map(a => ({ value: a.id, label: a.name }))]}
          onChange={id => set("hdriAssetId", id || null, id ? "Set HDRI" : "Remove HDRI", false)}
        />
        <input ref={hdriInput} type="file" accept=".hdr,.exr" className="hidden" onChange={e => e.target.files && void s.importFiles(Array.from(e.target.files)).finally(() => (e.target.value = ""))} />
        <button type="button" className="st-btn w-full justify-center" onClick={() => hdriInput.current?.click()}>
          <Upload className="h-3.5 w-3.5" /> Upload HDRI (.hdr / .exr)
        </button>
        {env.hdriAssetId && (
          <>
            <ToggleRow label="Show HDRI as background" checked={env.backgroundType === "hdri" && env.useHdriAsBackground} onChange={v => updateEnvironment(s, e => {
              e.useHdriAsBackground = v;
              if (v) e.backgroundType = "hdri";
              else if (e.backgroundType === "hdri") e.backgroundType = "color";
            }, "HDRI background")} />
            <SliderRow label="Env intensity" value={env.environmentIntensity} min={0} max={3} step={0.05} onChange={v => set("environmentIntensity", v, "Environment intensity")} />
            <SliderRow label="Blur" value={env.backgroundBlurriness} min={0} max={1} step={0.01} onChange={v => set("backgroundBlurriness", v, "Background blur")} />
          </>
        )}
      </Section>

      <Section title="Atmosphere">
        <ToggleRow label="Fog" checked={env.fogEnabled} onChange={v => set("fogEnabled", v, v ? "Enable fog" : "Disable fog", false)} />
        {env.fogEnabled && (
          <>
            <ColorRow label="Fog color" value={env.fogColor} onChange={v => set("fogColor", v, "Fog color")} />
            <Row label="Near / far">
              <NumberInput label="Fog near" value={env.fogNear} step={1} min={0} onChange={v => set("fogNear", v, "Fog near")} />
              <NumberInput label="Fog far" value={env.fogFar} step={1} min={1} onChange={v => set("fogFar", v, "Fog far")} />
            </Row>
          </>
        )}
        <SelectRow label="Tone mapping" value={env.toneMapping} options={TONE_MAPPINGS} onChange={v => set("toneMapping", v, "Tone mapping", false)} />
        <SliderRow label="Exposure" value={env.toneMappingExposure} min={0.2} max={2.5} step={0.01} onChange={v => set("toneMappingExposure", v, "Exposure")} />
        <ToggleRow label="Floor grid" checked={env.showFloorGrid} onChange={v => set("showFloorGrid", v, "Floor grid", false)} />
      </Section>

      <Section
        title="Room surfaces"
        actions={
          env.roomSurfaces ? (
            <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={() => updateEnvironment(s, e => void delete e.roomSurfaces, "Reset room surfaces")}>
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          ) : null
        }
      >
        {caps.roomSurfaces.length === 0 && <p className="text-[11px] st-faint">This lab exposes no named room surfaces.</p>}
        {caps.roomSurfaces.map(id => {
          const o = surfaces[id];
          return (
            <details key={id} className="rounded-md border st-border bg-[var(--st-panel-2)] group" open={!!o}>
              <summary className="flex items-center gap-2 px-2 py-1.5 cursor-pointer select-none text-xs font-medium list-none">
                <span className="h-3 w-3 rounded-sm border st-border" style={{ background: o?.color ?? "transparent" }} />
                {SURFACE_LABELS[id]}
                {o && (
                  <button
                    type="button"
                    className="ml-auto st-faint hover:text-[var(--st-text)]"
                    onClick={e => {
                      e.preventDefault();
                      setSurface(id, null, `Reset ${SURFACE_LABELS[id].toLowerCase()}`, false);
                    }}
                    aria-label={`Reset ${SURFACE_LABELS[id]}`}
                    title="Reset"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}
              </summary>
              <div className="px-2 pb-2 space-y-2">
                <ColorRow label="Color" value={o?.color ?? "#ffffff"} onChange={v => setSurface(id, { color: v }, `${SURFACE_LABELS[id]} color`)} />
                <SliderRow label="Roughness" value={o?.roughness ?? 0.6} min={0} max={1} onChange={v => setSurface(id, { roughness: v }, `${SURFACE_LABELS[id]} roughness`)} />
                <SliderRow label="Metalness" value={o?.metalness ?? 0} min={0} max={1} onChange={v => setSurface(id, { metalness: v }, `${SURFACE_LABELS[id]} metalness`)} />
                {textures.length > 0 && (
                  <>
                    <SelectRow
                      label="Texture"
                      value={o?.mapAssetId ?? ""}
                      options={[{ value: "", label: "— none —" }, ...textures.map(t => ({ value: t.id, label: t.name }))]}
                      onChange={v => setSurface(id, { mapAssetId: v || null }, `${SURFACE_LABELS[id]} texture`, false)}
                    />
                    <Row label="UV repeat">
                      <NumberInput label="U repeat" value={o?.uvRepeat?.[0] ?? 1} step={0.5} min={0.01} onChange={u => setSurface(id, { uvRepeat: [u, o?.uvRepeat?.[1] ?? 1] }, "UV repeat")} />
                      <NumberInput label="V repeat" value={o?.uvRepeat?.[1] ?? 1} step={0.5} min={0.01} onChange={v => setSurface(id, { uvRepeat: [o?.uvRepeat?.[0] ?? 1, v] }, "UV repeat")} />
                    </Row>
                  </>
                )}
              </div>
            </details>
          );
        })}
        {caps.accentStripes && (
          <ColorRow
            label="Neon accents"
            value={surfaces.accentStripeColor ?? "#a855f7"}
            onChange={v => updateEnvironment(s, e => void (e.roomSurfaces = { ...(e.roomSurfaces ?? {}), accentStripeColor: v }), "Accent color", "env:accent")}
          />
        )}
      </Section>
    </div>
  );
}
