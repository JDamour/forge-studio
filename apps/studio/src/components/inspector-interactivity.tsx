
import { Gamepad2, Plus, Trash2 } from "lucide-react";
import { CHEMICALS } from "@forge-studio/sdk/chemicals";
import { defaultBinding } from "@forge-studio/sdk/manifest";
import type { CustomApparatusNode, InteractableBinding, InteractableCategory, InteractionAction, InteractionActionType, QuizOption } from "@forge-studio/sdk/types";
import { EmptyState, NumberInput, Row, Section, SelectRow, TextRow, ToggleRow } from "./inspector-fields";
import { useStudio } from "./studio-controller";

const CATEGORIES: { value: InteractableCategory; label: string }[] = [
  { value: "object", label: "Object" },
  { value: "chem", label: "Chemical" },
  { value: "tool", label: "Tool" },
  { value: "station", label: "Safety station" },
  { value: "hazard", label: "Hazard" },
  { value: "zone", label: "Zone" },
];

const ACTIONS: { value: InteractionActionType; label: string; hint: string }[] = [
  { value: "inspect", label: "Inspect card", hint: "Shows an info card with title, description and formula." },
  { value: "chemical", label: "Chemical", hint: "Picks up a reagent from the ChemLab chemical library (or a custom one)." },
  { value: "hazard", label: "Hazard", hint: "Clicking fixes it: the object animates out and the student earns XP." },
  { value: "station", label: "Safety station", hint: "Uses an eyewash / extinguisher / spill kit style station." },
  { value: "quiz", label: "Quiz question", hint: "Asks a multiple-choice question with feedback." },
  { value: "none", label: "None (hover label only)", hint: "Shows the hover label but does nothing on click." },
];

const STATION_KINDS = [
  { value: "eyewash", label: "Eyewash" },
  { value: "extinguisher", label: "Extinguisher" },
  { value: "spillkit", label: "Spill kit" },
  { value: "fume-hood", label: "Fume hood" },
  { value: "sink", label: "Sink" },
  { value: "custom", label: "Custom" },
] as const;

const CUSTOM_CHEM = "__custom__";

function actionTemplate(type: InteractionActionType, node: CustomApparatusNode): InteractionAction {
  switch (type) {
    case "inspect":
      return { type, title: node.name, description: "" };
    case "chemical":
      return { type, chemicalId: Object.keys(CHEMICALS)[0] ?? "hcl" };
    case "hazard":
      return { type, hazardId: `hazard-${node.id}`, fixMessage: `${node.name} made safe.`, xpReward: 25 };
    case "station":
      return { type, stationKind: "custom", message: `Used ${node.name}.` };
    case "quiz":
      return {
        type,
        question: `What is the safest way to handle the ${node.name.toLowerCase()}?`,
        options: [
          { text: "Follow the SOP and wear PPE", correct: true, explain: "Correct — procedures and PPE come first." },
          { text: "Improvise", correct: false, explain: "Never improvise with lab equipment." },
        ],
      };
    default:
      return { type: "none" };
  }
}

