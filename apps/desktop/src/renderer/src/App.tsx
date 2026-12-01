import { useEffect } from "react";
import { Button } from "@/components/Button";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { OmegaMark } from "@/components/OmegaMark";
import { SkeletonRows } from "@/components/Skeleton";
import { TooltipProvider } from "@/components/Tooltip";
import { LiveRegion } from "@/features/shell/Announcer";
import { AppShell } from "@/features/shell/AppShell";
import { applyAppearance } from "@/lib/appearance";
import { startApp } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { useUiStore } from "@/state/ui-store";

/** Keeps <html> in step with the theme and reading-size settings. */
function useAppearance(): void {
  const theme = useEngineStore((state) => state.settings.theme);
  const fontScale = useEngineStore((state) => state.settings.fontScale);
  const ready = useUiStore((state) => state.boot.status === "ready");
  useEffect(() => {
    // Until settings have loaded, what the previous launch saved stays in effect.
    if (ready) applyAppearance({ theme, fontScale });
  }, [ready, theme, fontScale]);
}

function FullWindow({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail: string;
  onRetry: () => void;
}) {
  return (
    <div className="drag flex h-full flex-col items-center justify-center gap-3 bg-surface-0 px-8 text-center text-fg">
      <OmegaMark size={32} />
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="selectable no-drag max-w-lg font-mono text-code text-fg-muted">{detail}</p>
      <Button variant="primary" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

function Booting() {
  return (
    <div className="drag flex h-full items-center justify-center bg-surface-0">
      <SkeletonRows rows={4} className="w-80" />
    </div>
  );
}

export function App() {
  const boot = useUiStore((state) => state.boot);
  useAppearance();
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <FullWindow title="Something went wrong." detail={error.message} onRetry={reset} />
      )}
    >
      <TooltipProvider delayDuration={500} skipDelayDuration={300}>
        {boot.status === "failed" ? (
          <FullWindow
            title="Omega Code could not start."
            detail={boot.message}
            onRetry={() => void startApp()}
          />
        ) : boot.status === "loading" ? (
          <Booting />
        ) : (
          <AppShell />
        )}
        <LiveRegion />
      </TooltipProvider>
    </ErrorBoundary>
  );
}
