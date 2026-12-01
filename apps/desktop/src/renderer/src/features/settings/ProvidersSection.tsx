import type { ProviderInfo } from "@omegacode/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/Button";
import { cn } from "@/lib/cn";
import { tildePath } from "@/lib/format";
import { refreshProviders, updateSettings } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { SectionTitle } from "./sections";

function authLabel(provider: ProviderInfo): { text: string; tone: string } {
  if (!provider.available) return { text: "Not found", tone: "text-danger" };
  if (provider.auth === "ready") return { text: "Signed in", tone: "text-success" };
  if (provider.auth === "signed_out") return { text: "Not signed in", tone: "text-warning" };
  return { text: "Sign-in state unknown", tone: "text-fg-muted" };
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-control items-center gap-3 text-base">
      <span className="w-28 shrink-0 text-fg-muted">{label}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
    </div>
  );
}

function ProviderCard({ provider }: { provider: ProviderInfo }) {
  const override = useEngineStore((state) => state.settings.providers[provider.id]);
  const allOverrides = useEngineStore((state) => state.settings.providers);
  const [editingPath, setEditingPath] = useState(false);
  const [path, setPath] = useState(override?.binaryPath ?? "");
  const auth = authLabel(provider);

  const save = (changes: { binaryPath?: string | null; defaultModel?: string | null }) =>
    updateSettings({
      providers: {
        ...allOverrides,
        [provider.id]: { ...(override ?? { binaryPath: null, defaultModel: null }), ...changes },
      },
    });

  const defaultModel =
    override?.defaultModel ?? provider.models.find((model) => model.isDefault)?.id ?? "";

  return (
    <section
      aria-label={provider.label}
      className="rounded-lg border border-line bg-surface-1 px-4 py-3"
    >
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-md font-semibold text-fg">{provider.label}</h3>
        <span className={cn("text-sm", auth.tone)}>{auth.text}</span>
      </div>
      {provider.problem ? (
        <p className="selectable mb-1 text-sm text-fg-muted">{provider.problem}</p>
      ) : null}
      <Line label="Binary">
        {editingPath ? (
          <form
            className="flex min-w-0 flex-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              setEditingPath(false);
              void save({ binaryPath: path.trim() === "" ? null : path.trim() }).then(
                refreshProviders,
              );
            }}
          >
            <input
              // biome-ignore lint/a11y/noAutofocus: the user just chose to enter a path.
              autoFocus
              value={path}
              onChange={(event) => setPath(event.target.value)}
              aria-label={`Path to the ${provider.label} binary`}
              placeholder="/path/to/binary — leave empty to detect"
              className="h-control min-w-0 flex-1 rounded-sm border border-line-control bg-surface-2 px-2 font-mono text-sm text-fg"
            />
            <Button type="submit" size="md">
              Save
            </Button>
          </form>
        ) : (
          <>
            <span
              className="selectable min-w-0 flex-1 truncate font-mono text-sm text-fg"
              title={provider.binaryPath ?? ""}
            >
              {provider.binaryPath ? tildePath(provider.binaryPath) : "Not found"}
            </span>
            <Button size="sm" onClick={() => setEditingPath(true)}>
              Choose…
            </Button>
          </>
        )}
      </Line>
      <Line label="Version">
        <span className="selectable font-mono text-sm text-fg">{provider.version ?? "—"}</span>
      </Line>
      {provider.models.length > 0 ? (
        <Line label="Default model">
          <select
            value={defaultModel}
            onChange={(event) => void save({ defaultModel: event.target.value })}
            aria-label={`Default model for ${provider.label}`}
            className="h-control rounded-sm border border-line-control bg-surface-2 px-1.5 text-base text-fg"
          >
            {provider.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
        </Line>
      ) : null}
    </section>
  );
}

/** One card per agent CLI: where it is, which version, whether it is signed in. */
export function ProvidersSection() {
  const providers = useEngineStore((state) => state.providers);
  const [detecting, setDetecting] = useState(false);
  return (
    <>
      <SectionTitle>Providers</SectionTitle>
      <div className="flex flex-col gap-3">
        {providers.map((provider) => (
          <ProviderCard key={provider.id} provider={provider} />
        ))}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button
          disabled={detecting}
          onClick={() => {
            setDetecting(true);
            void refreshProviders().finally(() => setDetecting(false));
          }}
        >
          Detect again
        </Button>
        {detecting ? <span className="text-sm text-fg-muted">Looking for agent CLIs…</span> : null}
      </div>
    </>
  );
}
