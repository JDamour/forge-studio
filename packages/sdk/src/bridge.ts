/**
 * LabBridge — typed MessageChannel protocol between Forge Studio and a live
 * three.js app ("lab") running in an iframe with `?studio=1`.
 *
 * This module is deliberately tiny and free of runtime Three.js imports: labs
 * import `registerStudioBridge()` from here, and when the URL carries neither
 * `?studio=1` nor `?patch=<id>` it returns a no-op without loading anything else.
 * The heavy in-iframe editor lives in ./runtime-controller and is code-split via
 * dynamic import().
 *
 * Transport is abstracted (StudioTransport) so a desktop wrapper (Mode B:
 * Tauri/Electron preload) can provide its own pipe with zero UI changes.
 */

import type * as THREE from "three";
import {
  HANDSHAKE_CONNECT,
  HANDSHAKE_HELLO,
  RESPONSE_TYPE,
  STUDIO_CHANNEL,
  type BridgeEnvelope,
  type InteractableBinding,
  type InteractableCategory,
  type LabToStudioMessages,
  type LabToStudioRequests,
  type RequestMap,
  type StudioToLabMessages,
  type StudioToLabRequests,
} from "./types.js";

// ─── Transport ───────────────────────────────────────────────────────────────

export interface StudioTransport {
  post(message: BridgeEnvelope, transfer?: Transferable[]): void;
  subscribe(listener: (message: BridgeEnvelope) => void): () => void;
  close(): void;
}

export function isBridgeEnvelope(value: unknown): value is BridgeEnvelope {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<BridgeEnvelope>;
  return v.channel === STUDIO_CHANNEL && typeof v.type === "string" && typeof v.id === "string";
}

export function createPortTransport(port: MessagePort): StudioTransport {
  const listeners = new Set<(message: BridgeEnvelope) => void>();
  const onMessage = (event: MessageEvent) => {
    if (!isBridgeEnvelope(event.data)) return;
    listeners.forEach(listener => listener(event.data as BridgeEnvelope));
  };
  port.addEventListener("message", onMessage);
  port.start();
  return {
    post(message, transfer) {
      port.postMessage(message, transfer ?? []);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      port.removeEventListener("message", onMessage);
      listeners.clear();
      port.close();
    },
  };
}

// ─── Typed endpoint (used by both sides) ─────────────────────────────────────

