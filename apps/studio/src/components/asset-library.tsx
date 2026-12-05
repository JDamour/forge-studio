
import { useEffect, useMemo, useRef, useState } from "react";
import { FlaskConical, Image as ImageIcon, Plus, Search, Sun, Trash2, Upload } from "lucide-react";
import { disposeObjectDeep } from "@forge-studio/sdk/materials";
import { renderThumbnail } from "@forge-studio/sdk/model-loader";
import { STARTER_APPARATUS, createStarterApparatus, starterAssetId, type StarterKind } from "@forge-studio/sdk/starter-apparatus";
import type { AssetRecord } from "@forge-studio/sdk/types";
import { cn } from "@/lib/utils";
import { formatBytes, useStudio } from "./studio-controller";

export const ASSET_DRAG_MIME = "application/x-forge-studio-asset";

/** Starter thumbnails are rendered once per page session and cached here. */
const starterThumbCache = new Map<StarterKind, string>();

function useStarterThumbnails() {
  const [thumbs, setThumbs] = useState<Map<StarterKind, string>>(() => new Map(starterThumbCache));
  useEffect(() => {
    let cancelled = false;
    const pending = STARTER_APPARATUS.filter(info => !starterThumbCache.has(info.kind));
    if (pending.length === 0) return;
    // Render one thumbnail per frame so the panel stays responsive.
    let i = 0;
    const step = () => {
      if (cancelled || i >= pending.length) return;
      const info = pending[i++];
      try {
        const object = createStarterApparatus(info.kind);
        starterThumbCache.set(info.kind, renderThumbnail(object, 160));
        disposeObjectDeep(object, { disposeTextures: true });
        setThumbs(new Map(starterThumbCache));
      } catch {
        /* WebGL unavailable → icon fallback */
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return () => {
      cancelled = true;
    };
  }, []);
  return thumbs;
}

export function AssetLibrary() {
  const s = useStudio();
  const fileInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const thumbs = useStarterThumbnails();
  const q = query.trim().toLowerCase();

  const starters = useMemo(
    () => STARTER_APPARATUS.filter(info => !q || info.name.toLowerCase().includes(q) || info.tags.some(t => t.includes(q))),
    [q],
  );
  const imported = useMemo(() => s.assets.filter(a => !q || a.name.toLowerCase().includes(q) || a.fileName.toLowerCase().includes(q)), [s.assets, q]);
  const models = imported.filter(a => a.category !== "hdri" && a.category !== "texture");
  const hdris = imported.filter(a => a.category === "hdri");
  const textures = imported.filter(a => a.category === "texture");

  const onFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    setBusy(true);
    try {
      await s.importFiles(Array.from(list));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="p-2 space-y-2 border-b st-border">
        <input
          ref={fileInput}
          type="file"
          multiple
          accept=".glb,.gltf,.obj,.fbx,.hdr,.exr,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={e => void onFiles(e.target.files)}
        />
        <button type="button" className="st-btn st-btn-primary w-full justify-center" onClick={() => fileInput.current?.click()} disabled={busy}>
          <Upload className="h-3.5 w-3.5" />
          {busy ? "Importing…" : "Import model / HDRI / texture"}
        </button>
        <p className="text-[10px] st-faint leading-snug">.glb .gltf .obj .fbx · .hdr .exr · .png .jpg .webp — or drop files onto the viewport.</p>
        <div className="relative">
          <Search className="h-3.5 w-3.5 absolute left-2 top-1/2 -translate-y-1/2 st-faint" />
          <input className="st-input pl-7" placeholder="Search assets" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search assets" />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto st-scroll p-2 space-y-4">
        <AssetGroup title="Starter kit" count={starters.length}>
          <div className="grid grid-cols-2 gap-1.5">
            {starters.map(info => (
              <AssetCard
                key={info.kind}
                assetId={starterAssetId(info.kind)}
                name={info.name}
                subtitle={info.description}
                thumbnail={thumbs.get(info.kind)}
                fallback={<FlaskConical className="h-6 w-6 st-faint" />}
                onAdd={() => void s.addAssetToScene(starterAssetId(info.kind))}
              />
            ))}
          </div>
        </AssetGroup>

        <AssetGroup title="Imported models" count={models.length}>
          {models.length === 0 ? (
            <p className="text-[11px] st-faint">No imported models yet. Stored in this browser (IndexedDB).</p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {models.map(a => (
                <ImportedCard key={a.id} asset={a} onAdd={() => void s.addAssetToScene(a.id)} onDelete={() => void s.removeAsset(a.id)} />
              ))}
            </div>
          )}
        </AssetGroup>

        {hdris.length > 0 && (
          <AssetGroup title="HDRI environments" count={hdris.length}>
            <div className="grid grid-cols-2 gap-1.5">
              {hdris.map(a => (
                <ImportedCard key={a.id} asset={a} icon={<Sun className="h-6 w-6 st-faint" />} addLabel="Apply" onAdd={() => s.hdriHandler.current(a.id)} onDelete={() => void s.removeAsset(a.id)} />
              ))}
            </div>
          </AssetGroup>
        )}

        {textures.length > 0 && (
          <AssetGroup title="Textures" count={textures.length}>
            <div className="grid grid-cols-3 gap-1.5">
              {textures.map(a => (
                <ImportedCard key={a.id} asset={a} compact icon={<ImageIcon className="h-5 w-5 st-faint" />} onDelete={() => void s.removeAsset(a.id)} />
              ))}
            </div>
          </AssetGroup>
        )}
      </div>
    </div>
  );
}

function AssetGroup({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="st-section-title flex items-center justify-between">
        {title}
        <span className="st-faint font-mono">{count}</span>
      </h3>
      {children}
    </section>
  );
}

function ImportedCard({
  asset,
  onAdd,
  onDelete,
  icon,
  addLabel,
  compact,
}: {
  asset: AssetRecord;
  onAdd?: () => void;
  onDelete: () => void;
  icon?: React.ReactNode;
  addLabel?: string;
  compact?: boolean;
}) {
  return (
    <AssetCard
      assetId={asset.id}
      name={asset.name}
      subtitle={`${asset.format.toUpperCase()} · ${formatBytes(asset.byteSize)}`}
      thumbnail={asset.thumbnailDataUrl}
      fallback={icon ?? <FlaskConical className="h-6 w-6 st-faint" />}
      onAdd={onAdd}
      addLabel={addLabel}
      onDelete={onDelete}
      compact={compact}
      draggable={asset.category !== "texture"}
    />
  );
}

function AssetCard({
  assetId,
  name,
  subtitle,
  thumbnail,
  fallback,
  onAdd,
  onDelete,
  addLabel = "Add",
  compact,
  draggable = true,
}: {
  assetId: string;
  name: string;
  subtitle?: string;
  thumbnail?: string;
  fallback: React.ReactNode;
  onAdd?: () => void;
  onDelete?: () => void;
  addLabel?: string;
  compact?: boolean;
  draggable?: boolean;
}) {
  return (
    <div
      className={cn("group relative rounded-md border st-border overflow-hidden bg-[var(--st-panel-2)] hover:border-[var(--st-border-strong)] transition", draggable && "cursor-grab active:cursor-grabbing")}
      draggable={draggable}
      onDragStart={e => {
        e.dataTransfer.setData(ASSET_DRAG_MIME, assetId);
        e.dataTransfer.setData("text/plain", assetId);
        e.dataTransfer.effectAllowed = "copy";
      }}
      title={subtitle ? `${name}\n${subtitle}` : name}
      data-asset-id={assetId}
    >
      <div className={cn("flex items-center justify-center bg-[radial-gradient(circle_at_50%_35%,var(--st-raised),transparent_75%)]", compact ? "aspect-square" : "aspect-[4/3]")}>
        {thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumbnail} alt="" className="h-full w-full object-contain pointer-events-none" draggable={false} />
        ) : (
          fallback
        )}
      </div>
      {!compact && (
        <div className="px-1.5 py-1">
          <div className="text-[11px] font-medium truncate">{name}</div>
          {subtitle && <div className="text-[9.5px] st-faint truncate">{subtitle}</div>}
        </div>
      )}
      <div className="absolute top-1 right-1 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
        {onAdd && (
          <button type="button" className="st-btn !h-6 !px-1.5 bg-[var(--st-panel)] text-[10px]" onClick={onAdd} aria-label={`${addLabel} ${name}`}>
            <Plus className="h-3 w-3" />
            {addLabel}
          </button>
        )}
        {onDelete && (
          <button type="button" className="st-btn !h-6 !px-1.5 bg-[var(--st-panel)] hover:!text-[var(--st-danger)]" onClick={onDelete} aria-label={`Delete ${name}`}>
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
