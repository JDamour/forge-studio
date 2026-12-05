/**
 * forge-studio-sdk — connect any three.js app to Forge Studio.
 *
 *   import { registerStudioBridge } from "forge-studio-sdk";
 *
 * This entry stays tiny: the editor runtime (OrbitControls, TransformControls,
 * loaders, patch runner) is code-split and only loaded with `?studio=1` or
 * `?patch=<id>` in the page URL.
 */

export {
  registerStudioBridge,
  readStudioUrlFlags,
  connectToLabFrame,
  DEFAULT_STUDIO_ORIGINS,
  EXTERNAL_SDK_SNIPPET,
  type RegisterStudioBridgeOptions,
  type StudioSceneHandles,
  type StudioInteractableLike,
  type StudioWaypointLike,
  type StudioControlsLike,
  type CustomInteractContext,
  type StudioBridge,
  type LabBridge,
} from "./bridge.js";
export { installAutoAttach, type AttachConfig } from "./attach.js";
export type * from "./types.js";
