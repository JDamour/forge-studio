
import { useCallback, useEffect, useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Copy, ExternalLink, FilePlus2, FolderOpen, Save, Trash2 } from "lucide-react";
import { createEmptyManifest } from "@forge-studio/sdk/manifest";
import { deletePatch, isIndexedDbAvailable, listPatches, savePatch } from "@forge-studio/sdk/storage";
import type { ScenePatchManifest } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { targetKey, useStudio } from "./studio-controller";

/** Content fingerprint that ignores the timestamp so "unsaved" reflects real edits. */
function fingerprint(m: ScenePatchManifest) {
  const { updatedAt: _u, ...rest } = m;
  void _u;
  return JSON.stringify(rest);
}

/** Shareable lab URL that auto-applies a saved patch. */
export function patchLabUrl(s: Pick<ReturnType<typeof useStudio>, "resolved">, m: ScenePatchManifest): string {
  const fromManifest = m.targetUrl ? new URL(m.targetUrl, window.location.origin).origin : null;
  const origin = fromManifest ?? s.resolved?.pageUrl.origin ?? window.location.origin;
  return `${origin}${m.targetLabRoute}?patch=${encodeURIComponent(m.id)}`;
}

/** Patch name, Save (Ctrl+S), saved-patch browser and share link. */
export function PatchMenu({ extra }: { extra?: ReactNode }) {
  const s = useStudio();
  const [saved, setSaved] = useState<ScenePatchManifest[]>([]);
  const [savedPrint, setSavedPrint] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(s.manifest.name);
  useEffect(() => setName(s.manifest.name), [s.manifest.name]);

  const refresh = useCallback(async () => {
    if (!isIndexedDbAvailable()) return;
    const list = await listPatches().catch(() => []);
    setSaved(list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    return list;
  }, []);

  // Know whether the working patch matches its saved copy (after reloads too).
  useEffect(() => {
    void refresh().then(list => {
      const match = list?.find(p => p.id === s.manifestRef.current.id);
      setSavedPrint(match ? fingerprint(match) : null);
    });
  }, [refresh, s.manifest.id, s.manifestRef]);

  const dirty = savedPrint !== fingerprint(s.manifest);
  const { toast, manifestRef } = s;

  const save = useCallback(async () => {
    if (!isIndexedDbAvailable()) return toast("error", "IndexedDB is unavailable — export the patch instead.");
    setSaving(true);
    try {
      const m = manifestRef.current;
      await savePatch(m);
      setSavedPrint(fingerprint(m));
      await refresh();
      const sameOrigin = !m.targetUrl || new URL(m.targetUrl, window.location.origin).origin === window.location.origin;
      toast(
        "success",
        sameOrigin
          ? `Saved "${m.name}" — open ${m.targetLabRoute}?patch=${m.id} to play it.`
          : `Saved "${m.name}" in the Studio. To play it inside your app, use Export → Save to project.`,
      );
    } catch (error) {
      toast("error", `Save failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSaving(false);
    }
  }, [manifestRef, refresh, toast]);

  // Ctrl/Cmd+S from the studio window or forwarded from the lab iframe.
  useEffect(() => {
    const prev = s.extraShortcuts.current;
    s.extraShortcuts.current = e => {
      if ((e.ctrl || e.meta) && e.key.toLowerCase() === "s") {
        void save();
        return true;
      }
      return prev(e);
    };
    return () => {
      s.extraShortcuts.current = prev;
    };
  }, [s.extraShortcuts, save]);

  const openPatch = (p: ScenePatchManifest) => {
    if (dirty && !window.confirm(`Discard unsaved changes to "${s.manifest.name}"?`)) return;
    if (targetKey(p.targetUrl ?? p.targetLabRoute) !== targetKey(s.manifest.targetUrl ?? s.manifest.targetLabRoute)) {
      s.setLabInput(p.targetUrl ?? p.targetLabRoute);
      s.reload();
    }
    s.loadManifest(p);
    setSavedPrint(fingerprint(p));
    toast("info", `Opened "${p.name}"`);
  };

  const newPatch = () => {
    if (dirty && !window.confirm(`Discard unsaved changes to "${s.manifest.name}"?`)) return;
    const m = createEmptyManifest(s.manifest.targetLabRoute, s.resolved?.pageUrl.toString());
    s.loadManifest(m);
    setSavedPrint(null);
  };

  const copyLink = async () => {
    const url = patchLabUrl(s, s.manifest);
    try {
      await navigator.clipboard.writeText(url);
      toast("success", dirty ? "Link copied — save first so the lab can load the latest version." : "Lab link copied.");
    } catch {
      window.prompt("Copy this link", url);
    }
  };

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <input
        className="st-input !h-7 !w-32 2xl:!w-40 min-w-[6rem] text-xs"
        value={name}
        onChange={e => setName(e.target.value)}
        onBlur={() => name.trim() && name !== s.manifest.name && s.commit("Rename patch", m => void (m.name = name.trim()))}
        onKeyDown={e => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        aria-label="Patch name"
        title={`Patch id: ${s.manifest.id}`}
      />
      <button type="button" className={cn("st-btn !h-7 relative", dirty && "st-btn-primary")} onClick={() => void save()} disabled={saving} title="Save patch to this browser (Ctrl+S)">
        <Save className="h-3.5 w-3.5" />
        {saving ? "Saving…" : dirty ? "Save" : "Saved"}
      </button>
      <DropdownMenu.Root onOpenChange={open => open && void refresh()}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="st-btn !h-7 !px-1.5" aria-label="Patch menu" title="Patches">
            <FolderOpen className="h-3.5 w-3.5" />
            <ChevronDown className="h-3 w-3" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="studio-root z-50 w-80 rounded-lg border st-border bg-[var(--st-raised)] p-1 shadow-2xl text-xs" data-theme={s.theme}>
            <MenuItem onSelect={newPatch} icon={<FilePlus2 className="h-3.5 w-3.5" />}>New empty patch</MenuItem>
            <MenuItem onSelect={() => void copyLink()} icon={<Copy className="h-3.5 w-3.5" />}>Copy lab link (?patch=)</MenuItem>
            <MenuItem
              onSelect={() => window.open(patchLabUrl(s, s.manifest), "_blank", "noopener")}
              icon={<ExternalLink className="h-3.5 w-3.5" />}
              disabled={savedPrint === null}
            >
              Open saved patch in the lab
            </MenuItem>
            {extra}
            <DropdownMenu.Separator className="my-1 h-px bg-[var(--st-border)]" />
            <DropdownMenu.Label className="px-2 py-1 st-section-title">Saved in this browser · {saved.length}</DropdownMenu.Label>
            <div className="max-h-72 overflow-y-auto st-scroll">
              {saved.length === 0 && <div className="px-2 py-2 st-faint">No saved patches yet.</div>}
              {saved.map(p => (
                <DropdownMenu.Item
                  key={p.id}
                  onSelect={() => openPatch(p)}
                  className={cn("group flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer outline-none data-[highlighted]:bg-[var(--st-hover)]", p.id === s.manifest.id && "bg-[var(--st-active)]")}
                >
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="truncate text-[10px] st-faint">
                      {p.targetLabRoute} · {p.customNodes.length} objects · {new Date(p.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="opacity-0 group-hover:opacity-100 st-faint hover:text-[var(--st-danger)]"
                    onClick={async e => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!window.confirm(`Delete saved patch "${p.name}"? This cannot be undone.`)) return;
                      await deletePatch(p.id);
                      if (p.id === s.manifest.id) setSavedPrint(null);
                      await refresh();
                    }}
                    aria-label={`Delete ${p.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

export function MenuItem({ onSelect, icon, children, disabled }: { onSelect: () => void; icon?: ReactNode; children: ReactNode; disabled?: boolean }) {
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      disabled={disabled}
      className="flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer outline-none data-[highlighted]:bg-[var(--st-hover)] data-[disabled]:opacity-40 data-[disabled]:cursor-default"
    >
      {icon}
      {children}
    </DropdownMenu.Item>
  );
}
