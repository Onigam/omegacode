import { OmegaMark } from "@/components/OmegaMark";
import { tildePath } from "@/lib/format";
import { useEngineStore } from "@/state/engine-store";

export function AboutSection() {
  const app = useEngineStore((state) => state.app);
  return (
    <div className="selectable flex flex-col items-start gap-4">
      <div className="flex items-center gap-3 text-fg">
        <OmegaMark size={40} />
        <div>
          <h2 className="text-xl font-semibold">{app?.name ?? "Omega Code"}</h2>
          <p className="text-sm text-fg-muted tabular">
            Version {app?.version ?? "—"}
            {app ? ` · ${app.platform} ${app.arch}` : ""}
          </p>
        </div>
      </div>
      <p className="max-w-md text-base text-fg-muted">
        A private, local-first desktop app for coding agents. It sends nothing anywhere; your agent
        CLI talks to its own provider, exactly as it does in a terminal.
      </p>
      {app ? (
        <p className="text-sm text-fg-muted">
          Threads and settings are kept in{" "}
          <span className="font-mono text-fg">{tildePath(app.dataDir)}</span>
        </p>
      ) : null}
      <div className="border-t border-line-subtle pt-3 text-sm text-fg-muted">
        <p className="font-medium text-fg">Licences</p>
        <p className="mt-1">Omega Code is released under the MIT License.</p>
        <p className="mt-1">
          Its architecture is inspired by T3 Code (MIT, © T3 Tools Inc.). Omega Code is an
          independent project, not affiliated with T3 Tools, Anthropic or OpenAI.
        </p>
        <p className="mt-1">
          Bundled open-source libraries keep their own licences; see the NOTICE file.
        </p>
      </div>
    </div>
  );
}
