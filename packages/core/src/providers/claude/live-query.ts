/**
 * A running CLI as the session sees it, and changing its settings without restarting it.
 */
import type { PermissionMode } from "@omegacode/contracts";
import type { Timers } from "../../deps.ts";
import type { Logger } from "../../logger.ts";
import type { SessionConfig } from "../port.ts";
import type { InputQueue } from "./input-queue.ts";
import { requestedModel, toSdkEffort, toSdkPermissionMode } from "./options.ts";
import type { ProcessTracker } from "./process.ts";
import type { ClaudeQuery, SDKUserMessage } from "./sdk.ts";
import { withTimeout } from "./session-support.ts";

export interface LiveQuery {
  handle: ClaudeQuery;
  input: InputQueue<SDKUserMessage>;
  process: ProcessTracker;
  /** The settings the running CLI was last told to use. */
  applied: SessionConfig;
  /** Started with permission to skip approvals, so it can switch to `full_auto` live. */
  canBypass: boolean;
  /** Started with `resume`. */
  resumed: boolean;
  /** We closed it on purpose; whatever it still says, and its end, are not events. */
  retired: boolean;
}

/** How long a live settings change may take before a restart is used instead. */
const LIVE_CHANGE_TIMEOUT_MS = 5_000;

/** Claude Code only enters `bypassPermissions` if it was started with leave to. */
export function canSwitchModeLive(live: LiveQuery, mode: PermissionMode): boolean {
  return mode !== "full_auto" || live.canBypass;
}

/**
 * Brings the running CLI in line with `want` through the SDK's live controls
 * (`setPermissionMode`, `setModel`, `applyFlagSettings` for effort) and records what took.
 * Returns true when something could not be changed live, so the CLI has to be replaced.
 */
export async function applyLiveConfig(
  live: LiveQuery,
  want: SessionConfig,
  { log, timers }: { log: Logger; timers: Timers },
): Promise<boolean> {
  const applied = live.applied;
  let refused = false;
  const change = async (what: string, request: () => Promise<unknown>, commit: () => void) => {
    try {
      await withTimeout(request(), LIVE_CHANGE_TIMEOUT_MS, timers);
      commit();
    } catch {
      refused = true;
      log.info("claude: setting cannot change live; the cli will be restarted", { what });
    }
  };

  if (want.permissionMode !== applied.permissionMode) {
    if (!canSwitchModeLive(live, want.permissionMode)) refused = true;
    else {
      const mode = toSdkPermissionMode(want.permissionMode);
      await change(
        "permissionMode",
        () => live.handle.setPermissionMode(mode),
        () => {
          applied.permissionMode = want.permissionMode;
        },
      );
    }
  }
  const model = requestedModel(want.model);
  if (model !== requestedModel(applied.model)) {
    await change(
      "model",
      // No argument asks for Claude Code's default model.
      () => (model === null ? live.handle.setModel() : live.handle.setModel(model)),
      () => {
        applied.model = want.model;
      },
    );
  }
  if (want.effort !== applied.effort) {
    // null resets the session to the model's default effort.
    const effortLevel = want.effort === null ? null : toSdkEffort(want.effort);
    await change(
      "effort",
      () => live.handle.applyFlagSettings({ effortLevel }),
      () => {
        applied.effort = want.effort;
      },
    );
  }
  return refused;
}
