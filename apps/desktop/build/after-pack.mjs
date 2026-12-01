/**
 * electron-builder `afterPack` hook: runs on the assembled .app, before it is signed.
 *
 * node-pty starts shells through `spawn-helper`, and its published prebuild lacks the
 * executable bit. The engine restores the bit at runtime, but that cannot work when the app
 * runs from a read-only location (straight from the mounted .dmg), so the packaged copy is
 * made correct here. A missing helper fails the build: an app without terminals must not ship.
 */
import { chmod, readdir } from "node:fs/promises";
import { join } from "node:path";

export default async function afterPack(context) {
  const prebuilds = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Resources",
    "app.asar.unpacked",
    "node_modules",
    "node-pty",
    "prebuilds",
  );
  const platforms = await readdir(prebuilds);
  if (platforms.length === 0) {
    throw new Error(`No node-pty prebuild was packaged in ${prebuilds}`);
  }
  for (const platform of platforms) {
    await chmod(join(prebuilds, platform, "spawn-helper"), 0o755);
  }
}
