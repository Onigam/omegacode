import { isAbsolute } from "node:path";
import { type RpcHandlers, Settings } from "@omegacode/contracts";
import { buildUserProcessEnv } from "../agent-env.ts";
import { EngineError } from "../errors.ts";
import { errorMessage } from "../event-bus.ts";
import type { HandlerContext } from "./context.ts";
import { editorCommandLine } from "./editor.ts";

type AppHandlers = Pick<
  RpcHandlers,
  | "app.bootstrap"
  | "app.pickFolder"
  | "app.revealInFinder"
  | "app.openInEditor"
  | "settings.update"
  | "providers.refresh"
>;

function requireAbsolute(path: string): void {
  if (!isAbsolute(path)) throw new EngineError("invalid_params", "An absolute path is required.");
}

export function createAppHandlers(context: HandlerContext): AppHandlers {
  const { store, bus, providers, log } = context;

  return {
    "app.bootstrap": async () => ({
      app: context.appInfo,
      settings: store.settings.get(),
      projects: store.projects.list(),
      // Archived threads included: the UI decides what to show.
      threads: store.threads.list(),
      providers: providers.list(),
    }),

    "app.pickFolder": async () => context.host.pickFolder(),

    "app.revealInFinder": async ({ path }) => {
      requireAbsolute(path);
      await context.host.revealInFinder(path);
      return null;
    },

    "app.openInEditor": async ({ path, line }) => {
      requireAbsolute(path);
      const { command, args } = editorCommandLine(store.settings.get().editorCommand, path, line);
      try {
        await context.processRunner.launch(command, args, {
          env: buildUserProcessEnv(context.env),
        });
      } catch (error) {
        log.warn("editor could not be started", { error: errorMessage(error) });
        throw new EngineError(
          "conflict",
          `Could not run "${command}". Check the editor command in Settings.`,
        );
      }
      return null;
    },

    "settings.update": async (patch) => {
      const current = store.settings.get();
      const merged = Settings.safeParse({ ...current, ...patch });
      if (!merged.success) throw new EngineError("invalid_params", "These settings are not valid.");
      store.settings.set(merged.data);
      bus.emit({ type: "settings.changed", settings: merged.data });
      // A different binary path means a different answer from the probe. Not awaited: the
      // result arrives as `providers.changed`.
      if (JSON.stringify(current.providers) !== JSON.stringify(merged.data.providers)) {
        void providers.refresh();
      }
      return merged.data;
    },

    "providers.refresh": async () => providers.refresh(),
  };
}
