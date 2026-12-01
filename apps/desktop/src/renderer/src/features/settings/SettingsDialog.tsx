import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { IconButton } from "@/components/Button";
import { cn } from "@/lib/cn";
import { type SettingsSection, ui, useUiStore } from "@/state/ui-store";
import { AboutSection } from "./AboutSection";
import { GeneralSection } from "./GeneralSection";
import { PrivacySection } from "./PrivacySection";
import { ProvidersSection } from "./ProvidersSection";
import { ShortcutsSection } from "./ShortcutsSection";

export const SETTINGS_SECTIONS: readonly { id: SettingsSection; label: string }[] = [
  { id: "general", label: "General" },
  { id: "providers", label: "Providers" },
  { id: "privacy", label: "Privacy" },
  { id: "shortcuts", label: "Keyboard shortcuts" },
  { id: "about", label: "About" },
];

function SectionBody({ section }: { section: SettingsSection }) {
  switch (section) {
    case "general":
      return <GeneralSection />;
    case "providers":
      return <ProvidersSection />;
    case "privacy":
      return <PrivacySection />;
    case "shortcuts":
      return <ShortcutsSection />;
    case "about":
      return <AboutSection />;
  }
}

/** ⌘,: settings in one dialog, 180px section list on the left. Changes apply immediately. */
export function SettingsDialog() {
  const open = useUiStore((state) => state.dialog === "settings");
  const section = useUiStore((state) => state.settingsSection);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => ui.set({ dialog: next ? "settings" : null })}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-dialog) animate-fade-in bg-scrim" />
        <Dialog.Content
          aria-describedby={undefined}
          // Focus the dialog itself, not its first button: nothing is pre-selected on open.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
          }}
          className="fixed top-1/2 left-1/2 z-(--z-dialog) flex animate-dialog-in h-(--settings-height) max-h-[calc(100vh-48px)] w-(--settings-width) max-w-[calc(100vw-48px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl bg-surface-overlay shadow-dialog outline-none"
        >
          <nav
            aria-label="Settings sections"
            className="flex w-45 shrink-0 flex-col gap-0.5 border-r border-line bg-surface-1 p-2"
          >
            <Dialog.Title className="px-2 pt-2 pb-3 text-sm font-semibold text-fg-muted">
              Settings
            </Dialog.Title>
            {SETTINGS_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={item.id === section ? "page" : undefined}
                onClick={() => ui.set({ settingsSection: item.id })}
                className={cn(
                  "focus-inset flex h-row items-center rounded-sm px-2 text-left text-base",
                  item.id === section
                    ? "bg-selected font-medium text-fg"
                    : "text-fg-muted hover:bg-hover hover:text-fg",
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="relative min-w-0 flex-1 overflow-y-auto px-6 py-5">
            <Dialog.Close asChild>
              <IconButton label="Close settings" className="absolute top-3 right-3">
                <X size={16} aria-hidden="true" />
              </IconButton>
            </Dialog.Close>
            <SectionBody section={section} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
