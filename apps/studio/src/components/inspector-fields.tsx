
import { useEffect, useId, useState, type ReactNode } from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

export function Section({ title, actions, children, className }: { title: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("px-3 py-3 border-b st-border space-y-2.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="st-section-title">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2">
      <label className="st-label truncate" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="min-w-0 flex items-center gap-1.5">{children}</div>
    </div>
  );
}

/** Numeric input that commits on change but keeps a local draft while typing. */
export function NumberInput({
  value,
  onChange,
  step = 0.01,
  min,
  max,
  precision = 3,
  label,
  className,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  precision?: number;
  label?: string;
  className?: string;
}) {
  const fmt = (v: number) => (Number.isFinite(v) ? String(Number(v.toFixed(precision))) : "0");
  const [draft, setDraft] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(fmt(value));
  }, [value, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (text: string) => {
    const n = Number(text);
    if (!Number.isFinite(n)) return;
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <input
      type="number"
      aria-label={label}
      className={cn("st-input font-mono px-1.5 text-[11px]", className)}
      value={draft}
      step={step}
      min={min}
      max={max}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onChange={e => {
        setDraft(e.target.value);
        if (e.target.value !== "" && e.target.value !== "-") commit(e.target.value);
      }}
      onKeyDown={e => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export function Vec3Input({ value, onChange, step, precision, labels = ["X", "Y", "Z"] }: { value: [number, number, number]; onChange: (v: [number, number, number]) => void; step?: number; precision?: number; labels?: string[] }) {
  return (
    <div className="grid grid-cols-3 gap-1 w-full">
      {value.map((v, i) => (
        <div key={i} className="relative">
          <span className={cn("absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold pointer-events-none", i === 0 ? "text-red-400" : i === 1 ? "text-green-400" : "text-blue-400")}>{labels[i]}</span>
          <NumberInput
            label={labels[i]}
            value={v}
            step={step}
            precision={precision}
            className="pl-4"
            onChange={n => {
              const next = [...value] as [number, number, number];
              next[i] = n;
              onChange(next);
            }}
          />
        </div>
      ))}
    </div>
  );
}

export function SliderRow({ label, value, min, max, step = 0.01, onChange, format }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <input id={id} type="range" className="flex-1 min-w-0" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} />
      <span className="w-10 text-right font-mono text-[10px] st-muted tabular-nums">{format ? format(value) : value.toFixed(2)}</span>
    </Row>
  );
}

export function ColorRow({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Row label={label} htmlFor={id}>
      <input id={id} type="color" value={normalizeHex(value)} onChange={e => onChange(e.target.value)} />
      <input
        className="st-input font-mono text-[11px]"
        value={draft}
        onChange={e => {
          setDraft(e.target.value);
          if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value.toLowerCase());
        }}
        onBlur={() => setDraft(value)}
        aria-label={`${label} hex`}
      />
    </Row>
  );
}

export function ToggleRow({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="st-label">
        {label}
        {hint && <span className="block st-faint text-[10px]">{hint}</span>}
      </label>
      <SwitchPrimitive.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        className="h-4 w-7 shrink-0 rounded-full border st-border relative transition data-[state=checked]:bg-[var(--st-accent)] bg-[var(--st-input)]"
      >
        <SwitchPrimitive.Thumb className="block h-3 w-3 rounded-full bg-white shadow translate-x-0.5 transition data-[state=checked]:translate-x-[13px]" />
      </SwitchPrimitive.Root>
    </div>
  );
}

export function SelectRow<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <select id={id} className="st-input" value={value} onChange={e => onChange(e.target.value as T)}>
        {options.map(o => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

export function TextRow({ label, value, onChange, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const props = {
    id,
    className: "st-input",
    value: draft,
    placeholder,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => draft !== value && onChange(draft),
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="st-label block">
        {label}
      </label>
      {multiline ? <textarea rows={3} {...props} /> : <input {...props} onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />}
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="p-4 text-xs st-muted leading-relaxed">{children}</div>;
}

export function normalizeHex(v: string | undefined): string {
  if (!v) return "#ffffff";
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v : "#ffffff";
}
