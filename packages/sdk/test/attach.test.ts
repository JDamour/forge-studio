import http from "node:http";
import type { AddressInfo } from "node:net";
import * as THREE from "three";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error — plain ESM module without type declarations
import { createAttachProxy, injectIntoHtml } from "../bin/attach-proxy.mjs";
import { computeCameraPresets, genericBrightness } from "../src/runtime-controller";

describe("attach proxy HTML injection", () => {
  const cfg = { allowedOrigins: ["http://localhost:4780"] };

  it("injects right after <head>", () => {
    const out: string = injectIntoHtml("<!doctype html><html><head><title>x</title></head><body></body></html>", cfg);
    expect(out.indexOf('<script src="/__forgeStudio/attach.js"></script>')).toBeLessThan(out.indexOf("<title>"));
    expect(out).toContain('"allowedOrigins":["http://localhost:4780"]');
  });

  it("handles head attributes, missing head and script-breaking config", () => {
    expect(injectIntoHtml('<html><head lang="en"><meta></head></html>', cfg)).toMatch(/<head lang="en"><script>/);
    expect(injectIntoHtml("<!DOCTYPE html><p>hi</p>", cfg)).toMatch(/^<!DOCTYPE html><script>/);
    expect(injectIntoHtml("<p>hi</p>", { labId: "</script><b>" })).not.toContain("</script><b>");
  });
});

describe("attach proxy end-to-end", () => {
  let upstream: http.Server;
  let proxy: { listen(p: number): Promise<string>; close(): Promise<void> };
  let base = "";

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "content-type": "text/html", "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'" });
        res.end("<html><head></head><body>app</body></html>");
      } else if (req.url === "/go") {
        res.writeHead(302, { location: `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/` });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "text/javascript" });
        res.end("console.log(1)");
      }
    });
    await new Promise<void>(r => upstream.listen(0, "127.0.0.1", () => r()));
    const port = (upstream.address() as AddressInfo).port;
    proxy = createAttachProxy({ target: `http://127.0.0.1:${port}`, studioOrigins: ["http://localhost:4780"], log: () => {} });
    base = await proxy.listen(0);
  });

  afterAll(async () => {
    await proxy.close();
    await new Promise(r => upstream.close(r));
  });

  it("injects into HTML and strips frame-blocking headers", async () => {
    const res = await fetch(`${base}/`);
    const html = await res.text();
    expect(html).toContain("/__forgeStudio/attach.js");
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("content-security-policy")).toBeNull();
  });

  it("passes other assets through untouched and rewrites redirects", async () => {
    expect(await (await fetch(`${base}/main.js`)).text()).toBe("console.log(1)");
    const res = await fetch(`${base}/go`, { redirect: "manual" });
    expect(res.headers.get("location")).toBe(`${base}/`);
  });

  it("serves the attach script route", async () => {
    const res = await fetch(`${base}/__forgeStudio/attach.js`);
    expect(res.headers.get("content-type")).toContain("javascript");
  });
});

describe("runtime helpers", () => {
  it("frames camera presets on scene content and ignores sky domes", () => {
    const scene = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(20, 2, 10));
    box.position.set(100, 1, 0);
    scene.add(box, new THREE.Mesh(new THREE.SphereGeometry(5000)));
    const p = computeCameraPresets(scene);
    expect(p.overview.target[0]).toBeCloseTo(100, 3);
    expect(p.overview.position[0]).toBeGreaterThan(100);
    expect(p.top.position[1]).toBeGreaterThan(2);
    expect(computeCameraPresets(new THREE.Scene(), { top: { position: [1, 2, 3], target: [0, 0, 0] } }).top.position).toEqual([1, 2, 3]);
  });

  it("generic brightness scales from a fixed baseline", () => {
    const scene = new THREE.Scene();
    const light = new THREE.PointLight(0xffffff, 4);
    scene.add(light);
    const renderer = { toneMappingExposure: 1 } as unknown as THREE.WebGLRenderer;
    const set = genericBrightness(scene, renderer);
    set(2);
    expect(light.intensity).toBe(8);
    set(0.5);
    expect(light.intensity).toBe(2);
    set(1);
    expect(light.intensity).toBe(4);
    expect(renderer.toneMappingExposure).toBe(1);
  });
});
