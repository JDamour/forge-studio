
import { Eye, EyeOff, Lightbulb, Plus, RotateCcw, Trash2 } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { LIGHT_TYPE_LABELS, makeLightConfig, PRESET_LIGHT_PREFIX } from "@forge-studio/sdk/environment-presets";
import { makeId } from "@forge-studio/sdk/manifest";
import type { BaseLightInfo, LightConfig, LightType, Vec3 } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { updateLighting } from "./environment-actions";
import { ColorRow, EmptyState, NumberInput, Row, Section, SliderRow, TextRow, ToggleRow, Vec3Input } from "./inspector-fields";
import { useStudio } from "./studio-controller";

const RAD = 180 / Math.PI;
const ADDABLE: LightType[] = ["point", "spot", "directional", "hemisphere", "ambient"];

/** Lights tab: global brightness/shadows, lab lights, custom lights with helpers. */
export function InspectorLighting() {
  const s = useStudio();
  if (!s.ready) return <EmptyState>Connect to a lab to edit its lighting.</EmptyState>;
  const caps = s.ready.capabilities;
  const lighting = s.manifest.lighting;
  const brightness = lighting?.globalBrightness ?? 1;
  const shadows = lighting?.shadowsEnabled ?? true;
  const lights = lighting?.lights ?? [];
  const custom = lights.filter(l => !l.id.startsWith("base:"));
  const baseCfg = new Map(lights.filter(l => l.id.startsWith("base:")).map(l => [l.id.slice(5), l]));
  const selectedLightId = s.selection.nodeKey?.startsWith("light:") ? s.selection.nodeKey.slice(6) : null;

  const patchLight = (id: string, patch: Partial<LightConfig>, label: string, merge = true) =>
    updateLighting(
      s,
      l => {
        const light = l.lights.find(x => x.id === id);
        if (light) Object.assign(light, patch);
      },
      label,
      merge ? `light:${id}:${Object.keys(patch).join(",")}` : undefined,
    );

  const patchBase = (info: BaseLightInfo, patch: Partial<LightConfig>, label: string, merge = true) =>
    updateLighting(
      s,
      l => {
        const id = `base:${info.key}`;
        let cfg = l.lights.find(x => x.id === id);
        if (!cfg) {
          cfg = { id, name: info.name, type: info.type, enabled: true, color: info.color, groundColor: info.groundColor, intensity: info.intensity, castShadow: info.castShadow };
          l.lights.push(cfg);
        }
        Object.assign(cfg, patch);
      },
      label,
      merge ? `base:${info.key}:${Object.keys(patch).join(",")}` : undefined,
    );

  const addLight = async (type: LightType) => {
    const res = await s.bridgeRef.current?.request("RAYCAST_SURFACE", { ndc: [0, 0] }, { timeoutMs: 3000 }).catch(() => null);
    const p = res?.point ?? [0, 0, 0];
    const position: Vec3 = type === "directional" ? [p[0] + 4, 8, p[2] + 3] : [p[0], Math.min(3.6, p[1] + 2), p[2]];
    const id = makeId("light");
    const config = makeLightConfig(id, type, position, custom.filter(l => l.type === type).length + 1);
    if (config.target) config.target = type === "directional" ? [p[0], 0, p[2]] : [p[0], p[1], p[2]];
    await updateLighting(s, l => void l.lights.push(config), `Add ${LIGHT_TYPE_LABELS[type].toLowerCase()} light`);
    if (type !== "ambient") s.select(`light:${id}`);
  };

  return (
    <div>
      <Section
        title="Global"
        actions={
          lighting ? (
            <button type="button" className="st-btn !h-6 !px-1.5 text-[10px]" onClick={() => s.commit("Reset lighting", m => void delete m.lighting)} title="Remove all lighting changes">
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          ) : null
        }
      >
        {caps.brightness ? (
          <SliderRow label="Brightness" value={brightness} min={0.15} max={2} step={0.05} format={v => `${Math.round(v * 100)}%`} onChange={v => updateLighting(s, l => void (l.globalBrightness = v), "Brightness", "lighting:brightness")} />
        ) : (
          <p className="text-[11px] st-faint">This lab has no brightness hook.</p>
        )}
        <ToggleRow label="Shadows" checked={shadows} onChange={v => updateLighting(s, l => void (l.shadowsEnabled = v), v ? "Enable shadows" : "Disable shadows")} />
        <ToggleRow
          label="Replace lab lights"
          hint="Turns off every lab light without an override"
          checked={!!lighting?.overrideBaseLights}
          onChange={v => updateLighting(s, l => void (l.overrideBaseLights = v), v ? "Replace lab lights" : "Restore lab lights")}
        />
      </Section>

      <Section
        title={`Custom lights · ${custom.length}`}
        actions={
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="st-btn st-btn-primary !h-6 !px-2 text-[10px]">
                <Plus className="h-3 w-3" /> Add light
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className="studio-root z-50 min-w-36 rounded-md border st-border bg-[var(--st-raised)] p-1 shadow-xl text-xs">
                {ADDABLE.map(t => (
                  <DropdownMenu.Item key={t} onSelect={() => void addLight(t)} className="px-2 py-1.5 rounded cursor-pointer outline-none data-[highlighted]:bg-[var(--st-hover)]">
                    {LIGHT_TYPE_LABELS[t]}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        }
      >
        {custom.length === 0 && <p className="text-[11px] st-faint">Add a light, then drag its glowing handle in the viewport.</p>}
        {custom.map(light => (
          <LightCard
            key={light.id}
            light={light}
            selected={selectedLightId === light.id}
            onSelect={() => s.select(`light:${light.id}`)}
            onPatch={(patch, label, merge) => patchLight(light.id, patch, label, merge)}
            onDelete={() => {
              void updateLighting(s, l => void (l.lights = l.lights.filter(x => x.id !== light.id)), "Delete light");
              if (selectedLightId === light.id) s.select(null);
            }}
            badge={light.id.startsWith(PRESET_LIGHT_PREFIX) ? "preset" : undefined}
          />
        ))}
      </Section>

      <Section title={`Lab lights · ${s.ready.baseLights.length}`}>
        {s.ready.baseLights.map(info => {
          const cfg = baseCfg.get(info.key);
          const enabled = cfg ? cfg.enabled : !lighting?.overrideBaseLights;
          return (
            <details key={info.key} className="rounded-md border st-border bg-[var(--st-panel-2)]" open={!!cfg}>
              <summary className="flex items-center gap-2 px-2 py-1.5 cursor-pointer select-none text-xs list-none">
                <Lightbulb className={cn("h-3.5 w-3.5", enabled ? "st-accent" : "st-faint")} />
                <span className="truncate flex-1">{info.name}</span>
                <span className="text-[9px] st-faint uppercase">{info.type}</span>
                <button
                  type="button"
                  className="st-faint hover:text-[var(--st-text)]"
                  onClick={e => {
                    e.preventDefault();
                    patchBase(info, { enabled: !enabled }, enabled ? "Disable lab light" : "Enable lab light", false);
                  }}
                  aria-label={enabled ? `Disable ${info.name}` : `Enable ${info.name}`}
                >
                  {enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </button>
                {cfg && (
                  <button
                    type="button"
                    className="st-faint hover:text-[var(--st-text)]"
                    onClick={e => {
                      e.preventDefault();
                      void updateLighting(s, l => void (l.lights = l.lights.filter(x => x.id !== cfg.id)), "Reset lab light");
                    }}
                    aria-label={`Reset ${info.name}`}
                    title="Reset"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}
              </summary>
              <div className="px-2 pb-2 space-y-2">
                <ColorRow label="Color" value={cfg?.color ?? info.color} onChange={v => patchBase(info, { color: v }, "Light color")} />
                {info.type === "hemisphere" && <ColorRow label="Ground" value={cfg?.groundColor ?? info.groundColor ?? "#888888"} onChange={v => patchBase(info, { groundColor: v }, "Ground color")} />}
                <SliderRow label="Intensity" value={cfg?.intensity ?? info.intensity} min={0} max={10} step={0.05} onChange={v => patchBase(info, { intensity: v }, "Light intensity")} />
                {info.type !== "ambient" && info.type !== "hemisphere" && (
                  <ToggleRow label="Cast shadows" checked={cfg?.castShadow ?? !!info.castShadow} onChange={v => patchBase(info, { castShadow: v }, "Light shadows", false)} />
                )}
              </div>
            </details>
          );
        })}
      </Section>
    </div>
  );
}

function LightCard({
  light,
  selected,
  onSelect,
  onPatch,
  onDelete,
  badge,
}: {
  light: LightConfig;
  selected: boolean;
  onSelect: () => void;
  onPatch: (patch: Partial<LightConfig>, label: string, merge?: boolean) => void;
  onDelete: () => void;
  badge?: string;
}) {
  return (
    <div className={cn("rounded-md border bg-[var(--st-panel-2)]", selected ? "border-[var(--st-accent)]" : "st-border")}>
      <div className="flex items-center gap-2 px-2 py-1.5">
        <button type="button" onClick={onSelect} className="flex items-center gap-2 flex-1 min-w-0 text-left text-xs" aria-label={`Select ${light.name}`}>
          <span className="h-3 w-3 rounded-full shrink-0 border st-border" style={{ background: light.color, opacity: light.enabled ? 1 : 0.35 }} />
          <span className="truncate font-medium">{light.name}</span>
          <span className="text-[9px] st-faint uppercase">{light.type}</span>
          {badge && <span className="text-[9px] px-1 rounded bg-[var(--st-active)] st-accent">{badge}</span>}
        </button>
        <button type="button" className="st-faint hover:text-[var(--st-text)]" onClick={() => onPatch({ enabled: !light.enabled }, light.enabled ? "Disable light" : "Enable light", false)} aria-label={light.enabled ? "Disable light" : "Enable light"}>
          {light.enabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
        </button>
        <button type="button" className="st-faint hover:text-[var(--st-danger)]" onClick={onDelete} aria-label={`Delete ${light.name}`}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {selected && (
        <div className="px-2 pb-2 space-y-2 border-t st-border pt-2">
          <TextRow label="Name" value={light.name} onChange={name => onPatch({ name: name.trim() || light.name }, "Rename light", false)} />
          <ColorRow label="Color" value={light.color} onChange={v => onPatch({ color: v }, "Light color")} />
          {light.type === "hemisphere" && <ColorRow label="Ground" value={light.groundColor ?? "#8090a0"} onChange={v => onPatch({ groundColor: v }, "Ground color")} />}
          <SliderRow label="Intensity" value={light.intensity} min={0} max={20} step={0.05} onChange={v => onPatch({ intensity: v }, "Light intensity")} />
          {(light.type === "point" || light.type === "spot") && (
            <Row label="Range (m)">
              <NumberInput label="Range" value={light.distance ?? 0} step={0.5} min={0} onChange={v => onPatch({ distance: v }, "Light range")} />
            </Row>
          )}
          {light.type === "spot" && (
            <>
              <SliderRow label="Cone (°)" value={(light.angle ?? Math.PI / 6) * RAD} min={5} max={89} step={1} format={v => `${Math.round(v)}°`} onChange={v => onPatch({ angle: v / RAD }, "Spot angle")} />
              <SliderRow label="Penumbra" value={light.penumbra ?? 0.4} min={0} max={1} onChange={v => onPatch({ penumbra: v }, "Spot penumbra")} />
            </>
          )}
          {light.position && light.type !== "ambient" && (
            <Row label="Position">
              <Vec3Input value={light.position} step={0.1} onChange={v => onPatch({ position: v }, "Move light")} />
            </Row>
          )}
          {light.target && (
            <Row label="Aim at">
              <Vec3Input value={light.target} step={0.1} onChange={v => onPatch({ target: v }, "Aim light")} />
            </Row>
          )}
          {light.type !== "ambient" && light.type !== "hemisphere" && (
            <ToggleRow label="Cast shadows" checked={!!light.castShadow} onChange={v => onPatch({ castShadow: v }, "Light shadows", false)} />
          )}
        </div>
      )}
    </div>
  );
}
