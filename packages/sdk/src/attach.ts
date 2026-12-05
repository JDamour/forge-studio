/**
 * Zero-code attach: lets Forge Studio edit a three.js app that never calls
 * registerStudioBridge(). Load this script BEFORE the app's own scripts (the
 * attach proxy injects it as the first <script> in <head>):
 *
 *   1. three.js announces every Scene / WebGLRenderer it creates on
 *      `window.__THREE_DEVTOOLS__` ("observe" events) — we listen there.
 *   2. Each renderer's render() is wrapped once to learn which (scene, camera)
 *      pair is the main view: the PerspectiveCamera scene with the most objects.
 *   3. After a short settle period the bridge is registered with those handles,
 *      unless the page registered its own bridge (forge-studio-sdk) by then: the
 *      cooperative bridge knows the app better, so attach steps aside.
 *
 * Injected by the dev-server attach proxy (web) or by the desktop shell, which
 * runs it in the Studio's viewport frame (apps/studio/src-tauri/src/main.rs).
 *
 * Config (optional) — set before this script runs:
 *   window.__FORGE_STUDIO_ATTACH__ = { labId?, allowedOrigins?, patchBaseUrl?, settleMs? }
 */

import type * as THREE from "three";
import { pageHasStudioBridge, readStudioUrlFlags, registerStudioBridge, type RegisterStudioBridgeOptions } from "./bridge.js";

export interface AttachConfig {
  labId?: string;
  allowedOrigins?: string[];
  patchBaseUrl?: string;
  dracoDecoderPath?: string;
  /** Wait this long after the first frame before attaching (default 800 ms). */
  settleMs?: number;
}

interface Candidate {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  frames: number;
  size: number;
}

type DevtoolsTarget = EventTarget & { __forgeStudio?: boolean };
type AttachWindow = Window & {
  __THREE_DEVTOOLS__?: DevtoolsTarget;
  __FORGE_STUDIO_ATTACH__?: AttachConfig;
  __forgeStudioAttach?: { candidates: () => Candidate[]; attached: () => boolean; deferred: () => boolean; stop: () => void };
};

function countObjects(root: THREE.Object3D, cap = 5000): number {
  let n = 0;
  const stack: THREE.Object3D[] = [root];
  while (stack.length && n < cap) {
    const o = stack.pop()!;
    n++;
    for (const c of o.children) stack.push(c);
  }
  return n;
}

export function installAutoAttach(config: AttachConfig = {}): () => void {
  const w = window as AttachWindow;
  if (w.__forgeStudioAttach) return w.__forgeStudioAttach.stop;
  const flags = readStudioUrlFlags(window.location.search);
  const enabled = flags.studio || !!flags.patchId;

  const devtools: DevtoolsTarget = w.__THREE_DEVTOOLS__ ?? new EventTarget();
  w.__THREE_DEVTOOLS__ = devtools;
  const hooked = new WeakSet<object>();
  const candidates = new Map<string, Candidate>();
  const ids = new WeakMap<object, number>();
  let nextId = 1;
  const idOf = (o: object) => {
    let id = ids.get(o);
    if (!id) ids.set(o, (id = nextId++));
    return id;
  };
  let firstFrameAt = 0;
  let attached = false;
  let deferred = false;
  let stopBridge: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const restores: (() => void)[] = [];
  const unhook = () => {
    restores.forEach(fn => fn());
    restores.length = 0;
  };

  const tryAttach = () => {
    timer = null;
    if (attached || deferred || !enabled) return;
    if (pageHasStudioBridge()) {
      deferred = true;
      unhook();
      console.info("[Forge Studio] the page registered its own Studio bridge; zero-code attach stays out of the way");
      return;
    }
    const best = [...candidates.values()].sort((a, b) => b.size * Math.min(b.frames, 30) - a.size * Math.min(a.frames, 30))[0];
    if (!best) return;
    attached = true;
    const options: RegisterStudioBridgeOptions = {
      labId: config.labId ?? (document.title || window.location.host),
      handles: { scene: best.scene, camera: best.camera, renderer: best.renderer },
      allowedOrigins: config.allowedOrigins,
      patchBaseUrl: config.patchBaseUrl,
      dracoDecoderPath: config.dracoDecoderPath,
    };
    stopBridge = registerStudioBridge(options);
    console.info(`[Forge Studio] attached to scene with ${best.size} objects (${best.renderer.domElement.width}×${best.renderer.domElement.height} canvas)`);
  };

  const hookRenderer = (renderer: THREE.WebGLRenderer) => {
    if (deferred || hooked.has(renderer) || typeof renderer.render !== "function") return;
    hooked.add(renderer);
    const original = renderer.render;
    const wrapped = function (this: THREE.WebGLRenderer, scene: THREE.Object3D, camera: THREE.Camera) {
      if (!attached && (scene as THREE.Scene).isScene && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        const key = `${idOf(renderer)}:${idOf(scene)}:${idOf(camera)}`;
        const c = candidates.get(key);
        if (c) {
          c.frames++;
          if (c.frames % 30 === 0) c.size = countObjects(scene);
        } else {
          candidates.set(key, { scene: scene as THREE.Scene, camera: camera as THREE.PerspectiveCamera, renderer, frames: 1, size: countObjects(scene) });
        }
        if (!firstFrameAt) firstFrameAt = performance.now();
        if (!timer && enabled) timer = setTimeout(tryAttach, config.settleMs ?? 800);
      }
      return original.call(this, scene, camera);
    };
    renderer.render = wrapped as THREE.WebGLRenderer["render"];
    restores.push(() => {
      if (renderer.render === wrapped) renderer.render = original;
    });
  };

  const onObserve = (event: Event) => {
    const detail = (event as CustomEvent).detail as { isWebGLRenderer?: boolean } | undefined;
    if (detail?.isWebGLRenderer) hookRenderer(detail as unknown as THREE.WebGLRenderer);
  };
  devtools.addEventListener("observe", onObserve);

  const stop = () => {
    devtools.removeEventListener("observe", onObserve);
    if (timer) clearTimeout(timer);
    stopBridge?.();
    unhook();
    delete w.__forgeStudioAttach;
  };
  w.__forgeStudioAttach = { candidates: () => [...candidates.values()], attached: () => attached, deferred: () => deferred, stop };
  return stop;
}