/** Interact tab: bind a custom apparatus as a clickable ChemLab interactable. */
export function InspectorInteractivity() {
  const s = useStudio();
  const key = s.selection.nodeKey;
  if (!key) return <EmptyState>Select a custom apparatus to make it clickable in the lab.</EmptyState>;
  const node = key.startsWith("custom:") ? s.manifest.customNodes.find(n => `custom:${n.id}` === key) : undefined;
  if (!node) {
    return (
      <EmptyState>
        {s.selection.kind === "interactable"
          ? "This is one of the lab's built-in interactables — its behaviour is defined in the lab code."
          : "Only custom apparatus can be bound. Add one from the Assets tab."}
      </EmptyState>
    );
  }
  if (s.ready && !s.ready.capabilities.customInteract) {
    return <EmptyState>This lab does not expose an interaction hook (onCustomInteract), so custom bindings would do nothing.</EmptyState>;
  }

  const binding = node.interactable;
  const update = (fn: (b: InteractableBinding) => void, label: string, mergeKey?: string) =>
    s.updateCustomNode(
      node.id,
      n => {
        const b = n.interactable ?? defaultBinding(n);
        fn(b);
        n.interactable = b;
      },
      label,
      mergeKey ? `interact:${node.id}:${mergeKey}` : undefined,
    );
  const setAction = (fn: (a: InteractionAction) => void, label: string, mergeKey?: string) => update(b => fn(b.action), label, mergeKey);

  return (
    <div>
      <Section title="Interactable">
        <ToggleRow
          label="Clickable in the lab"
          hint="Registers this object with the lab's interaction system"
          checked={!!binding?.enabled}
          onChange={v => update(b => void (b.enabled = v), v ? "Enable interaction" : "Disable interaction")}
        />
        {binding?.enabled && (
          <>
            <TextRow label="Hover label" value={binding.label} onChange={v => update(b => void (b.label = v || node.name), "Interaction label")} />
            <SelectRow label="Category" value={binding.category} options={CATEGORIES} onChange={v => update(b => void (b.category = v), "Interaction category")} />
            <ToggleRow label="Hover glow" checked={binding.hoverGlow} onChange={v => update(b => void (b.hoverGlow = v), "Hover glow")} />
            <Row label="Walk-up (m)">
              <NumberInput label="Walk distance" value={binding.walkDistance ?? 1.5} step={0.1} min={0.5} max={5} onChange={v => update(b => void (b.walkDistance = v), "Walk distance", "walk")} />
            </Row>
            <div className="text-[10px] st-faint font-mono">id {binding.interactableId}</div>
          </>
        )}
      </Section>

      {binding?.enabled && (
        <Section title="On click">
          <SelectRow
            label="Action"
            value={binding.action.type}
            options={ACTIONS.map(a => ({ value: a.value, label: a.label }))}
            onChange={type =>
              update(b => {
                b.action = actionTemplate(type, node);
                if (type === "hazard") b.category = "hazard";
                else if (type === "chemical") b.category = "chem";
                else if (type === "station") b.category = "station";
              }, "Interaction action")
            }
          />
          <p className="text-[10.5px] st-faint leading-snug">{ACTIONS.find(a => a.value === binding.action.type)?.hint}</p>
          <ActionEditor action={binding.action} setAction={setAction} />
          <button type="button" className="st-btn w-full justify-center" onClick={() => s.setMode("playtest")} title="Switch to Playtest (P) and click the object">
            <Gamepad2 className="h-3.5 w-3.5" /> Try it in Playtest
          </button>
        </Section>
      )}
    </div>
  );
}

