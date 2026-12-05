/**
 * Starter reagent library for "chemical" interactions. Plain data — extend or
 * replace it in your app; the Studio also supports fully custom chemicals.
 */

export type ChemicalType = "strong_acid" | "weak_acid" | "strong_base" | "weak_base" | "salt" | "water" | "indicator" | "unknown";

export interface Chemical {
  id: string;
  name: string;
  formula: string;
  type: ChemicalType;
  concentration: number; // mol/L
  volume: number; // mL (in bottle)
  pH: number;
  hazards: string[];
  color: string;
  description?: string;
  acidEquivalents?: number;
}

export const CHEMICALS: Record<string, Chemical> = {
  hcl: {
    id: "hcl", name: "Hydrochloric Acid", formula: "HCl",
    type: "strong_acid", concentration: 0.1, volume: 250, pH: 1.0,
    hazards: ["corrosive"], color: "#e9f4fb",
    description: "Strong acid. Fully dissociates in water. pH ≈ 1 at 0.1 M.",
  },
  h2so4: {
    id: "h2so4", name: "Sulfuric Acid", formula: "H₂SO₄",
    type: "strong_acid", concentration: 0.0401, volume: 250, pH: 1.4,
    acidEquivalents: 2, hazards: ["corrosive"], color: "#fff4e6",
    description: "Diprotic strong acid. H₂SO₄ + 2NaOH → Na₂SO₄ + 2H₂O.",
  },
  naoh: {
    id: "naoh", name: "Sodium Hydroxide", formula: "NaOH",
    type: "strong_base", concentration: 0.1, volume: 250, pH: 13.0,
    hazards: ["corrosive", "caustic"], color: "#e9f4fb",
    description: "Strong base. Fully dissociates. pH ≈ 13 at 0.1 M.",
  },
  water: {
    id: "water", name: "Distilled Water", formula: "H₂O",
    type: "water", concentration: 0, volume: 500, pH: 7.0,
    hazards: [], color: "#e9f4fb",
    description: "Neutral solvent. Used for dilution and rinsing.",
  },
  phenolphthalein: {
    id: "phenolphthalein", name: "Phenolphthalein", formula: "C₂₀H₁₄O₄",
    type: "indicator", concentration: 0, volume: 30, pH: 7,
    hazards: ["flammable"], color: "#f5d0ff",
    description: "Indicator: colourless below pH 8.2, pink above.",
  },
  universal: {
    id: "universal", name: "Universal Indicator", formula: "—",
    type: "indicator", concentration: 0, volume: 30, pH: 7,
    hazards: [], color: "#bce8a0",
    description: "Color spectrum across pH: red (acid) → green (neutral) → purple (base).",
  },
};
