import type { DatabaseSync } from "node:sqlite";
import { DEFAULT_SETTINGS, ProviderId, Settings } from "@omegacode/contracts";
import type { z } from "zod";
import type { Logger } from "../logger.ts";

export interface SettingsRepo {
  get(): Settings;
  set(settings: Settings): void;
}

type ProviderSettings = Settings["providers"][ProviderId];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Stored settings laid over the defaults one field at a time. A field that is missing (added
 * in a later version) or invalid (hand-edited, damaged) gets its default; every other field
 * keeps its stored value, and a provider added later gets its defaults next to the stored
 * ones. Nothing a user set is lost because something else in the row is wrong.
 */
export function mergeStoredSettings(stored: unknown, onInvalid: (field: string) => void): Settings {
  const source = isRecord(stored) ? stored : {};
  function field<T>(schema: z.ZodType<T>, value: unknown, fallback: T, name: string): T {
    if (value === undefined) return fallback;
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    onInvalid(name);
    return fallback;
  }

  const shape = Settings.shape;
  const providerShape = shape.providers.valueType.shape;
  const storedProviders = isRecord(source.providers) ? source.providers : {};
  const providers = { ...DEFAULT_SETTINGS.providers };
  for (const id of ProviderId.options) {
    const defaults: ProviderSettings = DEFAULT_SETTINGS.providers[id];
    const entry = Object.hasOwn(storedProviders, id) ? storedProviders[id] : undefined;
    if (entry !== undefined && !isRecord(entry)) onInvalid(`providers.${id}`);
    const values = isRecord(entry) ? entry : {};
    providers[id] = {
      binaryPath: field(
        providerShape.binaryPath,
        values.binaryPath,
        defaults.binaryPath,
        `providers.${id}.binaryPath`,
      ),
      defaultModel: field(
        providerShape.defaultModel,
        values.defaultModel,
        defaults.defaultModel,
        `providers.${id}.defaultModel`,
      ),
    };
  }

  // Written out field by field so that a setting added to the contract fails to compile
  // here until it is given its place.
  return {
    theme: field(shape.theme, source.theme, DEFAULT_SETTINGS.theme, "theme"),
    fontScale: field(shape.fontScale, source.fontScale, DEFAULT_SETTINGS.fontScale, "fontScale"),
    defaultProvider: field(
      shape.defaultProvider,
      source.defaultProvider,
      DEFAULT_SETTINGS.defaultProvider,
      "defaultProvider",
    ),
    defaultPermissionMode: field(
      shape.defaultPermissionMode,
      source.defaultPermissionMode,
      DEFAULT_SETTINGS.defaultPermissionMode,
      "defaultPermissionMode",
    ),
    providers,
    disableAgentTelemetry: field(
      shape.disableAgentTelemetry,
      source.disableAgentTelemetry,
      DEFAULT_SETTINGS.disableAgentTelemetry,
      "disableAgentTelemetry",
    ),
    editorCommand: field(
      shape.editorCommand,
      source.editorCommand,
      DEFAULT_SETTINGS.editorCommand,
      "editorCommand",
    ),
  };
}

/** One JSON row, read through `mergeStoredSettings`: it can never keep the app from starting. */
export function createSettingsRepo(db: DatabaseSync, log: Logger): SettingsRepo {
  const read = db.prepare("SELECT json FROM settings WHERE id = 1");
  const write = db.prepare(
    "INSERT INTO settings (id, json) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json",
  );

  function load(): Settings {
    const json = read.get()?.json;
    if (typeof json !== "string") return DEFAULT_SETTINGS;
    let stored: unknown;
    try {
      stored = JSON.parse(json);
    } catch {
      log.warn("stored settings are not JSON, using defaults");
      return DEFAULT_SETTINGS;
    }
    if (!isRecord(stored)) log.warn("stored settings are not an object, using defaults");
    return mergeStoredSettings(stored, (field) =>
      // The field's name only: its value may be a path on the user's disk.
      log.warn("stored setting is invalid, using its default", { field }),
    );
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
