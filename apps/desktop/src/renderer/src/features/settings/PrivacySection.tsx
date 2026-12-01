import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Switch } from "@/components/Switch";
import { PrivacyStatement } from "@/features/privacy/PrivacyStatement";
import { cn } from "@/lib/cn";
import { updateSettings } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { SectionTitle } from "./sections";

/**
 * The opt-out variables the engine sets for Claude Code when the toggle is on. Kept in step
 * with `AGENT_TELEMETRY_OPT_OUT` in packages/core by hand: the contract does not carry it.
 */
const OPT_OUT_VARIABLES = [
  "DISABLE_TELEMETRY=1",
  "DISABLE_ERROR_REPORTING=1",
  "DISABLE_BUG_COMMAND=1",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1",
];

export function PrivacySection() {
  const enabled = useEngineStore((state) => state.settings.disableAgentTelemetry);
  const [showVariables, setShowVariables] = useState(false);
  const labelId = useId();
  const helpId = useId();
  return (
    <>
      <SectionTitle>Privacy</SectionTitle>
      <p className="selectable mb-3 text-base text-fg">
        <strong className="font-semibold">Local only</strong> — Nothing leaves this Mac except your
        agent's own API calls.
      </p>
      <PrivacyStatement />
      <div className="mt-5 flex items-start justify-between gap-6 border-t border-line-subtle pt-4">
        <div className="min-w-0">
          <p id={labelId} className="text-base text-fg">
            Ask agent CLIs to disable their own telemetry
          </p>
          <p id={helpId} className="selectable mt-0.5 text-sm text-fg-muted">
            Sets each CLI's documented opt-out variables when Omega Code starts it. The CLIs still
            call their model APIs.
          </p>
        </div>
        <Switch
          checked={enabled}
          onChange={(next) => void updateSettings({ disableAgentTelemetry: next })}
          labelledBy={labelId}
          describedBy={helpId}
        />
      </div>
      <button
        type="button"
        aria-expanded={showVariables}
        onClick={() => setShowVariables((value) => !value)}
        className="mt-3 flex items-center gap-1 rounded-xs text-sm text-fg-muted hover:text-fg"
      >
        <ChevronRight size={12} aria-hidden="true" className={cn(showVariables && "rotate-90")} />
        Variables set for Claude Code
      </button>
      {showVariables ? (
        <pre className="selectable mt-2 rounded-md border border-line-subtle bg-surface-1 px-3 py-2 font-mono text-code text-fg">
          {OPT_OUT_VARIABLES.join("\n")}
        </pre>
      ) : null}
    </>
  );
}
