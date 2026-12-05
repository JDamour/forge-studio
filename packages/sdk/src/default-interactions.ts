/**
 * Framework-free interaction UI used when the host app passes no
 * `onCustomInteract` handler: a small glass card rendered into the host page
 * for inspect / chemical / station / quiz actions, and a toast for hazards.
 * Everything is scoped under `[data-forge-studio-ui]` and removed on close.
 */

import type { CustomInteractContext } from "./bridge.js";
import { CHEMICALS } from "./chemicals.js";
import type { InteractableBinding } from "./types.js";

const STYLE_ID = "forge-studio-interaction-style";
const CSS = `
[data-forge-studio-ui]{position:fixed;inset:0;z-index:2147482000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(2,6,23,.45);backdrop-filter:blur(4px);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
[data-forge-studio-ui] .lf-card{position:relative;max-width:420px;width:100%;border-radius:20px;padding:22px;border:1px solid rgba(34,211,238,.3);background:rgba(2,6,23,.88);color:#f8fafc;box-shadow:0 24px 60px rgba(8,145,178,.25)}
[data-forge-studio-ui] .lf-kicker{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#67e8f9;margin-bottom:4px}
[data-forge-studio-ui] h3{margin:0 0 8px;font-size:18px;font-weight:650}
[data-forge-studio-ui] p{margin:6px 0;color:#cbd5e1}
[data-forge-studio-ui] .lf-formula{font-family:ui-monospace,Consolas,monospace;color:#a5f3fc}
[data-forge-studio-ui] .lf-hazard{margin-top:10px;padding:8px 10px;border-radius:10px;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35);color:#fde68a}
[data-forge-studio-ui] button{font:inherit;cursor:pointer}
[data-forge-studio-ui] .lf-close{position:absolute;top:12px;right:12px;width:28px;height:28px;border-radius:8px;border:0;background:rgba(255,255,255,.08);color:#e2e8f0}
[data-forge-studio-ui] .lf-opt{display:block;width:100%;text-align:left;margin-top:8px;padding:9px 12px;border-radius:10px;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.7);color:#f1f5f9}
[data-forge-studio-ui] .lf-opt[data-state=ok]{border-color:#22c55e;background:rgba(34,197,94,.15)}
[data-forge-studio-ui] .lf-opt[data-state=bad]{border-color:#ef4444;background:rgba(239,68,68,.15)}
[data-forge-studio-toast]{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147482001;padding:10px 16px;border-radius:12px;background:rgba(2,6,23,.9);border:1px solid rgba(34,197,94,.45);color:#dcfce7;font:14px system-ui,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.35)}
`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

export function showToast(text: string, ms = 2600) {
  ensureStyle();
  document.querySelectorAll("[data-forge-studio-toast]").forEach(n => n.remove());
  const toast = el("div", { textContent: text });
  toast.dataset.forgeStudioToast = "true";
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), ms);
}

function openCard(kicker: string, title: string, body: (card: HTMLDivElement) => void) {
  ensureStyle();
  document.querySelectorAll("[data-forge-studio-ui]").forEach(n => n.remove());
  const backdrop = el("div");
  backdrop.dataset.forgeStudioUi = "true";
  const card = el("div", { className: "lf-card" });
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", title);
  const close = () => {
    backdrop.remove();
    window.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  const closeBtn = el("button", { className: "lf-close", type: "button", textContent: "✕", title: "Close" });
  closeBtn.addEventListener("click", close);
  card.append(closeBtn, el("div", { className: "lf-kicker", textContent: kicker }), el("h3", { textContent: title }));
  body(card);
  backdrop.addEventListener("click", e => e.target === backdrop && close());
  window.addEventListener("keydown", onKey, true);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  return close;
}

/** Default handler for Studio-authored interactions (used when the host supplies none). */
export function showDefaultInteraction(binding: InteractableBinding, ctx: CustomInteractContext) {
  const a = binding.action;
  switch (a.type) {
    case "none":
      return;
    case "inspect":
      openCard("Inspect", a.title || binding.label, card => {
        if (a.description) card.append(el("p", { textContent: a.description }));
        if (a.formula) card.append(el("p", { className: "lf-formula", textContent: a.formula }));
        if (a.hazardNote) card.append(el("div", { className: "lf-hazard", textContent: `⚠ ${a.hazardNote}` }));
      });
      return;
    case "chemical": {
      const lib = CHEMICALS[a.chemicalId];
      const chem = a.customChemical ?? (lib ? { name: lib.name, formula: lib.formula, pH: lib.pH, concentration: lib.concentration, color: lib.color, hazards: lib.hazards } : null);
      openCard("Chemical", chem?.name ?? binding.label, card => {
        if (!chem) return void card.append(el("p", { textContent: `Unknown chemical "${a.chemicalId}".` }));
        card.append(el("p", { className: "lf-formula", textContent: chem.formula }));
        card.append(el("p", { textContent: lib?.description ?? `${chem.concentration} M · pH ${chem.pH}` }));
        if (chem.hazards.length) card.append(el("div", { className: "lf-hazard", textContent: `⚠ ${chem.hazards.join(", ")}` }));
      });
      return;
    }
    case "station":
      openCard("Station", binding.label, card => card.append(el("p", { textContent: a.message || `${a.stationKind} station` })));
      return;
    case "hazard":
      ctx.resolve();
      showToast(`✓ ${a.fixMessage || "Hazard resolved"}${a.xpReward ? `  +${a.xpReward} XP` : ""}`);
      return;
    case "quiz":
      openCard("Quiz", a.question || binding.label, card => {
        const feedback = el("p");
        a.options.forEach(option => {
          const btn = el("button", { className: "lf-opt", type: "button", textContent: option.text });
          btn.addEventListener("click", () => {
            btn.dataset.state = option.correct ? "ok" : "bad";
            feedback.textContent = `${option.correct ? "✓ Correct" : "✗ Not quite"}${option.explain ? ` — ${option.explain}` : ""}`;
          });
          card.append(btn);
        });
        card.append(feedback);
      });
      return;
  }
}
