import * as Popover from "@radix-ui/react-popover";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { POPOVER_SURFACE } from "@/components/Menu";
import { cn } from "@/lib/cn";
import { useEngineStore } from "@/state/engine-store";
import { ui, useUiStore } from "@/state/ui-store";
import { PrivacyStatement } from "./PrivacyStatement";

/**
 * Always visible in the sidebar footer: says the app is local-only, and turns to a warning
 * when the user has allowed the agent CLIs to send their own telemetry.
 */
export function PrivacyIndicator({ roomy }: { roomy: boolean }) {
  const telemetryOff = useEngineStore((state) => state.settings.disableAgentTelemetry);
  const open = useUiStore((state) => state.privacyOpen);
  const Icon = telemetryOff ? ShieldCheck : ShieldAlert;
  const suffix = telemetryOff ? (roomy ? " · agent API calls only" : "") : " · CLI telemetry on";

  return (
    <Popover.Root open={open} onOpenChange={(next) => ui.set({ privacyOpen: next })}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="no-drag flex h-control min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-sm text-fg-muted hover:bg-hover hover:text-fg aria-expanded:bg-selected aria-expanded:text-fg"
        >
          <Icon
            size={14}
            aria-hidden="true"
            className={cn("shrink-0", telemetryOff ? "text-fg-muted" : "text-warning")}
          />
          <span className="truncate">Local only{suffix}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className={cn(POPOVER_SURFACE, "w-popover p-4")}
          // Focus the popover, not the link inside it: opening it should not pre-select anything.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
        >
          <p className="text-md font-semibold text-fg">Local only</p>
          <p className="selectable mt-0.5 mb-3 text-sm text-fg-muted">
            Nothing leaves this Mac except your agent's own API calls.
          </p>
          <PrivacyStatement />
          <p className="mt-3 flex flex-wrap items-center gap-x-1.5 border-t border-line-subtle pt-3 text-sm text-fg-muted">
            <span className={telemetryOff ? undefined : "text-warning"}>
              CLI telemetry: {telemetryOff ? "asked to turn off" : "left on"}
            </span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              className="rounded-xs text-accent-fg hover:underline"
              onClick={() => ui.openSettings("privacy")}
            >
              Open Privacy settings
            </button>
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
