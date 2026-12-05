
/**
 * Scene Studio state + actions. One hook owns the LabBridge connection, the
 * working ScenePatchManifest, the undo/redo history and the selection; every
 * panel consumes it through StudioContext.
 *
 * Every manifest edit goes through `commit()`, which records an undoable
 * snapshot command and pushes the full manifest to the lab (APPLY_PATCH is an
 * idempotent reconcile, so undo/redo is just "apply the other snapshot").
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { connectToLabFrame, withTransfer, type StudioBridge } from "@forge-studio/sdk/bridge";
import { CommandHistory, createSnapshotCommand, type HistoryState } from "@forge-studio/sdk/history";
import {
  createEmptyManifest,
  detectAssetFormat,
  diffWaypoints,
  identityTransform,
  isHdriFormat,
  isModelFormat,
  isTextureFormat,
  makeId,
  mergeWaypoints,
  mimeForFormat,
  nowIso,
  sameJson,
  syncManifestAssets,
  touchManifest,
  validateManifest,
} from "@forge-studio/sdk/manifest";
import { disposeObjectDeep } from "@forge-studio/sdk/materials";
import { disposeThumbnailRenderer, normalizeModel, parseModel, renderThumbnail } from "@forge-studio/sdk/model-loader";
import { isStarterAssetId, STARTER_ASSETS } from "@forge-studio/sdk/starter-apparatus";
import { ATTACH_FRAME_NAME, hasNativeAttach, startAttachProxy } from "@/lib/platform";
import { deleteAsset as idbDeleteAsset, getAsset, isIndexedDbAvailable, listAssets, saveAsset, sha256Hex } from "@forge-studio/sdk/storage";
import type {
  AssetRecord,
  CustomApparatusNode,
  EditorMode,
  GizmoMode,
  GizmoSpace,
  KeyShortcutPayload,
  PerformanceStats,
  ScenePatchManifest,
  SceneTreeNode,
  SelectionInfo,
  StudioReadyPayload,
  TransformData,
  Vec3,
  WaypointPatch,
} from "@forge-studio/sdk/types";

/** Built-in targets shown in the Targets menu (recent URLs are appended at runtime). */
export const TARGET_PRESETS: { url: string; label: string; hint: string }[] = [
  { url: "/sandbox.html", label: "Built-in sandbox", hint: "Empty room — build a scene from scratch" },
  { url: "http://localhost:4781/", label: "Example three.js app", hint: "npm run dev:example (uses @forge-studio/sdk)" },
];
export const DEFAULT_TARGET = "/sandbox.html";

export type ConnectionStatus = "loading" | "connected" | "timeout";

export interface GizmoSettings {
  mode: GizmoMode;
  space: GizmoSpace;
  snapGrid: number | null;
  gridSize: number;
  surfaceSnap: boolean;
}

export interface StudioToast {
  id: number;
  level: "info" | "success" | "warn" | "error";
  text: string;
}

const DRAFT_KEY = "forge-studio-draft-v1";
const URL_KEY = "forge-studio-target-url";
const RECENT_KEY = "forge-studio-recent-targets";
const ATTACH_KEY = "forge-attach-mode";
const THEME_KEY = "forge-studio-theme";

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** What the viewport frames: the app's own URL plus how the iframe loads it. */
export interface ResolvedTarget {
  pageUrl: URL;
  frameSrc: string;
  sameOrigin: boolean;
  /** Framed with zero-code attach (dev-server proxy on the web, native injection on desktop). */
  attached: boolean;
  /** iframe name; set for desktop zero-code attach. */
  frameName?: string;
}

