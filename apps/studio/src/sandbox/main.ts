/**
 * Built-in sandbox: an empty, well-lit room the Studio can edit when you have
 * no app of your own yet (build a scene from the asset library, then export
 * GLB / TypeScript / a patch). It is also the reference integration of
 * @forge-studio/sdk: handles, waypoints, quick travel and brightness hooks.
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { registerStudioBridge, type StudioWaypointLike } from "@forge-studio/sdk";

const app = document.getElementById("app")!;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(app.clientWidth, app.clientHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#c9d3e0");
scene.fog = new THREE.Fog("#c9d3e0", 24, 60);

const camera = new THREE.PerspectiveCamera(55, app.clientWidth / app.clientHeight, 0.05, 200);
camera.position.set(7.5, 5.2, 9);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.9, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.update();

// ─── Room (names follow Forge Studio's room-surface convention) ──────────────────
const mat = (color: string, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const W = 14;
const D = 12;
const H = 4.2;

const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat("#cfd6e0", 0.55, 0.04));
floor.name = "room-floor";
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const grid = new THREE.GridHelper(W, W * 2, 0x8b97a8, 0xaab4c2);
grid.name = "floor-grid";
grid.position.y = 0.002;
(grid.material as THREE.Material).transparent = true;
(grid.material as THREE.Material).opacity = 0.35;
scene.add(grid);

const wallMat = mat("#e8edf3", 0.9);
const wall = (name: string, w: number, x: number, z: number, ry: number) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H), wallMat);
  m.name = name;
  m.position.set(x, H / 2, z);
  m.rotation.y = ry;
  m.receiveShadow = true;
  scene.add(m);
};
wall("room-wall-north", W, 0, -D / 2, 0);
wall("room-wall-west", D, -W / 2, 0, Math.PI / 2);
wall("room-wall-east", D, W / 2, 0, -Math.PI / 2);

const stripeMat = new THREE.MeshStandardMaterial({ color: "#22d3ee", emissive: "#22d3ee", emissiveIntensity: 0.35 });
const stripe = (name: string, w: number, x: number, z: number, ry: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, 0.02), stripeMat);
  m.name = name;
  m.position.set(x, 1.1, z);
  m.rotation.y = ry;
  scene.add(m);
};
stripe("accent-stripe-north", W, 0, -D / 2 + 0.02, 0);
stripe("accent-stripe-west", D, -W / 2 + 0.02, 0, Math.PI / 2);

// Work table
const bench = new THREE.Group();
bench.name = "lab-bench";
const top = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 1.4), mat("#2b3240", 0.35, 0.1));
top.name = "lab-bench-top";
top.position.y = 0.91;
top.castShadow = top.receiveShadow = true;
bench.add(top);
for (const [x, z] of [[-1.65, -0.55], [1.65, -0.55], [-1.65, 0.55], [1.65, 0.55]]) {
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.87, 0.08), mat("#5b6472", 0.4, 0.6));
  leg.name = "lab-bench-leg";
  leg.position.set(x, 0.435, z);
  leg.castShadow = true;
  bench.add(leg);
}
scene.add(bench);

// ─── Lights ──────────────────────────────────────────────────────────────────
const hemi = new THREE.HemisphereLight("#f4f8ff", "#8a94a6", 0.9);
hemi.name = "Sky light";
scene.add(hemi);
const sun = new THREE.DirectionalLight("#ffffff", 2.2);
sun.name = "Key light";
sun.position.set(5, 9, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
sun.shadow.bias = -0.0004;
scene.add(sun);
const fill = new THREE.PointLight("#bfe9ff", 6, 12, 2);
fill.name = "Fill light";
fill.position.set(-4, 3, 2);
scene.add(fill);

// ─── Quick-travel waypoints ──────────────────────────────────────────────────
let waypoints: StudioWaypointLike[] = [
  { id: "entrance", label: "Entrance", icon: "🚪", position: new THREE.Vector3(0, 0, 5), lookAt: new THREE.Vector3(0, 0.9, 0) },
  { id: "table", label: "Work table", icon: "🧪", position: new THREE.Vector3(0.3, 0, 1.9), lookAt: new THREE.Vector3(0, 0.95, 0) },
];
const markers = new THREE.Group();
markers.name = "waypoints";
scene.add(markers);
const travelBar = document.createElement("div");
travelBar.dataset.studioHud = "travel";
Object.assign(travelBar.style, { position: "fixed", left: "50%", bottom: "16px", transform: "translateX(-50%)", display: "flex", gap: "6px", padding: "6px", borderRadius: "14px", background: "rgba(2,6,23,.65)", backdropFilter: "blur(6px)", font: "13px system-ui,sans-serif", zIndex: "10" });
document.body.appendChild(travelBar);

function rebuildWaypoints() {
  markers.children.slice().forEach(child => {
    markers.remove(child);
    (child as THREE.Mesh).geometry.dispose();
  });
  travelBar.replaceChildren();
  for (const wp of waypoints) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 40), new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(wp.position.x, 0.01, wp.position.z);
    ring.userData.wp = wp;
    markers.add(ring);
    const btn = document.createElement("button");
    btn.textContent = `${wp.icon ?? "📍"} ${wp.label}`;
    Object.assign(btn.style, { border: "0", borderRadius: "10px", padding: "6px 10px", background: "rgba(255,255,255,.08)", color: "#e2e8f0", cursor: "pointer", font: "inherit" });
    btn.onclick = () => travelTo(wp);
    travelBar.appendChild(btn);
  }
}
rebuildWaypoints();

let tween: { from: THREE.Vector3; to: THREE.Vector3; fromT: THREE.Vector3; toT: THREE.Vector3; t0: number } | null = null;
function travelTo(wp: StudioWaypointLike) {
  const to = new THREE.Vector3(wp.position.x, 1.7, wp.position.z);
  const toT = wp.lookAt?.clone() ?? to.clone().add(new THREE.Vector3(0, -0.2, -1));
  tween = { from: camera.position.clone(), to, fromT: controls.target.clone(), toT, t0: performance.now() };
}

// ─── Loop ────────────────────────────────────────────────────────────────────
function onResize() {
  renderer.setSize(app.clientWidth, app.clientHeight);
  camera.aspect = app.clientWidth / app.clientHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", onResize);

renderer.setAnimationLoop(now => {
  if (tween) {
    const k = Math.min(1, (now - tween.t0) / 700);
    const e = 1 - Math.pow(1 - k, 3);
    camera.position.lerpVectors(tween.from, tween.to, e);
    controls.target.lerpVectors(tween.fromT, tween.toT, e);
    if (k >= 1) tween = null;
  }
  controls.update();
  renderer.render(scene, camera);
});

// ─── Forge Studio ────────────────────────────────────────────────────────────────
registerStudioBridge({
  labId: "forge-studio-sandbox",
  handles: { scene, camera, renderer, floor },
  getWaypoints: () => waypoints,
  setWaypoints: next => {
    waypoints = next;
    rebuildWaypoints();
  },
  cameraPresets: {
    overview: { position: [9.5, 7.5, 10.5], target: [0, 0.9, 0] },
    bench: { position: [0.4, 2.1, 3.1], target: [0, 0.95, 0] },
  },
});
