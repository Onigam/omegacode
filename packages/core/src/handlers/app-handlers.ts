import { isAbsolute } from "node:path";
import { ProviderId, type RpcHandlers, Settings } from "@omegacode/contracts";
import { buildUserProcessEnv } from "../agent-env.ts";
import { EngineError } from "../errors.ts";
import { errorMessage } from "../event-bus.ts";
import type { HandlerContext } from "./context.ts";
import { editorCommandLine } from "./editor.ts";
import { resolveInside } from "./known-paths.ts";

type AppHandlers = Pick<
  RpcHandlers,
  | "app.bootstrap"
  | "app.pickFolder"
  | "app.revealInFinder"
  | "app.openInEditor"
  | "settings.update"
  | "providers.refresh"
>;

export function createAppHandlers(context: HandlerContext): AppHandlers {
  const { store, bus, providers, log } = context;

  /**
   * The real path of something the UI wants opened or revealed. Only paths inside a project
   * or a thread's folder are accepted: the UI passes on file links the agent wrote.
   */
  async function requireKnownPath(path: string): Promise<string> {
    if (!isAbsolute(path)) throw new EngineError("invalid_params", "An absolute path is required.");
    const roots = [
      ...store.projects.list().map((project) => project.path),
      ...store.threads.list().map((thread) => thread.cwd),
    ];
    const resolved = await resolveInside(path, roots);
    if (resolved === null) {
      throw new EngineError(
        "invalid_params",
        "That path does not exist inside one of your projects.",
      );
    }
    return resolved;
  }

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
      await context.host.revealInFinder(await requireKnownPath(path));
      return null;
    },

    "app.openInEditor": async ({ path, line }) => {
      const file = await requireKnownPath(path);
      const { command, args } = editorCommandLine(store.settings.get().editorCommand, file, line);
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
      // A session keeps the environment and the binary it was opened with. When either
      // changes, open sessions are replaced, or the setting would not apply until restart.
      const telemetryChanged = current.disableAgentTelemetry !== merged.data.disableAgentTelemetry;
      for (const id of ProviderId.options) {
        const binaryChanged =
          current.providers[id].binaryPath !== merged.data.providers[id].binaryPath;
        if (telemetryChanged || binaryChanged) context.runtimes.refreshSessions(id);
      }
      return merged.data;
    },

    "providers.refresh": async () => providers.refresh(),
  };
}
