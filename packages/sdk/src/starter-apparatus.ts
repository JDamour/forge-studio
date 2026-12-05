/**
 * Built-in procedural starter apparatus (spec §7.2). Zero external assets:
 * every item is generated from Three.js primitives with its base at y = 0 and
 * real-world-ish dimensions in metres. Every mesh gets its OWN material
 * instance (ChemLab hover-glow mutates emissiveIntensity per material).
 */

import * as THREE from "three";
import type { AssetRecord, InteractableCategory } from "./types.js";

export type StarterKind =
  | "erlenmeyer-flask"
  | "burette-stand"
  | "microscope"
  | "centrifuge"
  | "bunsen-burner"
  | "analytical-balance"
  | "reagent-shelf"
  | "chemical-barrel"
  | "test-tube-rack"
  | "beaker-set";

export interface StarterInfo {
  kind: StarterKind;
  name: string;
  description: string;
  category: AssetRecord["category"];
  interactCategory: InteractableCategory;
  tags: string[];
}

export const STARTER_APPARATUS: StarterInfo[] = [
  { kind: "erlenmeyer-flask", name: "Erlenmeyer Flask", description: "250 mL conical flask with coloured solution.", category: "apparatus", interactCategory: "tool", tags: ["glassware"] },
  { kind: "burette-stand", name: "Burette + Stand", description: "50 mL volumetric burette clamped to a retort stand.", category: "apparatus", interactCategory: "tool", tags: ["titration", "glassware"] },
  { kind: "microscope", name: "Microscope", description: "Compound light microscope with stage and objectives.", category: "apparatus", interactCategory: "tool", tags: ["optics"] },
  { kind: "centrifuge", name: "Centrifuge", description: "Benchtop micro-centrifuge with hinged lid.", category: "apparatus", interactCategory: "tool", tags: ["equipment"] },
  { kind: "bunsen-burner", name: "Bunsen Burner", description: "Gas burner with collar and blue flame.", category: "apparatus", interactCategory: "hazard", tags: ["heat"] },
  { kind: "analytical-balance", name: "Analytical Balance", description: "0.1 mg balance with draft shield.", category: "apparatus", interactCategory: "tool", tags: ["measurement"] },
  { kind: "reagent-shelf", name: "Reagent Shelf", description: "Two-tier shelf with labelled reagent bottles.", category: "furniture", interactCategory: "station", tags: ["storage"] },
  { kind: "chemical-barrel", name: "Chemical Barrel", description: "200 L steel drum with hazard band.", category: "chemical", interactCategory: "hazard", tags: ["storage", "hazard"] },
  { kind: "test-tube-rack", name: "Test Tube Rack", description: "Rack with six coloured test tubes.", category: "apparatus", interactCategory: "tool", tags: ["glassware"] },
  { kind: "beaker-set", name: "Beaker Set", description: "Three graduated beakers (50/100/250 mL).", category: "apparatus", interactCategory: "chem", tags: ["glassware"] },
];

export const STARTER_ASSET_PREFIX = "starter:";

export function starterAssetId(kind: StarterKind): string {
  return `${STARTER_ASSET_PREFIX}${kind}`;
}

export function isStarterAssetId(id: string): boolean {
  return id.startsWith(STARTER_ASSET_PREFIX);
}

export function starterKindOf(assetId: string): StarterKind | null {
  if (!isStarterAssetId(assetId)) return null;
  const kind = assetId.slice(STARTER_ASSET_PREFIX.length) as StarterKind;
  return STARTER_APPARATUS.some(s => s.kind === kind) ? kind : null;
}

export function starterAssetRecord(info: StarterInfo): AssetRecord {
  return {
    id: starterAssetId(info.kind),
    name: info.name,
    fileName: `${info.kind}.procedural`,
    format: "procedural",
    mimeType: "application/x-forge-studio-procedural",
    byteSize: 0,
    category: info.category,
    tags: ["starter", ...info.tags],
    storage: "procedural",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

export const STARTER_ASSETS: AssetRecord[] = STARTER_APPARATUS.map(starterAssetRecord);

// ─── Material factories (always a fresh instance) ────────────────────────────

const glass = () => new THREE.MeshPhysicalMaterial({ color: 0xcfeefb, roughness: 0.05, metalness: 0, transmission: 0.8, thickness: 0.2, transparent: true, opacity: 0.45 });
const metal = (color = 0x9aa0ab) => new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.85 });
const plastic = (color: number, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.05 });
const liquid = (color: number) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.18, roughness: 0.2 });

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, pos: [number, number, number] = [0, 0, 0], name?: string): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...pos);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  return m;
}

function lathe(points: [number, number][], segments = 32): THREE.LatheGeometry {
  return new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments);
}

// ─── Builders ────────────────────────────────────────────────────────────────

