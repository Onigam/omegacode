import type { PermissionMode, ReasoningEffort } from "@omegacode/contracts";

/** Order matters: ⇧Tab cycles through it. Copy from docs/design.md §7. */
export const MODES: readonly { id: PermissionMode; label: string; description: string }[] = [
  { id: "ask", label: "Ask", description: "Asks before edits and commands." },
  { id: "accept_edits", label: "Accept edits", description: "Edits freely, asks before commands." },
  { id: "plan", label: "Plan", description: "Reads and plans, changes nothing." },
  { id: "full_auto", label: "Full auto", description: "Never asks. Use where you can undo." },
];

export function modeLabel(mode: PermissionMode): string {
  return MODES.find((candidate) => candidate.id === mode)?.label ?? mode;
}

export function nextMode(mode: PermissionMode): PermissionMode {
  const index = MODES.findIndex((candidate) => candidate.id === mode);
  return MODES[(index + 1) % MODES.length]?.id ?? "ask";
}

/** The design offers three levels; `max` is shown only if a thread already has it. */
export const EFFORTS: readonly { id: ReasoningEffort; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

export function effortLabel(effort: ReasoningEffort | null): string {
  if (effort === null) return "Default";
  return effort.charAt(0).toUpperCase() + effort.slice(1);
}
