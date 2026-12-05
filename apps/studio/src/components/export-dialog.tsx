
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Box, Code2, Copy, Download, FileJson, FileUp, FolderOpen, HardDriveDownload, Package, X } from "lucide-react";
import { binaryAssets, buildBundle, exportFileNames, generatePatchTypeScript, readPatchFile } from "@forge-studio/sdk/exporters";
import { serializeManifest } from "@forge-studio/sdk/manifest";
import { getAsset, isIndexedDbAvailable, saveAsset } from "@forge-studio/sdk/storage";
import { canWriteProject, defaultProjectRoot, isDesktop, listProjectPatches, pickFolder, saveFile, writePatchToProject, type ProjectPatchSummary } from "@/lib/platform";
import { formatBytes, targetKey, useStudio } from "./studio-controller";

const ROOT_KEY = "forge-studio-project-root";

/** Remember one project folder per target app (origin + path). */
function rootKeyFor(target: string) {
  return `${ROOT_KEY}:${targetKey(target)}`;
}

async function assetBytes(id: string): Promise<Uint8Array | null> {
  if (!isIndexedDbAvailable()) return null;
  const hit = await getAsset(id).catch(() => null);
  return hit ? new Uint8Array(await hit.blob.arrayBuffer()) : null;
}

/** Export (JSON / ZIP / GLB / TypeScript / dev disk) and import of patches. */
export function ExportDialog() {
  const s = useStudio();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [onlyVisible, setOnlyVisible] = useState(true);
  const [disk, setDisk] = useState<{ writable: boolean; patches: ProjectPatchSummary[] } | null>(null);
  const [root, setRoot] = useState("");
  const importInput = useRef<HTMLInputElement>(null);
  const m = s.manifest;
  const names = exportFileNames(m);
  const binaries = binaryAssets(m);
  const totalBytes = binaries.reduce((n, a) => n + a.byteSize, 0);
  const tsCode = useMemo(() => (open ? generatePatchTypeScript(m) : ""), [open, m]);

  const target = m.targetUrl ?? m.targetLabRoute;
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      const writable = await canWriteProject();
      const saved = localStorage.getItem(rootKeyFor(target)) ?? localStorage.getItem(ROOT_KEY);
      const r = saved ?? (await defaultProjectRoot());
      if (cancelled) return;
      setRoot(r);
      setDisk({ writable, patches: writable && r ? await listProjectPatches(r) : [] });
    })();
    return () => {
      cancelled = true;
    };
  }, [open, target]);

  const rememberRoot = (r: string) => {
    setRoot(r);
    localStorage.setItem(rootKeyFor(target), r);
    localStorage.setItem(ROOT_KEY, r);
  };

  const download = async (data: BlobPart | Uint8Array | ArrayBuffer | string, fileName: string, type: string) => {
    const where = await saveFile(data, fileName, type);
    return where;
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (error) {
      s.toast("error", `${label} failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(null);
    }
  };

  const exportZip = () =>
    run("Bundle export", async () => {
      const { bytes, missing } = await buildBundle(m, assetBytes);
      if (!(await download(bytes, names.zip, "application/zip"))) return;
      if (missing.length) s.toast("warn", `${missing.length} asset(s) were not in this browser and are missing from the bundle.`);
      else s.toast("success", `Exported ${names.zip} (${formatBytes(bytes.byteLength)})`);
    });

  const exportGlb = () =>
    run("GLB export", async () => {
      const bridge = s.bridgeRef.current;
      if (!bridge) throw new Error("not connected to a lab");
      const { buffer } = await bridge.request("EXPORT_GLB", { onlyVisible }, { timeoutMs: 60000 });
      if (!(await download(buffer, names.glb, "model/gltf-binary"))) return;
      s.toast("success", `Exported ${names.glb} (${formatBytes(buffer.byteLength)})`);
    });

  const saveToDisk = () =>
    run("Save to project", async () => {
      if (!root.trim()) throw new Error("choose the project folder first (e.g. your-app/public/studio-patches)");
      const assets: { record: (typeof binaries)[number]; blob: Blob }[] = [];
      const missing: string[] = [];
      for (const a of binaries) {
        const hit = await getAsset(a.id).catch(() => null);
        if (hit) assets.push({ record: a, blob: hit.blob });
        else missing.push(a.id);
      }
      const { path, skipped } = await writePatchToProject(root.trim(), m, assets, missing);
      rememberRoot(root.trim());
      s.toast("success", `Written ${path} — serve that folder as /studio-patches and open ?patch=${m.id}.`);
      if (skipped.length) s.toast("warn", `${skipped.length} asset(s) were unavailable and not written.`);
      setDisk(d => (d ? { ...d, patches: [{ id: m.id, name: m.name, targetLabRoute: m.targetLabRoute, updatedAt: m.updatedAt }, ...d.patches.filter(p => p.id !== m.id)] } : d));
    });

  const importFile = (file: File) =>
    run("Import", async () => {
      const { manifest, assets } = readPatchFile(file.name, new Uint8Array(await file.arrayBuffer()));
      for (const record of manifest.assets) {
        const bytes = assets.get(record.id);
        if (bytes) await saveAsset({ ...record, storage: "indexeddb" }, new Blob([bytes as BlobPart], { type: record.mimeType }));
      }
      await s.refreshAssets();
      const missing = binaryAssets(manifest).filter(a => !assets.has(a.id)).length;
      if (targetKey(manifest.targetUrl ?? manifest.targetLabRoute) !== targetKey(s.manifest.targetUrl ?? s.manifest.targetLabRoute)) {
        s.setLabInput(manifest.targetUrl ?? manifest.targetLabRoute);
        s.reload();
      }
      s.loadManifest(manifest);
      s.toast(missing ? "warn" : "success", `Imported "${manifest.name}"${missing ? ` — ${missing} asset(s) must already exist in this browser` : ""}. Save (Ctrl+S) to keep it.`);
      setOpen(false);
    });

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="st-btn !h-7" title="Export or import patches">
          <Download className="h-3.5 w-3.5" /> <span className="hidden 2xl:inline">Export</span>
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
        <Dialog.Content
          className="studio-root fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(720px,94vw)] max-h-[88vh] overflow-y-auto st-scroll rounded-xl border st-border bg-[var(--st-panel)] shadow-2xl p-5 text-[13px]"
          data-theme={s.theme}
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <Dialog.Title className="text-base font-semibold">Export “{m.name}”</Dialog.Title>
              <Dialog.Description className="text-xs st-muted mt-0.5">
                {m.customNodes.length} custom objects · {Object.keys(m.nodeOverrides).length} overrides · {binaries.length} binary assets ({formatBytes(totalBytes)}) · target {m.targetLabRoute}
              </Dialog.Description>
            </div>
            <Dialog.Close className="st-btn !h-7 !w-7 !p-0 justify-center" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <div className="grid sm:grid-cols-2 gap-2.5">
            <ExportCard
              icon={<FileJson className="h-4 w-4" />}
              title="Patch manifest"
              file={names.json}
              description="Non-destructive JSON. Assets are referenced by id (they must exist in the browser or project)."
              action="Download"
              busy={busy === "json"}
              onClick={() =>
                void download(serializeManifest(m), names.json, "application/json").then(where => where && s.toast("success", `Exported ${names.json}`))
              }
            />
            <ExportCard
              icon={<Package className="h-4 w-4" />}
              title="Portable bundle"
              file={names.zip}
              description="manifest.json + every binary asset in one ZIP. Re-import it on any machine."
              action="Download"
              busy={busy === "Bundle export"}
              onClick={exportZip}
            />
            <ExportCard
              icon={<Box className="h-4 w-4" />}
              title="Full scene (.glb)"
              file={names.glb}
              description="Snapshot of the whole lab scene with your changes, for Blender or other engines."
              action="Export"
              busy={busy === "GLB export"}
              disabled={!s.ready}
              onClick={exportGlb}
            >
              <label className="flex items-center gap-1.5 text-[11px] st-muted">
                <input type="checkbox" checked={onlyVisible} onChange={e => setOnlyVisible(e.target.checked)} /> visible objects only
              </label>
            </ExportCard>
            <ExportCard
              icon={<HardDriveDownload className="h-4 w-4" />}
              title="Save to project"
              file={root ? `${root.replace(/[\\/]+$/, "")}/${m.id}/` : "choose a folder…"}
              description={
                disk?.writable
                  ? "Writes manifest.json + assets into your app (e.g. public/studio-patches) so ?patch= works for everyone after you commit."
                  : "Available in the desktop app or while running npm run dev."
              }
              action="Write files"
              busy={busy === "Save to project"}
              disabled={!disk?.writable}
              onClick={saveToDisk}
            >
              {disk?.writable && (
                <div className="flex gap-1">
                  <input
                    className="st-input font-mono !text-[10.5px]"
                    value={root}
                    onChange={e => setRoot(e.target.value)}
                    placeholder={isDesktop() ? "Pick your app's public/studio-patches" : "C:\\path\\to\\app\\public\\studio-patches"}
                    spellCheck={false}
                    aria-label="Project patch folder"
                  />
                  {isDesktop() && (
                    <button type="button" className="st-btn st-btn-outline !h-7 shrink-0" title="Browse…" onClick={() => void pickFolder(root || undefined).then(p => p && rememberRoot(p))}>
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
            </ExportCard>
          </div>

          <section className="mt-3 rounded-lg border st-border">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b st-border">
              <div className="flex items-center gap-2 font-medium">
                <Code2 className="h-4 w-4 st-accent" /> TypeScript <span className="font-mono text-[11px] st-faint">{names.ts}</span>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className="st-btn !h-7"
                  onClick={() => void navigator.clipboard.writeText(tsCode).then(() => s.toast("success", "TypeScript copied"), () => s.toast("error", "Clipboard unavailable"))}
                >
                  <Copy className="h-3.5 w-3.5" /> Copy
                </button>
                <button type="button" className="st-btn st-btn-primary !h-7" onClick={() => void download(tsCode, names.ts, "text/typescript")}>
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
              </div>
            </div>
            <pre className="max-h-56 overflow-auto st-scroll p-3 text-[10.5px] leading-relaxed font-mono st-muted whitespace-pre">{tsCode.split("\n").slice(0, 40).join("\n")}{"\n…"}</pre>
          </section>

          <section className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border st-border px-3 py-2.5">
            <FileUp className="h-4 w-4 st-faint" />
            <div className="flex-1 min-w-[200px]">
              <div className="font-medium">Import a patch</div>
              <div className="text-[11px] st-muted">.forge-studio-patch.json or .forge-studio-bundle.zip — replaces the working patch (undo history is cleared).</div>
            </div>
            <input
              ref={importInput}
              type="file"
              accept=".json,.zip,application/json,application/zip"
              className="hidden"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = "";
              }}
            />
            <button type="button" className="st-btn" onClick={() => importInput.current?.click()} disabled={busy === "Import"}>
              {busy === "Import" ? "Importing…" : "Choose file"}
            </button>
          </section>

          {disk && disk.patches.length > 0 && (
            <p className="mt-3 text-[11px] st-faint">
              Project patches on disk: {disk.patches.map(p => p.name).slice(0, 6).join(", ")}
              {disk.patches.length > 6 ? "…" : ""}
            </p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ExportCard({
  icon,
  title,
  file,
  description,
  action,
  onClick,
  busy,
  disabled,
  children,
}: {
  icon: ReactNode;
  title: string;
  file: string;
  description: string;
  action: string;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-lg border st-border bg-[var(--st-panel-2)] p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2 font-medium">
        <span className="st-accent">{icon}</span>
        {title}
      </div>
      <div className="font-mono text-[10.5px] st-faint truncate" title={file}>
        {file}
      </div>
      <p className="text-[11.5px] st-muted leading-snug flex-1">{description}</p>
      {children}
      <button type="button" className="st-btn st-btn-primary justify-center" onClick={onClick} disabled={disabled || busy}>
        {busy ? "Working…" : action}
      </button>
    </div>
  );
}