let idCounter = 0;
export function nextMessageId(prefix = "m"): string {
  idCounter = (idCounter + 1) % Number.MAX_SAFE_INTEGER;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

type HandlerResult<T> = T | { result: T; transfer?: Transferable[] };

interface WithTransfer<T> {
  result: T;
  transfer?: Transferable[];
}

/** Wrap a request reply so its ArrayBuffers are transferred instead of copied. */
export function withTransfer<T>(result: T, transfer: Transferable[]): WithTransfer<T> {
  return { result, transfer, [TRANSFER_MARK]: true } as WithTransfer<T>;
}
const TRANSFER_MARK = "__forgeStudioTransfer";

export class BridgeEndpoint<
  Send extends object,
  Recv extends object,
  ReqOut extends RequestMap,
  ReqIn extends RequestMap,
> {
  private listeners = new Map<string, Set<(payload: unknown) => void>>();
  private handlers = new Map<string, (payload: unknown) => Promise<unknown> | unknown>();
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private unsubscribe: () => void;
  private closed = false;

  constructor(private transport: StudioTransport) {
    this.unsubscribe = transport.subscribe(message => this.dispatch(message));
  }

  get isClosed() {
    return this.closed;
  }

  send<K extends keyof Send & string>(type: K, payload: Send[K], transfer?: Transferable[]): void {
    if (this.closed) return;
    this.transport.post({ channel: STUDIO_CHANNEL, id: nextMessageId(), type, payload }, transfer);
  }

  on<K extends keyof Recv & string>(type: K, listener: (payload: Recv[K]) => void): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as (payload: unknown) => void);
    return () => set!.delete(listener as (payload: unknown) => void);
  }

  request<K extends keyof ReqOut & string>(
    type: K,
    payload: ReqOut[K]["req"],
    options: { timeoutMs?: number; transfer?: Transferable[] } = {},
  ): Promise<ReqOut[K]["res"]> {
    if (this.closed) return Promise.reject(new Error("LabBridge is closed"));
    const id = nextMessageId("rq");
    return new Promise<ReqOut[K]["res"]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LabBridge request ${type} timed out`));
      }, options.timeoutMs ?? 30_000);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.transport.post({ channel: STUDIO_CHANNEL, id, type, payload }, options.transfer);
    });
  }

  handle<K extends keyof ReqIn & string>(
    type: K,
    handler: (payload: ReqIn[K]["req"]) => Promise<HandlerResult<ReqIn[K]["res"]>> | HandlerResult<ReqIn[K]["res"]>,
  ): () => void {
    this.handlers.set(type, handler as (payload: unknown) => unknown);
    return () => this.handlers.delete(type);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribe();
    this.pending.forEach(p => {
      clearTimeout(p.timer);
      p.reject(new Error("LabBridge closed"));
    });
    this.pending.clear();
    this.listeners.clear();
    this.handlers.clear();
    this.transport.close();
  }

  private dispatch(message: BridgeEnvelope) {
    if (message.type === RESPONSE_TYPE && message.replyTo) {
      const pending = this.pending.get(message.replyTo);
      if (!pending) return;
      this.pending.delete(message.replyTo);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error));
      else pending.resolve(message.payload);
      return;
    }
    const handler = this.handlers.get(message.type);
    if (handler) {
      void this.respond(message, handler);
      return;
    }
    this.listeners.get(message.type)?.forEach(listener => {
      try {
        listener(message.payload);
      } catch (error) {
        console.error(`[LabBridge] listener for ${message.type} failed`, error);
      }
    });
  }

  private async respond(message: BridgeEnvelope, handler: (payload: unknown) => unknown) {
    const reply = (payload: unknown, error?: string, transfer?: Transferable[]) => {
      if (this.closed) return;
      this.transport.post(
        { channel: STUDIO_CHANNEL, id: nextMessageId("rs"), type: RESPONSE_TYPE, replyTo: message.id, payload, error },
        transfer,
      );
    };
    try {
      const out = await handler(message.payload);
      if (out && typeof out === "object" && (out as Record<string, unknown>)[TRANSFER_MARK]) {
        const wrapped = out as WithTransfer<unknown>;
        reply(wrapped.result, undefined, wrapped.transfer);
      } else {
        reply(out);
      }
    } catch (error) {
      reply(null, error instanceof Error ? error.message : String(error));
    }
  }
}

/** Studio-side endpoint: sends commands, receives lab events. */
export type StudioBridge = BridgeEndpoint<StudioToLabMessages, LabToStudioMessages, StudioToLabRequests, LabToStudioRequests>;
/** Lab-side endpoint: receives commands, sends events. */
export type LabBridge = BridgeEndpoint<LabToStudioMessages, StudioToLabMessages, LabToStudioRequests, StudioToLabRequests>;

// ─── Studio side: connect to a lab iframe ────────────────────────────────────

export interface ConnectToLabOptions {
  /** Called every time the lab (re)announces itself — e.g. after a reload or remount. */
  onConnect: (bridge: StudioBridge, origin: string) => void;
  /** Called when a previous connection is superseded or torn down. */
  onDisconnect?: () => void;
}

/**
 * Listens for STUDIO_HELLO from the iframe, then hands it a fresh MessagePort.
 * Returns a cleanup function.
 */
export function connectToLabFrame(iframe: HTMLIFrameElement, options: ConnectToLabOptions): () => void {
  let current: StudioBridge | null = null;
  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow) return;
    if (!isBridgeEnvelope(event.data) || event.data.type !== HANDSHAKE_HELLO) return;
    if (current) {
      current.close();
      options.onDisconnect?.();
    }
    const channel = new MessageChannel();
    const bridge: StudioBridge = new BridgeEndpoint(createPortTransport(channel.port1));
    current = bridge;
    const targetOrigin = event.origin && event.origin !== "null" ? event.origin : "*";
    iframe.contentWindow?.postMessage(
      { channel: STUDIO_CHANNEL, id: nextMessageId("hs"), type: HANDSHAKE_CONNECT, payload: { helloId: event.data.id } } satisfies BridgeEnvelope,
      targetOrigin,
      [channel.port2],
    );
    options.onConnect(bridge, event.origin);
  };
  window.addEventListener("message", onMessage);
  return () => {
    window.removeEventListener("message", onMessage);
    if (current) {
      current.close();
      current = null;
      options.onDisconnect?.();
    }
  };
}

// ─── Lab side: opt-in registration hook ──────────────────────────────────────

/** Minimal clickable-object shape (your app's own interactables, or Forge Studio-managed ones). */
export interface StudioInteractableLike {
  id: string;
  label: string;
  mesh: THREE.Object3D;
  category: string;
  onClick?: () => void;
  walkDistance?: number;
}

/** The subset of your app's three.js objects the Studio needs. */
export interface StudioSceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** Ground object used for placement (optional — any visible mesh works as a drop surface). */
  floor?: THREE.Object3D;
  /**
   * Your app's live list of clickable objects. When you pass one, custom objects
   * the Studio makes interactive are pushed into it and your own click handling
   * fires `onClick`. Omit it and Forge Studio raycasts clicks on them itself.
   */
  interactables?: StudioInteractableLike[];
  setBrightness?: (value: number) => void;
  setShadows?: (on: boolean) => void;
}

/** Handles after registerStudioBridge() filled in the optional parts. */
export interface ResolvedSceneHandles extends StudioSceneHandles {
  interactables: StudioInteractableLike[];
}

/** Minimal quick-travel waypoint shape. */
export interface StudioWaypointLike {
  id: string;
  label: string;
  icon?: string;
  position: THREE.Vector3;
  lookAt?: THREE.Vector3;
}

export interface StudioControlsLike {
  getYawObject: () => THREE.Object3D;
  cancelWalk?: () => void;
}

export interface CustomInteractContext {
  /** Stable custom node id this binding belongs to. */
  nodeId: string;
  /** Animate the node out and hide it (used by hazard actions). */
  resolve: () => void;
  /** Display category for UI color coding. */
  category: InteractableCategory;
}

export interface RegisterStudioBridgeOptions {
  labId: string;
  handles: StudioSceneHandles;
  controls?: StudioControlsLike;
  getWaypoints?: () => StudioWaypointLike[];
  setWaypoints?: (next: StudioWaypointLike[]) => void;
  onCustomInteract?: (binding: InteractableBinding, context: CustomInteractContext) => void;
  /**
   * Origins allowed to drive this app from a parent frame. Same-origin and the
   * default Forge Studio origins (DEFAULT_STUDIO_ORIGINS) are always allowed.
   */
  allowedOrigins?: string[];
  /** Where `?patch=<id>` looks for `<id>/manifest.json` + `<id>/assets/*` (default "/studio-patches"). */
  patchBaseUrl?: string;
  /** DRACO decoder folder for compressed .glb imports (default: Google's gstatic CDN). */
  dracoDecoderPath?: string;
  /** Override the editor camera presets (defaults are derived from the scene bounds). */
  cameraPresets?: Partial<Record<"overview" | "bench" | "top" | "front", { position: [number, number, number]; target: [number, number, number] }>>;
  /** Eye height used when previewing a waypoint (default 1.7 m). */
  eyeHeight?: number;
  /** CSS selectors of HUD elements to hide while editing (in addition to `[data-studio-hud]`). */
  hudSelectors?: string[];
}

