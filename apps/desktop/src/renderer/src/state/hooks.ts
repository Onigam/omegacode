/** Narrow store selections shared by several features. */
import type { ModelInfo, Project, ProviderInfo, Thread } from "@omegacode/contracts";
import { useCallback } from "react";
import { useEngineStore } from "./engine-store";
import type { ThreadCache } from "./reducers";
import { useUiStore } from "./ui-store";

export function useActiveThreadId(): string | null {
  return useUiStore((state) => state.activeThreadId);
}

export function useThread(threadId: string | null): Thread | null {
  return useEngineStore((state) => (threadId === null ? null : (state.threads[threadId] ?? null)));
}

export function useThreadCache(threadId: string | null): ThreadCache | null {
  return useEngineStore((state) => (threadId === null ? null : (state.caches[threadId] ?? null)));
}

export function useProject(projectId: string | null): Project | null {
  return useEngineStore((state) =>
    projectId === null ? null : (state.projects[projectId] ?? null),
  );
}

export function useProvider(providerId: string | null): ProviderInfo | null {
  return useEngineStore(
    (state) => state.providers.find((provider) => provider.id === providerId) ?? null,
  );
}

/** A thread is busy while a turn runs, including while it waits on the user. */
export function isBusy(thread: Thread | null): boolean {
  return thread?.status === "running" || thread?.status === "awaiting_input";
}

/** The model a thread uses: its own choice, else the provider's default. */
export function effectiveModel(thread: Thread, provider: ProviderInfo | null): ModelInfo | null {
  if (!provider) return null;
  return (
    provider.models.find((model) => model.id === thread.model) ??
    provider.models.find((model) => model.isDefault) ??
    provider.models[0] ??
    null
  );
}

/** A manual open/closed choice for one disclosure, falling back to `auto` until toggled. */
export function useDisclosure(key: string, auto: boolean): [boolean, () => void] {
  const manual = useUiStore((state) => state.disclosures[key]);
  const open = manual ?? auto;
  const toggle = useCallback(() => {
    useUiStore.setState((state) => ({
      disclosures: { ...state.disclosures, [key]: !(state.disclosures[key] ?? auto) },
    }));
  }, [key, auto]);
  return [open, toggle];
}