/** Normalise user input ("/sandbox.html" or "http://host/app?x") into display + iframe URLs. */
export function resolveLabUrl(input: string): { pageUrl: URL; frameSrc: string; sameOrigin: boolean } | null {
  if (typeof window === "undefined") return null;
  try {
    let raw = input.trim() || DEFAULT_TARGET;
    if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(raw)) raw = `http://${raw}`;
    const pageUrl = new URL(raw, window.location.origin);
    if (!/^https?:$/.test(pageUrl.protocol)) return null;
    pageUrl.searchParams.delete("studio");
    pageUrl.searchParams.delete("patch");
    const frame = new URL(pageUrl.toString());
    frame.searchParams.set("studio", "1");
    return { pageUrl, frameSrc: frame.toString(), sameOrigin: pageUrl.origin === window.location.origin };
  } catch {
    return null;
  }
}

export function useStudioController() {
  // ─── Core state ────────────────────────────────────────────────────────────
  const [labInput, setLabInput] = useState(DEFAULT_TARGET);
  const [recentTargets, setRecentTargets] = useState<string[]>([]);
  const [attachMode, setAttachModeState] = useState(false);
  const [attachBase, setAttachBase] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [status, setStatus] = useState<ConnectionStatus>("loading");
  const [ready, setReady] = useState<StudioReadyPayload | null>(null);
  const [tree, setTree] = useState<SceneTreeNode[]>([]);
  const [mode, setModeState] = useState<EditorMode>("edit");
  const [gizmo, setGizmoState] = useState<GizmoSettings>({ mode: "translate", space: "world", snapGrid: null, gridSize: 0.1, surfaceSnap: true });
  const [selection, setSelection] = useState<SelectionInfo>({ nodeKey: null });
  const [stats, setStats] = useState<PerformanceStats | null>(null);
  // Deterministic until hydration (random ids/timestamps would differ between server and client HTML).
  const [manifest, setManifestState] = useState<ScenePatchManifest>(() => ({
    ...createEmptyManifest(DEFAULT_TARGET),
    id: "patch_pending",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
  }));
  const [historyState, setHistoryState] = useState<HistoryState>({ canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, size: 0 });
  const [toasts, setToasts] = useState<StudioToast[]>([]);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [hydrated, setHydrated] = useState(false);

  const bridgeRef = useRef<StudioBridge | null>(null);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const knownAssetsRef = useRef<AssetRecord[]>(STARTER_ASSETS);
  knownAssetsRef.current = [...STARTER_ASSETS, ...assets];
  const pendingSelect = useRef<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const manifestRef = useRef(manifest);
  const modeRef = useRef(mode);
  const gizmoRef = useRef(gizmo);
  const selectionRef = useRef(selection);
  const readyRef = useRef(ready);
  const historyRef = useRef<CommandHistory | null>(null);
  if (!historyRef.current) historyRef.current = new CommandHistory(100);
  const history = historyRef.current;
  const toastId = useRef(0);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  manifestRef.current = manifest;
  modeRef.current = mode;
  gizmoRef.current = gizmo;
  selectionRef.current = selection;
  readyRef.current = ready;

  const direct = useMemo(() => (hydrated ? resolveLabUrl(labInput) : null), [labInput, hydrated]);
  // Zero-code attach: on the web, frame the app through the dev-server proxy that
  // injects the attach script; on desktop the shell injects it into the named frame.
  const useAttach = attachMode && !!direct && !direct.sameOrigin;
  const nativeAttach = useAttach && hasNativeAttach();
  useEffect(() => {
    if (!useAttach || !direct || nativeAttach) {
      setAttachBase(null);
      return;
    }
    let cancelled = false;
    void startAttachProxy(direct.pageUrl.origin).then(base => {
      if (cancelled) return;
      if (!base) {
        setAttachBase(null);
        setStatus("timeout");
      } else setAttachBase(base);
    });
    return () => {
      cancelled = true;
    };
  }, [useAttach, nativeAttach, direct]);
  const resolved = useMemo((): ResolvedTarget | null => {
    if (!direct) return null;
    if (!useAttach) return { ...direct, attached: false };
    if (nativeAttach) return { ...direct, attached: true, frameName: ATTACH_FRAME_NAME };
    if (!attachBase) return null;
    const frame = new URL(direct.pageUrl.pathname + direct.pageUrl.search + direct.pageUrl.hash, attachBase);
    frame.searchParams.set("studio", "1");
    return { pageUrl: direct.pageUrl, frameSrc: frame.toString(), sameOrigin: false, attached: true };
  }, [direct, useAttach, nativeAttach, attachBase]);

  const toast = useCallback((level: StudioToast["level"], text: string) => {
    const id = ++toastId.current;
    setToasts(t => [...t.slice(-4), { id, level, text }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), level === "error" ? 6500 : 3600);
  }, []);

  useEffect(() => history.subscribe(setHistoryState), [history]);

  // ─── Restore session (draft + last URL + theme) ────────────────────────────
  useEffect(() => {
    try {
      const savedUrl = localStorage.getItem(URL_KEY);
      if (savedUrl) setLabInput(savedUrl);
      const recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
      if (Array.isArray(recent)) setRecentTargets(recent.filter((x): x is string => typeof x === "string").slice(0, 8));
      setAttachModeState(localStorage.getItem(ATTACH_KEY) === "1");
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
      const draft = localStorage.getItem(DRAFT_KEY);
      const v = draft ? validateManifest(JSON.parse(draft)) : null;
      const start = resolveLabUrl(savedUrl ?? DEFAULT_TARGET);
      setManifestState(v?.ok ? v.manifest : createEmptyManifest(start?.pageUrl.pathname ?? DEFAULT_TARGET, start?.pageUrl.toString()));
    } catch {
      setManifestState(createEmptyManifest(DEFAULT_TARGET)); // corrupt draft: start fresh
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) localStorage.setItem(THEME_KEY, theme);
  }, [theme, hydrated]);

  // ─── Manifest application ──────────────────────────────────────────────────
  const applyManifest = useCallback((next: ScenePatchManifest) => {
    manifestRef.current = next;
    setManifestState(next);
    bridgeRef.current?.send("APPLY_PATCH", { manifest: next });
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(next));
      } catch {
        /* quota: drafts are best-effort */
      }
    }, 400);
  }, []);

  /** Record an undoable manifest edit. Returns false when nothing changed. */
  const commit = useCallback(
    (label: string, update: (draft: ScenePatchManifest) => void, mergeKey?: string) => {
      const before = manifestRef.current;
      let draft = deepClone(before);
      update(draft);
      draft = syncManifestAssets(draft, knownAssetsRef.current);
      if (sameJson(draft, before)) return false;
      const after = touchManifest(draft);
      void history.run(createSnapshotCommand({ label, before, after, apply: applyManifest, mergeKey }));
      return true;
    },
    [applyManifest, history],
  );

  /** Replace the whole working patch (open/import/new) — clears history. */
  const loadManifest = useCallback(
    (next: ScenePatchManifest) => {
      history.clear();
      applyManifest(next);
      setSelection({ nodeKey: null });
      bridgeRef.current?.send("SELECT_NODE", { nodeKey: null });
    },
    [applyManifest, history],
  );

  const undo = useCallback(() => void history.undo(), [history]);
  const redo = useCallback(() => void history.redo(), [history]);

  // ─── Editor controls ───────────────────────────────────────────────────────
  const setMode = useCallback((next: EditorMode) => {
    setModeState(next);
    bridgeRef.current?.send("SET_EDITOR_MODE", { mode: next });
  }, []);

  const toggleMode = useCallback(() => setMode(modeRef.current === "edit" ? "playtest" : "edit"), [setMode]);

  const setGizmo = useCallback((patch: Partial<GizmoSettings>) => {
    const next = { ...gizmoRef.current, ...patch };
    gizmoRef.current = next;
    setGizmoState(next);
    bridgeRef.current?.send("SET_TRANSFORM_MODE", { mode: next.mode, space: next.space, snapGrid: next.snapGrid, surfaceSnap: next.surfaceSnap });
  }, []);

  const select = useCallback((nodeKey: string | null) => {
    if (!nodeKey) setSelection({ nodeKey: null });
    bridgeRef.current?.send("SELECT_NODE", { nodeKey });
  }, []);

  const focus = useCallback((p: { nodeKey?: string; waypointId?: string; preset?: "overview" | "bench" | "top" | "front" }) => {
    bridgeRef.current?.send("FOCUS_CAMERA", p);
  }, []);

  const reload = useCallback(() => {
    setStatus("loading");
    setReady(null);
    setFrameKey(k => k + 1);
  }, []);

  const openLab = useCallback(
    (input: string) => {
      const next = resolveLabUrl(input);
      if (!next) {
        toast("error", `Not a valid URL: ${input}`);
        return;
      }
      const route = next.pageUrl.pathname;
      const current = manifestRef.current;
      const hasWork = current.customNodes.length || Object.keys(current.nodeOverrides).length || current.environment || current.lighting || current.waypoints.length;
      if (targetKey(next.pageUrl.toString()) !== targetKey(current.targetUrl ?? current.targetLabRoute)) {
        if (hasWork && !window.confirm(`Start a new patch for ${next.pageUrl.origin === window.location.origin ? route : next.pageUrl.origin + route}? Unsaved changes to "${current.name}" stay in the draft only until you save.`)) return;
        loadManifest(createEmptyManifest(route, next.pageUrl.toString()));
      }
      localStorage.setItem(URL_KEY, input);
      setRecentTargets(prev => {
        const list = [input, ...prev.filter(x => x !== input)].slice(0, 8);
        localStorage.setItem(RECENT_KEY, JSON.stringify(list));
        return list;
      });
      setLabInput(input);
      reload();
    },
    [loadManifest, reload, toast],
  );

  const setAttachMode = useCallback(
    (on: boolean) => {
      localStorage.setItem(ATTACH_KEY, on ? "1" : "0");
      setAttachModeState(on);
      reload();
    },
    [reload],
  );

  // ─── Typed edits ───────────────────────────────────────────────────────────
  /** Persist a transform for any node key (custom, base override, waypoint, light). */
  const commitTransform = useCallback(
    (nodeKey: string, transform: TransformData, label = "Transform", mergeKey?: string) => {
      const baseWaypoints = readyRef.current?.baseWaypoints ?? [];
      return commit(
        label,
        m => {
          if (nodeKey.startsWith("custom:")) {
            const node = m.customNodes.find(n => `custom:${n.id}` === nodeKey);
            if (node) node.transform = transform;
          } else if (nodeKey.startsWith("waypoint:")) {
            const id = nodeKey.slice("waypoint:".length);
            const merged = mergeWaypoints(baseWaypoints, m.waypoints).map(w =>
              w.id === id ? { ...w, position: [transform.position[0], 0, transform.position[2]] as WaypointPatch["position"] } : w,
            );
            m.waypoints = diffWaypoints(baseWaypoints, merged);
          } else if (nodeKey.startsWith("light:")) {
            const light = m.lighting?.lights.find(l => l.id === nodeKey.slice("light:".length));
            if (light) light.position = transform.position;
          } else {
            m.nodeOverrides[nodeKey] = { ...(m.nodeOverrides[nodeKey] ?? { targetKey: nodeKey }), transform };
          }
        },
        mergeKey,
      );
    },
    [commit],
  );

  const setNodeVisible = useCallback(
    (nodeKey: string, visible: boolean) =>
      commit(visible ? "Show object" : "Hide object", m => {
        const node = m.customNodes.find(n => `custom:${n.id}` === nodeKey);
        if (node) {
          node.visible = visible;
          return;
        }
        const existing = m.nodeOverrides[nodeKey] ?? { targetKey: nodeKey };
        const { visible: _old, ...next } = existing;
        void _old;
        if (!visible) Object.assign(next, { visible: false }); // base nodes are visible by default
        const { targetKey: _t, ...rest } = next as typeof existing;
        void _t;
        if (Object.keys(rest).length === 0) delete m.nodeOverrides[nodeKey];
        else m.nodeOverrides[nodeKey] = next;
      }),
    [commit],
  );

  const resetOverride = useCallback(
    (nodeKey: string) => commit("Reset object", m => void delete m.nodeOverrides[nodeKey]),
    [commit],
  );

  const snapSelected = useCallback(async () => {
    const key = selectionRef.current.nodeKey;
    const bridge = bridgeRef.current;
    if (!key || !bridge) return;
    const res = await bridge.request("SNAP_TO_SURFACE", { nodeKey: key }).catch(() => null);
    if (res?.transform) commitTransform(key, res.transform, "Snap to surface");
  }, [commitTransform]);

  // ─── Assets & custom apparatus ─────────────────────────────────────────────
  const refreshAssets = useCallback(async () => {
    if (!isIndexedDbAvailable()) return;
    try {
      setAssets(await listAssets());
    } catch (error) {
      toast("error", `Asset library unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [toast]);

  useEffect(() => {
    void refreshAssets();
    return () => disposeThumbnailRenderer();
  }, [refreshAssets]);

  const findAsset = useCallback((id: string) => knownAssetsRef.current.find(a => a.id === id), []);

  const viewCenterHit = useCallback(async (): Promise<Vec3> => {
    const res = await bridgeRef.current?.request("RAYCAST_SURFACE", { ndc: [0, 0] }, { timeoutMs: 3000 }).catch(() => null);
    return res?.point ?? [0, 0.95, 0.4];
  }, []);

  const uniqueNodeName = useCallback((base: string) => {
    const names = new Set(manifestRef.current.customNodes.map(n => n.name));
    if (!names.has(base)) return base;
    let i = 2;
    while (names.has(`${base} ${i}`)) i++;
    return `${base} ${i}`;
  }, []);

  /** Hook for HDRI assets (environment tab, Phase 4). */
  const hdriHandler = useRef<(assetId: string) => void>(() => toast("info", "HDRI stored — apply it from the Environment tab."));

  const addAssetToScene = useCallback(
    async (assetId: string, hit?: Vec3 | null) => {
      const record = findAsset(assetId);
      if (!record) return toast("warn", "Asset not found in the library.");
      if (isHdriFormat(record.format)) return hdriHandler.current(assetId);
      if (!isModelFormat(record.format)) return toast("info", "Textures are applied from the Material tab.");
      const position = hit ?? (await viewCenterHit());
      const node: CustomApparatusNode = {
        id: makeId("custom"),
        name: uniqueNodeName(record.name),
        assetId,
        transform: identityTransform(position),
        visible: true,
        locked: false,
        castShadow: true,
        receiveShadow: true,
      };
      pendingSelect.current = `custom:${node.id}`;
      commit(`Add ${record.name}`, m => void m.customNodes.push(node));
    },
    [commit, findAsset, toast, uniqueNodeName, viewCenterHit],
  );

  const importFiles = useCallback(
    async (files: File[], hit?: Vec3 | null) => {
      if (!isIndexedDbAvailable()) return toast("error", "IndexedDB is unavailable — cannot store assets.");
      for (const file of files) {
        const format = detectAssetFormat(file.name);
        if (!format) {
          toast("warn", `Unsupported file: ${file.name} (use .glb .gltf .obj .fbx .hdr .exr .png .jpg .webp)`);
          continue;
        }
        try {
          const buffer = await file.arrayBuffer();
          const sha256 = await sha256Hex(buffer);
          const existing = knownAssetsRef.current.find(a => sha256 && a.sha256 === sha256);
          let record: AssetRecord;
          if (existing) {
            record = existing;
            toast("info", `${file.name} is already in the library — reusing it.`);
          } else {
            record = {
              id: makeId("asset"),
              name: file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "),
              fileName: file.name,
              format,
              mimeType: file.type || mimeForFormat(format),
              byteSize: file.size,
              sha256,
              category: isModelFormat(format) ? "apparatus" : isHdriFormat(format) ? "hdri" : isTextureFormat(format) ? "texture" : "other",
              tags: [],
              storage: "indexeddb",
              createdAt: nowIso(),
            };
            if (isModelFormat(format)) {
              // Validate + thumbnail in the Studio before storing (also catches broken files early).
              const raw = await parseModel(buffer.slice(0), format);
              const { model } = normalizeModel(raw);
              try {
                record.thumbnailDataUrl = renderThumbnail(model);
              } catch {
                /* thumbnails are optional */
              }
              disposeObjectDeep(model);
            } else if (isTextureFormat(format)) {
              record.thumbnailDataUrl = await imageThumbnail(file);
            }
            await saveAsset(record, file);
            await refreshAssets();
            toast("success", `Imported ${file.name} (${formatBytes(file.size)})`);
          }
          knownAssetsRef.current = [...knownAssetsRef.current.filter(a => a.id !== record.id), record];
          if (isModelFormat(record.format)) await addAssetToScene(record.id, hit);
          else if (isHdriFormat(record.format)) hdriHandler.current(record.id);
        } catch (error) {
          toast("error", `Could not import ${file.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
    [addAssetToScene, refreshAssets, toast],
  );

  const removeAsset = useCallback(
    async (assetId: string) => {
      const m = manifestRef.current;
      const used = m.customNodes.some(n => n.assetId === assetId) || JSON.stringify(m).includes(`"${assetId}"`);
      if (used) return toast("warn", "This asset is used by the current patch — remove those objects first.");
      await idbDeleteAsset(assetId);
      await refreshAssets();
    },
    [refreshAssets, toast],
  );

  const updateCustomNode = useCallback(
    (nodeId: string, update: (node: CustomApparatusNode) => void, label: string, mergeKey?: string) =>
      commit(
        label,
        m => {
          const node = m.customNodes.find(n => n.id === nodeId);
          if (node) update(node);
        },
        mergeKey,
      ),
    [commit],
  );

  const deleteCustom = useCallback(
    (nodeId: string) => {
      const node = manifestRef.current.customNodes.find(n => n.id === nodeId);
      if (!node) return;
      commit(`Delete ${node.name}`, m => {
        m.customNodes = m.customNodes.filter(n => n.id !== nodeId);
        Object.values(m.nodeOverrides).forEach(o => {
          if (o.replacedByCustomNodeId === nodeId) delete o.replacedByCustomNodeId;
        });
      });
      if (selectionRef.current.nodeKey === `custom:${nodeId}`) select(null);
    },
    [commit, select],
  );

  const duplicateCustom = useCallback(
    (nodeId: string) => {
      const node = manifestRef.current.customNodes.find(n => n.id === nodeId);
      if (!node) return;
      const copy: CustomApparatusNode = deepClone(node);
      copy.id = makeId("custom");
      copy.name = uniqueNodeName(node.name);
      copy.locked = false;
      copy.transform.position = [node.transform.position[0] + 0.3, node.transform.position[1], node.transform.position[2]];
      if (copy.interactable) copy.interactable.interactableId = `custom-${copy.id}`;
      pendingSelect.current = `custom:${copy.id}`;
      commit(`Duplicate ${node.name}`, m => void m.customNodes.push(copy));
    },
    [commit, uniqueNodeName],
  );

  const toggleLock = useCallback(
    (nodeId: string) => updateCustomNode(nodeId, n => void (n.locked = !n.locked), "Toggle lock"),
    [updateCustomNode],
  );

  /** Hook for deleting non-custom selections (lights / waypoints, later phases). */
  const extraDelete = useRef<(key: string) => boolean>(() => false);

  const deleteSelected = useCallback(() => {
    const key = selectionRef.current.nodeKey;
    if (!key) return;
    if (key.startsWith("custom:")) return deleteCustom(key.slice("custom:".length));
    if (extraDelete.current(key)) return;
    setNodeVisible(key, false);
    toast("info", "Base objects can't be deleted — hidden instead (reset from the outliner).");
  }, [deleteCustom, setNodeVisible, toast]);

  const extraShortcuts = useRef<(e: KeyShortcutPayload) => boolean>(() => false);

  // ─── Keyboard shortcuts (studio window + forwarded from the iframe) ────────
  const handleShortcut = useCallback(
    (e: KeyShortcutPayload) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrl || e.meta;
      if (key === "p" && !mod) return toggleMode(), true;
      if (mod && key === "z") return (e.shift ? redo() : undo()), true;
      if (mod && key === "y") return redo(), true;
      if (extraShortcuts.current(e)) return true;
      if (modeRef.current !== "edit") return false;
      if (mod && key === "d") {
        const sel = selectionRef.current.nodeKey;
        if (sel?.startsWith("custom:")) duplicateCustom(sel.slice("custom:".length));
        return true;
      }
      if (mod) return false;
      switch (key) {
        case "delete":
        case "backspace":
          deleteSelected();
          return true;
        case "w":
          setGizmo({ mode: "translate" });
          return true;
        case "e":
          setGizmo({ mode: "rotate" });
          return true;
        case "r":
          setGizmo({ mode: "scale" });
          return true;
        case "x":
          setGizmo({ space: gizmoRef.current.space === "world" ? "local" : "world" });
          return true;
        case "f":
          if (selectionRef.current.nodeKey) focus({ nodeKey: selectionRef.current.nodeKey });
          return true;
        case "g":
          void snapSelected();
          return true;
        case "escape":
          select(null);
          return true;
      }
      return false;
    },
    [deleteSelected, duplicateCustom, focus, redo, select, setGizmo, snapSelected, toggleMode, undo],
  );

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const handled = handleShortcut({ key: ev.key, code: ev.code, ctrl: ev.ctrlKey, shift: ev.shiftKey, alt: ev.altKey, meta: ev.metaKey });
      if (handled) ev.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleShortcut]);

  // ─── Bridge wiring ─────────────────────────────────────────────────────────
  const handleShortcutRef = useRef(handleShortcut);
  handleShortcutRef.current = handleShortcut;
  const commitTransformRef = useRef(commitTransform);
  commitTransformRef.current = commitTransform;
  const importFilesRef = useRef(importFiles);
  importFilesRef.current = importFiles;
  const addAssetRef = useRef(addAssetToScene);
  addAssetRef.current = addAssetToScene;
  /** Extra bridge wiring registered by later phases (asset requests, drops…). */
  const extraWiring = useRef<((bridge: StudioBridge) => void)[]>([]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !resolved) return;
    setStatus("loading");
    const stop = connectToLabFrame(iframe, {
      onConnect: bridge => {
        bridgeRef.current = bridge;
        bridge.on("STUDIO_READY", payload => {
          setReady(payload);
          readyRef.current = payload;
          setTree(payload.initialTree);
          setStats(payload.stats);
          setStatus("connected");
          // Re-sync the lab with the Studio's current state (handles reloads/remounts).
          const g = gizmoRef.current;
          bridge.send("SET_TRANSFORM_MODE", { mode: g.mode, space: g.space, snapGrid: g.snapGrid, surfaceSnap: g.surfaceSnap });
          bridge.send("APPLY_PATCH", { manifest: manifestRef.current });
          bridge.send("SET_EDITOR_MODE", { mode: modeRef.current });
          if (selectionRef.current.nodeKey) bridge.send("SELECT_NODE", { nodeKey: selectionRef.current.nodeKey });
        });
        bridge.on("SCENE_TREE_UPDATED", ({ nodes }) => {
          setTree(nodes);
          const pending = pendingSelect.current;
          if (pending && nodes.some(n => n.key === pending)) {
            pendingSelect.current = null;
            bridge.send("SELECT_NODE", { nodeKey: pending });
          }
        });
        bridge.on("FILES_DROPPED", ({ files, hit }) => void importFilesRef.current(files, hit));
        bridge.on("ASSET_DROPPED", ({ assetId, hit }) => void addAssetRef.current(assetId, hit));
        bridge.handle("GET_ASSET", async ({ assetId }) => {
          if (isStarterAssetId(assetId)) return null;
          const stored = await getAsset(assetId);
          if (!stored) return null;
          const buffer = await stored.blob.arrayBuffer();
          return withTransfer({ record: stored.record, buffer }, [buffer]);
        });
        bridge.on("SELECTION_CHANGED", info => setSelection(info));
        bridge.on("PERFORMANCE_STATS", s => setStats(s));
        bridge.on("TRANSFORM_COMMITTED", ({ nodeKey, after }) => commitTransformRef.current(nodeKey, after, "Move object"));
        bridge.on("RUNTIME_LOG", ({ level, message }) => toast(level === "warn" ? "warn" : level === "error" ? "error" : "info", message));
        bridge.on("KEY_SHORTCUT", e => void handleShortcutRef.current(e));
        extraWiring.current.forEach(fn => fn(bridge));
      },
      onDisconnect: () => {
        bridgeRef.current = null;
      },
    });
    return () => {
      stop();
      bridgeRef.current = null;
    };
  }, [resolved?.frameSrc, frameKey, toast]);

  // 4-second handshake watchdog after the iframe finishes loading.
  const onFrameLoad = useCallback(() => {
    setTimeout(() => setStatus(s => (s === "loading" ? "timeout" : s)), 6000);
  }, []);

  // Merged quick-travel list (base waypoints + patch)
  const waypoints = useMemo(() => mergeWaypoints(ready?.baseWaypoints ?? [], manifest.waypoints), [ready, manifest.waypoints]);

  return {
    // state
    labInput,
    setLabInput,
    resolved,
    recentTargets,
    attachMode,
    setAttachMode,
    frameKey,
    status,
    ready,
    tree,
    mode,
    gizmo,
    selection,
    stats,
    manifest,
    historyState,
    toasts,
    theme,
    setTheme,
    waypoints,
    hydrated,
    // refs
    iframeRef,
    bridgeRef,
    manifestRef,
    readyRef,
    selectionRef,
    extraShortcuts,
    extraWiring,
    // actions
    toast,
    commit,
    loadManifest,
    applyManifest,
    undo,
    redo,
    setMode,
    toggleMode,
    setGizmo,
    select,
    focus,
    reload,
    openLab,
    onFrameLoad,
    commitTransform,
    setNodeVisible,
    resetOverride,
    snapSelected,
    // assets & custom apparatus
    assets,
    allAssets: knownAssetsRef.current,
    hdriHandler,
    extraDelete,
    refreshAssets,
    importFiles,
    addAssetToScene,
    removeAsset,
    updateCustomNode,
    deleteCustom,
    duplicateCustom,
    toggleLock,
    deleteSelected,
  };
}

/** origin + pathname — two URLs that differ only in query/hash edit the same page. */
export function targetKey(url: string): string {
  try {
    const u = new URL(url, window.location.origin);
    return `${u.origin}${u.pathname}`;
  } catch {
    return url;
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function imageThumbnail(file: Blob, size = 128): Promise<string | undefined> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const k = size / Math.max(bitmap.width, bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    return undefined;
  }
}

export type StudioController = ReturnType<typeof useStudioController>;

export const StudioContext = createContext<StudioController | null>(null);

export function useStudio(): StudioController {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("useStudio must be used inside <StudioContext.Provider>");
  return ctx;
}
