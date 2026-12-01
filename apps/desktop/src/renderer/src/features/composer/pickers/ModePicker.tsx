import type { Thread } from "@omegacode/contracts";
import { Check } from "lucide-react";
import { ShortcutHint } from "@/components/Kbd";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@/components/Menu";
import { focusComposer } from "@/lib/focus";
import { updateThread } from "@/state/actions";
import { ui, useUiStore } from "@/state/ui-store";
import { EFFORTS, effortLabel, MODES, modeLabel } from "../modes";
import { Chip } from "./Chip";

function returnFocus(event: Event): void {
  event.preventDefault();
  focusComposer();
}

/** How much the agent may do without asking. `Full auto` is tinted so it cannot be missed. */
export function ModePicker({ thread }: { thread: Thread }) {
  const open = useUiStore((state) => state.composerMenu === "mode");
  return (
    <Menu open={open} onOpenChange={(next) => ui.set({ composerMenu: next ? "mode" : null })}>
      <MenuTrigger asChild>
        <Chip
          tone={thread.permissionMode === "full_auto" ? "warning" : "default"}
          aria-label={`Permission mode: ${modeLabel(thread.permissionMode)}`}
        >
          {modeLabel(thread.permissionMode)}
        </Chip>
      </MenuTrigger>
      <MenuContent side="top" align="start" className="w-72" onCloseAutoFocus={returnFocus}>
        <div className="flex items-center justify-between pr-2">
          <MenuLabel>Permission mode</MenuLabel>
          <ShortcutHint id="composer.cycleMode" />
        </div>
        {MODES.map((mode) => (
          <MenuItem
            key={mode.id}
            twoLine
            onSelect={() => void updateThread({ threadId: thread.id, permissionMode: mode.id })}
            hint={
              mode.id === thread.permissionMode ? (
                <Check size={14} aria-label="Selected" className="mt-0.5 shrink-0 text-accent-fg" />
              ) : null
            }
          >
            <span className="flex flex-col">
              <span className={mode.id === "full_auto" ? "text-warning" : undefined}>
                {mode.label}
              </span>
              <span className="text-xs text-fg-muted">{mode.description}</span>
            </span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** Reasoning effort; rendered only for models that support it. */
export function EffortPicker({ thread }: { thread: Thread }) {
  const open = useUiStore((state) => state.composerMenu === "effort");
  return (
    <Menu open={open} onOpenChange={(next) => ui.set({ composerMenu: next ? "effort" : null })}>
      <MenuTrigger asChild>
        <Chip aria-label={`Effort: ${effortLabel(thread.effort)}`}>
          Effort: {effortLabel(thread.effort)}
        </Chip>
      </MenuTrigger>
      <MenuContent side="top" align="start" onCloseAutoFocus={returnFocus}>
        <MenuLabel>Effort</MenuLabel>
        {EFFORTS.map((effort) => (
          <MenuItem
            key={effort.id}
            onSelect={() => void updateThread({ threadId: thread.id, effort: effort.id })}
            hint={
              effort.id === thread.effort ? (
                <Check size={14} aria-label="Selected" className="shrink-0 text-accent-fg" />
              ) : null
            }
          >
            {effort.label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
