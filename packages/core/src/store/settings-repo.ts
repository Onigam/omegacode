import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_SETTINGS, Settings } from "@omegacode/contracts";
import type { Logger } from "../logger.ts";

export interface SettingsRepo {
  get(): Settings;
  set(settings: Settings): void;
}

/**
 * One JSON row. Stored settings are laid over the defaults so that a setting added in a later
 * version gets its default instead of failing validation; a row that still does not validate
 * (hand-edited, corrupted) falls back to the defaults rather than keeping the app from starting.
 */
export function createSettingsRepo(db: DatabaseSync, log: Logger): SettingsRepo {
  const read = db.prepare("SELECT json FROM settings WHERE id = 1");
  const write = db.prepare(
    "INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json",
  );

  function load(): Settings {
    const json = read.get()?.json;
    if (typeof json !== "string") return DEFAULT_SETTINGS;
    try {
      const stored: unknown = JSON.parse(json);
      const overrides = typeof stored === "object" && stored !== null ? stored : {};
      return Settings.parse({ ...DEFAULT_SETTINGS, ...overrides });
    } catch (error) {
      log.warn("stored settings are invalid, using defaults", {
        error: error instanceof Error ? error.message : String(error),
      });
      return DEFAULT_SETTINGS;
    }
  }

  // Settings are read on most requests and change rarely; the engine is the only writer.
  let cached: Settings | null = null;
  return {
    get() {
      cached ??= load();
      return cached;
    },
    set(settings) {
      write.run(JSON.stringify(settings));
      cached = settings;
    },
  };
}
