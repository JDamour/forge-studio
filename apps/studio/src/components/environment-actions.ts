
import { useEffect } from "react";
import { defaultEnvironment, defaultLighting, isNeutralLighting } from "@forge-studio/sdk/environment-presets";
import { diffWaypoints, mergeWaypoints } from "@forge-studio/sdk/manifest";
import type { EnvironmentPatch, LightingPatch } from "@forge-studio/sdk/types";
import type { StudioController } from "./studio-controller";

/** The lab's own look (reported by the runtime) or the lab-safety default. */
export function baseEnvironmentOf(s: Pick<StudioController, "ready">): EnvironmentPatch {
  return s.ready?.baseEnvironment ? { ...defaultEnvironment(), ...s.ready.baseEnvironment } : defaultEnvironment();
}

export function currentEnvironment(s: Pick<StudioController, "ready" | "manifest">): EnvironmentPatch {
  return s.manifest.environment ?? baseEnvironmentOf(s);
}

export function updateEnvironment(s: StudioController, update: (env: EnvironmentPatch) => void, label: string, mergeKey?: string) {
  const base = baseEnvironmentOf(s);
  return s.commit(
    label,
    m => {
      const env: EnvironmentPatch = m.environment ? m.environment : JSON.parse(JSON.stringify(base));
      update(env);
      m.environment = env;
    },
    mergeKey,
  );
}

export function updateLighting(s: StudioController, update: (lighting: LightingPatch) => void, label: string, mergeKey?: string) {
  return s.commit(
    label,
    m => {
      const lighting = m.lighting ?? defaultLighting();
      update(lighting);
      m.lighting = isNeutralLighting(lighting) ? undefined : lighting;
    },
    mergeKey,
  );
}

/** Register environment/lighting/waypoint hooks on the controller (HDRI imports, deleting lights & waypoints). */
export function useEnvironmentWiring(s: StudioController) {
  useEffect(() => {
    s.hdriHandler.current = assetId =>
      void updateEnvironment(
        s,
        env => {
          env.hdriAssetId = assetId;
          env.backgroundType = "hdri";
          env.useHdriAsBackground = true;
        },
        "Apply HDRI",
      );
    const prevDelete = s.extraDelete.current;
    s.extraDelete.current = key => {
      if (key.startsWith("light:")) {
        const id = key.slice("light:".length);
        if (!s.manifestRef.current.lighting?.lights.some(l => l.id === id)) return false;
        void updateLighting(s, l => void (l.lights = l.lights.filter(x => x.id !== id)), "Delete light");
        s.select(null);
        return true;
      }
      if (key.startsWith("waypoint:")) {
        const id = key.slice("waypoint:".length);
        const base = s.readyRef.current?.baseWaypoints ?? [];
        const merged = mergeWaypoints(base, s.manifestRef.current.waypoints);
        if (!merged.some(w => w.id === id)) return false;
        s.commit("Delete waypoint", m => void (m.waypoints = diffWaypoints(base, merged.filter(w => w.id !== id))));
        s.select(null);
        return true;
      }
      return prevDelete(key);
    };
    return () => {
      s.extraDelete.current = prevDelete;
    };
  });
}
