/**
 * Preload script. Runs sandboxed, so it may import nothing but `electron`; everything else
 * is bundled in. Exposes exactly one object to the page.
 */
import { contextBridge, ipcRenderer } from "electron";
import { createBridge } from "./bridge.ts";

contextBridge.exposeInMainWorld("omega", createBridge(ipcRenderer));
