import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The editor runtime needs a real DOM; these tests only cover who registers a bridge.
vi.mock("../src/runtime-controller.js", () => ({ startStudioRuntime: vi.fn(() => () => {}) }));

import { installAutoAttach } from "../src/attach";
import { pageHasStudioBridge, registerStudioBridge } from "../src/bridge";

interface TestWindow {
  location: { search: string; host: string };
  __FORGE_STUDIO_BRIDGE__?: number;
  __THREE_DEVTOOLS__?: EventTarget;
  __forgeStudioAttach?: { attached(): boolean; deferred(): boolean; stop(): void };
}

let win: TestWindow;

function stubPage(search: string): TestWindow {
  win = { location: { search, host: "app.test" } };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", { title: "Test app" });
  return win;
}

/** A renderer announced on __THREE_DEVTOOLS__ (as three.js does), then rendering a scene. */
function renderFrames(frames: number) {
  const original = vi.fn();
  const renderer = { isWebGLRenderer: true, domElement: { width: 640, height: 480 }, render: original };
  win.__THREE_DEVTOOLS__!.dispatchEvent(new CustomEvent("observe", { detail: renderer }));
  const scene = new THREE.Scene().add(new THREE.Object3D(), new THREE.Object3D());
  const camera = new THREE.PerspectiveCamera();
  for (let i = 0; i < frames; i++) renderer.render(scene, camera);
  return { renderer, original };
}

describe("cooperative bridge marker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is set only while the Studio drives the page", () => {
    stubPage("");
    registerStudioBridge({ labId: "app", handles: {} as never })();
    expect(pageHasStudioBridge()).toBe(false);

    stubPage("?studio=1");
    const stop = registerStudioBridge({ labId: "app", handles: {} as never });
    expect(pageHasStudioBridge()).toBe(true);
    stop();
    stop(); // a second cleanup must not unbalance the count
    expect(win.__FORGE_STUDIO_BRIDGE__).toBe(0);
    expect(pageHasStudioBridge()).toBe(false);
  });
});

describe("zero-code attach", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    win.__forgeStudioAttach?.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("attaches after the settle period when the page has no bridge of its own", () => {
    stubPage("?studio=1");
    installAutoAttach({ settleMs: 100 });
    const { renderer, original } = renderFrames(3);
    expect(renderer.render).not.toBe(original);
    vi.advanceTimersByTime(150);
    expect(win.__forgeStudioAttach!.attached()).toBe(true);
    expect(win.__forgeStudioAttach!.deferred()).toBe(false);
    expect(pageHasStudioBridge()).toBe(true);
    expect(original).toHaveBeenCalledTimes(3);
  });

  it("steps aside and unhooks the renderer when the page registered its own bridge", () => {
    stubPage("?studio=1");
    installAutoAttach({ settleMs: 100 });
    const { renderer, original } = renderFrames(1);
    registerStudioBridge({ labId: "app", handles: {} as never }); // the app's own forge-studio-sdk
    vi.advanceTimersByTime(150);
    expect(win.__forgeStudioAttach!.attached()).toBe(false);
    expect(win.__forgeStudioAttach!.deferred()).toBe(true);
    expect(renderer.render).toBe(original);
    expect(win.__FORGE_STUDIO_BRIDGE__).toBe(1); // only the app's bridge
  });

  it("stays idle without ?studio=1 or ?patch=", () => {
    stubPage("");
    installAutoAttach({ settleMs: 100 });
    renderFrames(3);
    vi.advanceTimersByTime(1000);
    expect(win.__forgeStudioAttach!.attached()).toBe(false);
    expect(pageHasStudioBridge()).toBe(false);
  });
});
