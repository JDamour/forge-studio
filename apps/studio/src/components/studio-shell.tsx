
import { useState, type ReactNode } from "react";
import { Boxes, FolderTree } from "lucide-react";
import { cn } from "@/lib/utils";
import { AssetLibrary } from "./asset-library";
import { updateLighting, useEnvironmentWiring } from "./environment-actions";
import { InspectorPanel } from "./inspector-panel";
import { ExportDialog } from "./export-dialog";
import { PatchMenu } from "./patch-menu";
import { SceneOutliner } from "./scene-outliner";
import { StudioContext, useStudioController } from "./studio-controller";
import { StudioToolbar } from "./studio-toolbar";
import { StudioViewport } from "./studio-viewport";

type LeftTab = "outliner" | "assets";

/** Main Scene Studio shell: toolbar · outliner · live lab viewport · inspector. */
export function StudioShell() {
  const controller = useStudioController();
  const [leftTab, setLeftTab] = useState<LeftTab>("outliner");
  useEnvironmentWiring(controller);
  const customLights = (controller.manifest.lighting?.lights ?? []).filter(l => !l.id.startsWith("base:")).map(l => ({ id: l.id, name: l.name, enabled: l.enabled }));

  return (
    <StudioContext.Provider value={controller}>
      <div className="studio-root h-[100dvh] w-screen flex flex-col overflow-hidden text-[13px]" data-theme={controller.theme}>
        <StudioToolbar
          right={
            <div className="flex items-center gap-1.5 min-w-0">
              <ExportDialog />
              <PatchMenu />
            </div>
          }
        />
        <div className="flex-1 flex min-h-0">
          <aside className="w-[280px] shrink-0 border-r st-border st-panel flex flex-col min-h-0" aria-label="Scene">
            <div className="flex items-center gap-1 p-1.5 border-b st-border">
              <TabButton active={leftTab === "outliner"} onClick={() => setLeftTab("outliner")} icon={<FolderTree className="h-3.5 w-3.5" />}>
                Outliner
              </TabButton>
              <TabButton active={leftTab === "assets"} onClick={() => setLeftTab("assets")} icon={<Boxes className="h-3.5 w-3.5" />}>
                Assets
              </TabButton>
            </div>
            <div className="flex-1 min-h-0">
              {leftTab === "outliner" ? (
                <SceneOutliner
                  extras={{
                    onDeleteCustom: controller.deleteCustom,
                    onToggleLock: controller.toggleLock,
                    customLights,
                    onToggleLight: id =>
                      void updateLighting(controller, l => {
                        const light = l.lights.find(x => x.id === id);
                        if (light) light.enabled = !light.enabled;
                      }, "Toggle light"),
                  }}
                />
              ) : (
                <AssetLibrary />
              )}
            </div>
          </aside>

          <StudioViewport />

          <aside className="w-[320px] shrink-0 border-l st-border st-panel flex flex-col min-h-0" aria-label="Inspector">
            <InspectorPanel />
          </aside>
        </div>
      </div>
    </StudioContext.Provider>
  );
}

export function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon?: ReactNode; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} data-active={active ? "true" : undefined} className={cn("st-btn flex-1")} role="tab" aria-selected={active}>
      {icon}
      {children}
    </button>
  );
}