function erlenmeyer(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(lathe([[0, 0], [0.07, 0], [0.072, 0.01], [0.03, 0.13], [0.018, 0.15], [0.018, 0.2], [0.021, 0.205]]), glass(), [0, 0, 0], "flask-glass"));
  g.add(mesh(lathe([[0, 0.004], [0.066, 0.004], [0.045, 0.07], [0, 0.07]]), liquid(0xff5ab4), [0, 0, 0], "flask-liquid"));
  return g;
}

function buretteStand(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.015, 0.14), metal(0x3a3f4a), [0, 0.0075, 0], "base"));
  g.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.7, 12), metal(), [0.07, 0.35, 0], "rod"));
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.012, 0.018), metal(), [0.035, 0.52, 0], "clamp"));
  g.add(mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.5, 16, 1, true), glass(), [0, 0.42, 0], "burette"));
  g.add(mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.32, 16), liquid(0x6fb7ff), [0, 0.49, 0], "titrant"));
  g.add(mesh(new THREE.ConeGeometry(0.007, 0.03, 12), glass(), [0, 0.155, 0], "tip"));
  g.add(mesh(new THREE.BoxGeometry(0.03, 0.006, 0.006), plastic(0x2563eb), [0, 0.18, 0], "stopcock"));
  return g;
}

function microscope(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.18, 0.03, 0.22), plastic(0xe8ebf0, 0.4), [0, 0.015, 0], "base"));
  const arm = mesh(new THREE.BoxGeometry(0.04, 0.3, 0.05), plastic(0xe8ebf0, 0.4), [0, 0.17, -0.07], "arm");
  arm.rotation.x = 0.12;
  g.add(arm);
  g.add(mesh(new THREE.BoxGeometry(0.13, 0.012, 0.12), plastic(0x1f2430), [0, 0.13, 0.01], "stage"));
  const tube = mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.16, 20), plastic(0x1f2430, 0.3), [0, 0.3, 0.0], "tube");
  tube.rotation.x = -0.35;
  g.add(tube);
  g.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.05, 16), metal(0xc9ced6), [0, 0.38, -0.03], "eyepiece"));
  g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 20), metal(0x8d939e), [0, 0.215, 0.02], "turret"));
  for (const [x, z] of [[0.015, 0.03], [-0.015, 0.03], [0, 0.005]] as [number, number][]) {
    g.add(mesh(new THREE.CylinderGeometry(0.006, 0.005, 0.035, 12), metal(0xd4af37), [x, 0.19, z], "objective"));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 20), plastic(0x2b3140), [0.04, 0.12, -0.07], "focus-knob"));
  return g;
}

function centrifuge(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.15, 0.16, 0.16, 40), plastic(0xf1f3f7, 0.35), [0, 0.08, 0], "body"));
  const lid = mesh(new THREE.SphereGeometry(0.15, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x8fd3ff, roughness: 0.1, transmission: 0.6, transparent: true, opacity: 0.55 }), [0, 0.16, 0], "lid");
  lid.scale.y = 0.35;
  g.add(lid);
  g.add(mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 32), metal(0x6b7280), [0, 0.165, 0], "rotor"));
  g.add(mesh(new THREE.BoxGeometry(0.09, 0.04, 0.012), plastic(0x111827, 0.3), [0, 0.06, 0.155], "panel"));
  g.add(mesh(new THREE.BoxGeometry(0.05, 0.018, 0.004), new THREE.MeshStandardMaterial({ color: 0x0b2a1a, emissive: 0x22c55e, emissiveIntensity: 1.2 }), [0, 0.065, 0.162], "display"));
  return g;
}

function bunsenBurner(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.02, 24), metal(0x4b5563), [0, 0.01, 0], "base"));
  g.add(mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.13, 16), metal(0xb08d57), [0, 0.085, 0], "barrel"));
  g.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 16), metal(0x8b6b3d), [0, 0.04, 0], "collar"));
  g.add(mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.05, 8), metal(0x8b6b3d), [0.03, 0.02, 0], "inlet"));
  const flame = mesh(new THREE.ConeGeometry(0.014, 0.09, 16), new THREE.MeshBasicMaterial({ color: 0x4ab4ff, transparent: true, opacity: 0.8 }), [0, 0.195, 0], "flame");
  flame.castShadow = false;
  g.add(flame);
  return g;
}

function analyticalBalance(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.08, 0.32), plastic(0xf5f6f8, 0.4), [0, 0.04, 0], "body"));
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshPhysicalMaterial({ color: 0xe6f6ff, roughness: 0.05, transmission: 0.85, transparent: true, opacity: 0.25 }), [0, 0.18, -0.04], "draft-shield"));
  g.add(mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.006, 32), metal(0xd1d5db), [0, 0.085, -0.04], "pan"));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.03, 0.01), plastic(0x111827, 0.3), [0, 0.05, 0.161], "display-panel"));
  g.add(mesh(new THREE.BoxGeometry(0.08, 0.016, 0.003), new THREE.MeshStandardMaterial({ color: 0x082f49, emissive: 0x38bdf8, emissiveIntensity: 1.1 }), [0, 0.052, 0.167], "display"));
  return g;
}