function ActionEditor({ action, setAction }: { action: InteractionAction; setAction: (fn: (a: InteractionAction) => void, label: string, mergeKey?: string) => void }) {
  switch (action.type) {
    case "inspect":
      return (
        <>
          <TextRow label="Title" value={action.title} onChange={v => setAction(a => void ((a as typeof action).title = v), "Inspect title")} />
          <TextRow label="Description" multiline value={action.description} onChange={v => setAction(a => void ((a as typeof action).description = v), "Inspect description")} />
          <TextRow label="Formula (optional)" value={action.formula ?? ""} onChange={v => setAction(a => void ((a as typeof action).formula = v || undefined), "Inspect formula")} />
          <TextRow label="Hazard note (optional)" value={action.hazardNote ?? ""} onChange={v => setAction(a => void ((a as typeof action).hazardNote = v || undefined), "Hazard note")} />
        </>
      );
    case "chemical": {
      const custom = action.customChemical;
      return (
        <>
          <SelectRow
            label="Chemical"
            value={custom ? CUSTOM_CHEM : action.chemicalId}
            options={[...Object.values(CHEMICALS).map(c => ({ value: c.id, label: `${c.name} (${c.formula})` })), { value: CUSTOM_CHEM, label: "Custom chemical…" }]}
            onChange={v =>
              setAction(a => {
                const c = a as typeof action;
                if (v === CUSTOM_CHEM) c.customChemical = c.customChemical ?? { name: "Unknown solution", formula: "?", pH: 7, concentration: 0.1, color: "#9ad8ff", hazards: [] };
                else {
                  c.chemicalId = v;
                  delete c.customChemical;
                }
              }, "Chemical")
            }
          />
          {custom && (
            <div className="space-y-2 rounded-md border st-border p-2">
              <TextRow label="Name" value={custom.name} onChange={v => setAction(a => void ((a as typeof action).customChemical!.name = v), "Chemical name")} />
              <TextRow label="Formula" value={custom.formula} onChange={v => setAction(a => void ((a as typeof action).customChemical!.formula = v), "Chemical formula")} />
              <Row label="pH / mol·L⁻¹">
                <NumberInput label="pH" value={custom.pH} step={0.1} min={0} max={14} onChange={v => setAction(a => void ((a as typeof action).customChemical!.pH = v), "Chemical pH", "ph")} />
                <NumberInput label="Concentration" value={custom.concentration} step={0.01} min={0} onChange={v => setAction(a => void ((a as typeof action).customChemical!.concentration = v), "Concentration", "conc")} />
              </Row>
              <TextRow
                label="Hazards (comma separated)"
                value={custom.hazards.join(", ")}
                onChange={v => setAction(a => void ((a as typeof action).customChemical!.hazards = v.split(",").map(h => h.trim()).filter(Boolean)), "Chemical hazards")}
              />
            </div>
          )}
        </>
      );
    }
    case "hazard":
      return (
        <>
          <TextRow label="Fix message" value={action.fixMessage} onChange={v => setAction(a => void ((a as typeof action).fixMessage = v), "Hazard message")} />
          <Row label="XP reward">
            <NumberInput label="XP reward" value={action.xpReward} step={5} min={0} precision={0} onChange={v => setAction(a => void ((a as typeof action).xpReward = Math.round(v)), "Hazard XP", "xp")} />
          </Row>
          <TextRow label="Hazard id" value={action.hazardId} onChange={v => setAction(a => void ((a as typeof action).hazardId = v || (a as typeof action).hazardId), "Hazard id")} />
        </>
      );
    case "station":
      return (
        <>
          <SelectRow label="Station" value={action.stationKind} options={[...STATION_KINDS]} onChange={v => setAction(a => void ((a as typeof action).stationKind = v), "Station kind")} />
          <TextRow label="Message" multiline value={action.message} onChange={v => setAction(a => void ((a as typeof action).message = v), "Station message")} />
        </>
      );
    case "quiz":
      return <QuizEditor question={action.question} options={action.options} setAction={setAction} />;
    default:
      return null;
  }
}

function QuizEditor({
  question,
  options,
  setAction,
}: {
  question: string;
  options: QuizOption[];
  setAction: (fn: (a: InteractionAction) => void, label: string, mergeKey?: string) => void;
}) {
  type Quiz = Extract<InteractionAction, { type: "quiz" }>;
  const edit = (fn: (q: Quiz) => void, label: string) => setAction(a => fn(a as Quiz), label);
  return (
    <div className="space-y-2">
      <TextRow label="Question" multiline value={question} onChange={v => edit(q => void (q.question = v), "Quiz question")} />
      {options.map((o, i) => (
        <div key={i} className="rounded-md border st-border p-2 space-y-1.5">
          <div className="flex items-center gap-2">
            <input
              type="radio"
              name="quiz-correct"
              checked={o.correct}
              onChange={() => edit(q => q.options.forEach((x, j) => (x.correct = j === i)), "Correct answer")}
              aria-label={`Mark option ${i + 1} correct`}
            />
            <span className="text-[10px] st-faint flex-1">Option {i + 1}{o.correct ? " · correct" : ""}</span>
            {options.length > 2 && (
              <button type="button" className="st-faint hover:text-[var(--st-danger)]" onClick={() => edit(q => void q.options.splice(i, 1), "Remove option")} aria-label={`Remove option ${i + 1}`}>
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
          <TextRow label="Answer" value={o.text} onChange={v => edit(q => void (q.options[i].text = v), "Quiz answer")} />
          <TextRow label="Feedback" value={o.explain} onChange={v => edit(q => void (q.options[i].explain = v), "Quiz feedback")} />
        </div>
      ))}
      {options.length < 5 && (
        <button type="button" className="st-btn w-full justify-center" onClick={() => edit(q => void q.options.push({ text: "New answer", correct: false, explain: "" }), "Add option")}>
          <Plus className="h-3.5 w-3.5" /> Add answer
        </button>
      )}
    </div>
  );
}
