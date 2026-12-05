/** IIFE entry for dist/forge-attach.js (see attach.ts). */
import { installAutoAttach } from "./attach.js";

const config = (window as Window & { __FORGE_STUDIO_ATTACH__?: Parameters<typeof installAutoAttach>[0] }).__FORGE_STUDIO_ATTACH__;
installAutoAttach(config ?? {});