/** Options after registerStudioBridge() normalised them (what the runtime receives). */
export type ResolvedStudioOptions = RegisterStudioBridgeOptions & { handles: ResolvedSceneHandles; managedInteractables: boolean };

/** Studio origins accepted by default (web dev server, preview build, Tauri desktop). */
export const DEFAULT_STUDIO_ORIGINS = [
  "http://localhost:4780",
  "http://127.0.0.1:4780",
  "http://localhost:4781",
  "http://localhost:4782",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

export interface StudioUrlFlags {
  studio: boolean;
  patchId: string | null;
}

export function readStudioUrlFlags(search: string): StudioUrlFlags {
  const params = new URLSearchParams(search);
  const patchId = params.get("patch");
  return { studio: params.get("studio") === "1", patchId: patchId && patchId.trim() ? patchId.trim() : null };
}

const NOOP = () => {};

/**
 * Page-wide count of live bridges, kept on `window` so every copy of the SDK on
 * the page sees it (the app's own and the zero-code attach bundle's).
 */
type BridgeWindow = Window & { __FORGE_STUDIO_BRIDGE__?: number };

function trackBridge(delta: 1 | -1) {
  const w = window as BridgeWindow;
  w.__FORGE_STUDIO_BRIDGE__ = Math.max(0, (w.__FORGE_STUDIO_BRIDGE__ ?? 0) + delta);
}

/** True while something on this page has a Studio bridge registered (zero-code attach then stays out of the way). */
export function pageHasStudioBridge(): boolean {
  return typeof window !== "undefined" && ((window as BridgeWindow).__FORGE_STUDIO_BRIDGE__ ?? 0) > 0;
}

/**
 * Call once inside a lab's Three.js mount effect; call the returned cleanup in
 * the effect teardown. Without `?studio=1` / `?patch=` this is a strict no-op.
 */
export function registerStudioBridge(options: RegisterStudioBridgeOptions): () => void {
  if (typeof window === "undefined") return NOOP;
  const flags = readStudioUrlFlags(window.location.search);
  if (!flags.studio && !flags.patchId) return NOOP;
  trackBridge(1);

  let disposed = false;
  let cleanup: (() => void) | null = null;
  const resolved: ResolvedStudioOptions = {
    ...options,
    handles: { ...options.handles, interactables: options.handles.interactables ?? [] },
    managedInteractables: !options.handles.interactables,
  };
  import("./runtime-controller.js")
    .then(mod => {
      if (disposed) return;
      cleanup = mod.startStudioRuntime(resolved, flags);
    })
    .catch(error => console.error("[Forge Studio] failed to start runtime", error));

  return () => {
    if (disposed) return;
    disposed = true;
    trackBridge(-1);
    cleanup?.();
    cleanup = null;
  };
}

/** Copyable snippet shown when a page does not answer the Studio handshake. */
export const EXTERNAL_SDK_SNIPPET = `// npm i forge-studio-sdk three   (or copy packages/sdk/src into your app)
import { registerStudioBridge } from "forge-studio-sdk";

// After you create your THREE.Scene / camera / renderer:
const stopStudio = registerStudioBridge({
  labId: "my-three-app",
  handles: { scene, camera, renderer },        // floor / interactables optional
  // allowedOrigins: ["https://studio.example.com"], // only if not a default origin
});

// Open your app inside Forge Studio (it adds ?studio=1 itself).
// Call stopStudio() when your scene is torn down.

// No code access? Run:  npm run attach -- http://localhost:5173
// and open the printed proxy URL in the Studio instead.`;
