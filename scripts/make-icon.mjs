#!/usr/bin/env node
/**
 * Builds the macOS app icon: apps/desktop/build/icon.svg → apps/desktop/build/icon.icns.
 *
 * Uses only tools that ship with macOS — `sips` (or Quick Look's `qlmanage` where sips
 * cannot read SVG) to rasterise, `iconutil` to assemble — so the repository needs no image
 * dependency. Run it again whenever icon.svg changes; the .icns is what electron-builder
 * packages.
 *
 * Usage: node scripts/make-icon.mjs [input.svg] [output.icns]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const BUILD_DIR = join(import.meta.dirname, "..", "apps", "desktop", "build");
const input = resolve(process.argv[2] ?? join(BUILD_DIR, "icon.svg"));
const output = resolve(process.argv[3] ?? join(BUILD_DIR, "icon.icns"));

/** The sizes `iconutil` expects in an .iconset: each point size at 1x and 2x. */
const POINT_SIZES = [16, 32, 128, 256, 512];
const MASTER_SIZE = 1024;

function run(command, args) {
  return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function pixelSize(file) {
  const info = run("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file]);
  const width = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
  const height = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
  return { width, height };
}

/** Rasterises the SVG to a square PNG, keeping transparency. */
function rasterise(svg, workDir) {
  const master = join(workDir, "master.png");
  try {
    run("sips", ["-s", "format", "png", svg, "--out", master]);
  } catch {
    // Older systems: sips has no SVG reader, but Quick Look does.
    run("qlmanage", ["-t", "-s", String(MASTER_SIZE), "-o", workDir, svg]);
    run("sips", ["-s", "format", "png", join(workDir, `${basename(svg)}.png`), "--out", master]);
  }
  if (!existsSync(master)) {
    throw new Error(`Could not rasterise ${svg}`);
  }
  const { width, height } = pixelSize(master);
  if (width !== height || width < MASTER_SIZE) {
    throw new Error(
      `Expected a square image of at least ${MASTER_SIZE}px from ${svg}, got ${width}×${height}. ` +
        `Give the SVG width="${MASTER_SIZE}" height="${MASTER_SIZE}".`,
    );
  }
  return master;
}

function main() {
  if (process.platform !== "darwin") {
    throw new Error("make-icon needs macOS (sips and iconutil).");
  }
  if (!existsSync(input)) {
    throw new Error(`Icon source not found: ${input}`);
  }

  const workDir = mkdtempSync(join(tmpdir(), "omega-icon-"));
  try {
    const master = rasterise(input, workDir);
    const iconset = join(workDir, "icon.iconset");
    mkdirSync(iconset);
    for (const points of POINT_SIZES) {
      for (const scale of [1, 2]) {
        const pixels = String(points * scale);
        const name = `icon_${points}x${points}${scale === 2 ? "@2x" : ""}.png`;
        run("sips", ["-z", pixels, pixels, master, "--out", join(iconset, name)]);
      }
    }
    mkdirSync(dirname(output), { recursive: true });
    run("iconutil", ["--convert", "icns", "--output", output, iconset]);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  console.log(`make-icon: wrote ${output} (${Math.round(statSync(output).size / 1024)} kB)`);
}

try {
  main();
} catch (error) {
  console.error(`make-icon: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
