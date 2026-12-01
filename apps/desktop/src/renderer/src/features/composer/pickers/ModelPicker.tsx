import type { ProviderInfo, Thread } from "@omegacode/contracts";
import * as Popover from "@radix-ui/react-popover";
import { Command } from "cmdk";
import { Check } from "lucide-react";
import { POPOVER_SURFACE } from "@/components/Menu";
import { cn } from "@/lib/cn";
import { focusComposer } from "@/lib/focus";
import { updateThread } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { effectiveModel } from "@/state/hooks";
import { ui, useUiStore } from "@/state/ui-store";
import { Chip } from "./Chip";

/** `Claude Code · Sonnet`, the label shared by the composer and the thread header. */
export function modelChipLabel(thread: Thread, provider: ProviderInfo | null): string {
  const model = effectiveModel(thread, provider);
  const name = provider?.label ?? thread.provider;
  return model ? `${name} · ${model.label}` : name;
}

function providerNote(provider: ProviderInfo, isCurrent: boolean): string | null {
  if (!provider.available) return provider.problem ?? "Not installed";
  if (provider.auth === "signed_out") return "Not signed in";
  // A thread keeps the provider it was created with.
  return isCurrent ? null : `Start a new thread to use ${provider.label}`;
}

/** Models grouped by provider, with type-to-filter (docs/design.md §7). */
export function ModelPicker({ thread }: { thread: Thread }) {
  const providers = useEngineStore((state) => state.providers);
  const open = useUiStore((state) => state.composerMenu === "model");
  const current = providers.find((provider) => provider.id === thread.provider) ?? null;
  const selected = effectiveModel(thread, current);

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => ui.set({ composerMenu: next ? "model" : null })}
    >
      <Popover.Trigger asChild>
        <Chip aria-label={`Model: ${modelChipLabel(thread, current)}`}>
          {modelChipLabel(thread, current)}
        </Chip>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={cn(POPOVER_SURFACE, "w-72")}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusComposer();
          }}
        >
          <Command label="Models">
            <Command.Input
              placeholder="Filter models"
              className="h-9 w-full border-b border-line-subtle bg-transparent px-3 text-base text-fg outline-none focus-visible:outline-none"
            />
            <Command.List className="max-h-72 overflow-y-auto p-1">
              <Command.Empty className="px-2 py-1.5 text-sm text-fg-subtle">
                No matches.
              </Command.Empty>
              {providers.map((provider) => {
                const isCurrent = provider.id === thread.provider;
                const note = providerNote(provider, isCurrent);
                const selectable = isCurrent && provider.available;
                return (
                  <Command.Group
                    key={provider.id}
                    heading={provider.label}
                    className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-subtle"
                  >
                    {note ? <p className="px-2 pb-1.5 text-sm text-fg-muted">{note}</p> : null}
                    {provider.models.map((model) => (
                      <Command.Item
                        key={model.id}
                        value={`${provider.label} ${model.label}`}
                        disabled={!selectable}
                        onSelect={() => {
                          ui.set({ composerMenu: null });
                          void updateThread({ threadId: thread.id, model: model.id });
                        }}
                        className="flex min-h-row items-center gap-2 rounded-sm px-2 py-1 text-base data-[disabled=true]:text-fg-disabled data-[selected=true]:bg-hover"
                      >
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span>{model.label}</span>
                          {model.description ? (
                            <span className="truncate text-xs text-fg-muted">
                              {model.description}
                            </span>
                          ) : null}
                        </span>
                        {isCurrent && selected?.id === model.id ? (
                          <Check
                            size={14}
                            aria-label="Selected"
                            className="shrink-0 text-accent-fg"
                          />
                        ) : null}
                      </Command.Item>
                    ))}
                  </Command.Group>
                );
              })}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
