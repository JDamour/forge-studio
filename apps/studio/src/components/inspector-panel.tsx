
import { useEffect, useState, type ComponentType } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { Hand, Lightbulb, MapPin, Move3d, Palette, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { InspectorEnvironment } from "./inspector-environment";
import { InspectorInteractivity } from "./inspector-interactivity";
import { InspectorLighting } from "./inspector-lighting";
import { InspectorMaterial } from "./inspector-material";
import { InspectorTransform } from "./inspector-transform";
import { InspectorWaypoints } from "./inspector-waypoints";
import { useStudio } from "./studio-controller";

export type InspectorTabId = "transform" | "material" | "interact" | "environment" | "lighting" | "waypoints";

interface TabDef {
  id: InspectorTabId;
  label: string;
  icon: typeof Move3d;
  Component: ComponentType;
}

const TABS: TabDef[] = [
  { id: "transform", label: "Object", icon: Move3d, Component: InspectorTransform },
  { id: "material", label: "Material", icon: Palette, Component: InspectorMaterial },
  { id: "interact", label: "Interact", icon: Hand, Component: InspectorInteractivity },
  { id: "environment", label: "Env", icon: Sun, Component: InspectorEnvironment },
  { id: "lighting", label: "Lights", icon: Lightbulb, Component: InspectorLighting },
  { id: "waypoints", label: "Travel", icon: MapPin, Component: InspectorWaypoints },
];

/** Tabbed right-hand inspector (spec §7). */
export function InspectorPanel() {
  const s = useStudio();
  const [tab, setTab] = useState<InspectorTabId>("transform");
  const key = s.selection.nodeKey;

  // Jump to the most relevant tab when the selection type changes.
  useEffect(() => {
    if (!key) return;
    if (key.startsWith("waypoint:")) setTab("waypoints");
    else if (key.startsWith("light:")) setTab("lighting");
    else setTab(t => (t === "waypoints" || t === "lighting" || t === "environment" ? "transform" : t));
  }, [key]);

  return (
    <Tabs.Root value={tab} onValueChange={v => setTab(v as InspectorTabId)} className="h-full flex flex-col min-h-0">
      <Tabs.List className="grid grid-cols-6 gap-0.5 p-1.5 border-b st-border" aria-label="Inspector">
        {TABS.map(({ id, label, icon: Icon }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className={cn(
              "flex flex-col items-center gap-0.5 rounded-md py-1 text-[10px] font-medium st-muted transition",
              "hover:bg-[var(--st-hover)] hover:text-[var(--st-text)]",
              "data-[state=active]:bg-[var(--st-active)] data-[state=active]:text-[var(--st-accent)]",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {TABS.map(({ id, Component }) => (
        <Tabs.Content key={id} value={id} className="flex-1 min-h-0 overflow-y-auto st-scroll focus:outline-none">
          <Component />
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