function reagentShelf(): THREE.Group {
  const g = new THREE.Group();
  const wood = () => plastic(0x6b4f3a, 0.7);
  for (const y of [0.02, 0.42]) g.add(mesh(new THREE.BoxGeometry(0.8, 0.03, 0.25), wood(), [0, y, 0], "board"));
  for (const x of [-0.39, 0.39]) g.add(mesh(new THREE.BoxGeometry(0.02, 0.8, 0.25), wood(), [x, 0.4, 0], "side"));
  g.add(mesh(new THREE.BoxGeometry(0.8, 0.8, 0.01), wood(), [0, 0.4, -0.12], "back"));
  const colors = [0xef4444, 0x3b82f6, 0x22c55e, 0xf59e0b, 0xa855f7, 0x06b6d4];
  colors.forEach((c, i) => {
    const row = i < 3 ? 0.035 : 0.435;
    const x = -0.24 + (i % 3) * 0.24;
    g.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 16), new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, emissive: c, emissiveIntensity: 0.12 }), [x, row + 0.08, 0.02], "bottle"));
    g.add(mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 12), plastic(0x1f2937), [x, row + 0.175, 0.02], "cap"));
  });
  return g;
}

function chemicalBarrel(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 40), metal(0x1d4ed8), [0, 0.44, 0], "drum"));
  for (const y of [0.29, 0.59]) {
    const rib = mesh(new THREE.TorusGeometry(0.292, 0.012, 8, 48), metal(0x1e3a8a), [0, y, 0], "rib");
    rib.rotation.x = Math.PI / 2;
    g.add(rib);
  }
  g.add(mesh(new THREE.CylinderGeometry(0.293, 0.293, 0.12, 40, 1, true), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45, side: THREE.DoubleSide }), [0, 0.74, 0], "hazard-band"));
  g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 16), metal(0x9ca3af), [0.15, 0.89, 0], "bung"));
  return g;
}

function testTubeRack(): THREE.Group {
  const g = new THREE.Group();
  const frame = () => plastic(0xe5e7eb, 0.45);
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.012, 0.07), frame(), [0, 0.006, 0], "base"));
  g.add(mesh(new THREE.BoxGeometry(0.3, 0.012, 0.07), frame(), [0, 0.08, 0], "top"));
  for (const x of [-0.145, 0.145]) g.add(mesh(new THREE.BoxGeometry(0.01, 0.08, 0.07), frame(), [x, 0.045, 0], "end"));
  const colors = [0xf43f5e, 0xf59e0b, 0x84cc16, 0x06b6d4, 0x8b5cf6, 0xec4899];
  colors.forEach((c, i) => {
    const x = -0.11 + i * 0.044;
    g.add(mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.13, 14, 1, true), glass(), [x, 0.075, 0], "tube"));
    g.add(mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.05, 14), liquid(c), [x, 0.04, 0], "sample"));
  });
  return g;
}

function beakerSet(): THREE.Group {
  const g = new THREE.Group();
  const specs: [number, number, number, number][] = [
    [0.025, 0.06, -0.12, 0x60a5fa],
    [0.032, 0.08, 0, 0x34d399],
    [0.042, 0.11, 0.13, 0xfbbf24],
  ];
  specs.forEach(([r, h, x, c]) => {
    g.add(mesh(new THREE.CylinderGeometry(r, r, h, 28, 1, true), glass(), [x, h / 2, 0], "beaker"));
    const floor = mesh(new THREE.CircleGeometry(r, 28), glass(), [x, 0.001, 0], "beaker-floor");
    floor.rotation.x = -Math.PI / 2;
    g.add(floor);
    g.add(mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, h * 0.55, 28), liquid(c), [x, h * 0.28, 0], "solution"));
  });
  return g;
}

const BUILDERS: Record<StarterKind, () => THREE.Group> = {
  "erlenmeyer-flask": erlenmeyer,
  "burette-stand": buretteStand,
  microscope,
  centrifuge,
  "bunsen-burner": bunsenBurner,
  "analytical-balance": analyticalBalance,
  "reagent-shelf": reagentShelf,
  "chemical-barrel": chemicalBarrel,
  "test-tube-rack": testTubeRack,
  "beaker-set": beakerSet,
};

/** Build a fresh starter apparatus (new geometries + materials every call). */
export function createStarterApparatus(kind: StarterKind): THREE.Group {
  const group = BUILDERS[kind]();
  group.name = `starter-${kind}`;
  return group;
}
