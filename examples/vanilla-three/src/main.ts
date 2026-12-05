/**
 * Example: an ordinary three.js app ("gallery") wired to Forge Studio.
 * The only Forge Studio-specific code is the registerStudioBridge() call at the
 * bottom — everything else is the app as you would write it anyway.
 *
 *   npm run dev:example          → http://localhost:4781
 *   Studio target: http://localhost:4781/
 *   Play a saved patch: http://localhost:4781/?patch=<id>  (Export → Save to project
 *   into examples/vanilla-three/public/studio-patches)
 */

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { registerStudioBridge, type StudioInteractableLike } from "@forge-studio/sdk";

const host = document.getElementById("app")!;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(host.clientWidth, host.clientHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
host.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#1a1f2b");
const camera = new THREE.PerspectiveCamera(50, host.clientWidth / host.clientHeight, 0.1, 200);
camera.position.set(6, 4.5, 8);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 0);
controls.enableDamping = true;

// Ground
const ground = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshStandardMaterial({ color: "#2a3142", roughness: 0.8 }));
ground.name = "room-floor";
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// Pedestals with exhibits — the app's own clickable objects
const interactables: StudioInteractableLike[] = [];
const info = document.querySelector(".hud")!;
const exhibits: [string, THREE.BufferGeometry, string][] = [
  ["Knot", new THREE.TorusKnotGeometry(0.35, 0.12, 128, 16), "#f472b6"],
  ["Crystal", new THREE.OctahedronGeometry(0.45), "#22d3ee"],
  ["Sphere", new THREE.SphereGeometry(0.42, 48, 24), "#facc15"],
];
exhibits.forEach(([name, geometry, color], i) => {
  const x = (i - 1) * 2.4;
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.6, 1, 40), new THREE.MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.4 }));
  pedestal.name = `pedestal-${name.toLowerCase()}`;
  pedestal.position.set(x, 0.5, 0);
  pedestal.castShadow = pedestal.receiveShadow = true;
  const exhibit = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.3 }));
  exhibit.name = `exhibit-${name.toLowerCase()}`;
  exhibit.position.set(x, 1.55, 0);
  exhibit.castShadow = true;
  scene.add(pedestal, exhibit);
  interactables.push({ id: `exhibit-${i}`, label: name, mesh: exhibit, category: "object", onClick: () => (info.innerHTML = `<b>${name}</b> — clicked in the app's own handler.`) });
});

// Lights
const hemi = new THREE.HemisphereLight("#dbeafe", "#1e293b", 0.8);
hemi.name = "Ambient sky";
const key = new THREE.SpotLight("#ffffff", 60, 30, Math.PI / 5, 0.4);
key.name = "Key spot";
key.position.set(3, 7, 4);
key.castShadow = true;
scene.add(hemi, key);

// The app's own click handling (Forge Studio pushes Studio-made interactables into the same list)
const raycaster = new THREE.Raycaster();
renderer.domElement.addEventListener("click", e => {
  const r = renderer.domElement.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = raycaster.intersectObjects(interactables.map(i => i.mesh), true)[0];
  if (!hit) return;
  const item = interactables.find(i => {
    let o: THREE.Object3D | null = hit.object;
    while (o && o !== i.mesh) o = o.parent;
    return !!o;
  });
  item?.onClick?.();
});

addEventListener("resize", () => {
  renderer.setSize(host.clientWidth, host.clientHeight);
  camera.aspect = host.clientWidth / host.clientHeight;
  camera.updateProjectionMatrix();
});
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// ─── Forge Studio ─────────────────────────────────────────────────────────
// A no-op unless the URL has ?studio=1 (inside the Studio) or ?patch=<id>.
registerStudioBridge({
  labId: "gallery-example",
  handles: { scene, camera, renderer, floor: ground, interactables },
});
