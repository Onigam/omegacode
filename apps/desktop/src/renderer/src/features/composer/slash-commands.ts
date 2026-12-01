/**
 * The slash commands offered in the alpha. The contract does not list a provider's own
 * commands, so this is a fixed set: things the app itself can do, plus `/compact`, which is
 * sent to the agent as written.
 */
import { newThread, sendText, updateThread } from "@/state/actions";
import { ui } from "@/state/ui-store";

export interface SlashCommand {
  name: string;
  description: string;
  run: (threadId: string) => void;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: "new", description: "Start a new thread in this project", run: () => void newThread() },
  { name: "model", description: "Change the model", run: () => ui.set({ composerMenu: "model" }) },
  {
    name: "mode",
    description: "Change the permission mode",
    run: () => ui.set({ composerMenu: "mode" }),
  },
  {
    name: "plan",
    description: "Switch to Plan mode: read and plan, change nothing",
    run: (threadId) => void updateThread({ threadId, permissionMode: "plan" }),
  },
  {
    name: "changes",
    description: "Show the working-tree changes",
    run: () => ui.showInspectorTab("changes"),
  },
  {
    name: "terminal",
    description: "Open the terminal",
    run: () => ui.showInspectorTab("terminal"),
  },
  {
    name: "compact",
    description: "Ask the agent to summarise the conversation and free up context",
    run: (threadId) => void sendText(threadId, "/compact"),
  },
];

export function matchSlashCommands(query: string): SlashCommand[] {
  const needle = query.toLowerCase();
  return SLASH_COMMANDS.filter((command) => command.name.startsWith(needle));
}
