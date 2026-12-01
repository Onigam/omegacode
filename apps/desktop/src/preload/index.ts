/**
 * Preload script. Runs sandboxed, so it may import nothing but `electron`; everything else
 * is bundled in. Exposes exactly one object to the page, and takes WebRTC away from it.
 */
import { contextBridge, ipcRenderer } from "electron";
import { createBridge } from "./bridge.ts";
import { removeGlobals, WEBRTC_GLOBALS } from "./remove-globals.ts";

contextBridge.exposeInMainWorld("omega", createBridge(ipcRenderer));
contextBridge.executeInMainWorld({ func: removeGlobals, args: [WEBRTC_GLOBALS] });
