import type { ReactNode } from "react";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p>
      <strong className="font-semibold text-fg">{label}</strong> {children}
    </p>
  );
}

/**
 * What leaves this Mac and what does not (docs/design.md §3). One wording, used by the
 * privacy popover and by Settings › Privacy, so the two can never tell different stories.
 */
export function PrivacyStatement() {
  return (
    <div className="selectable flex flex-col gap-2 text-sm text-fg-muted">
      <Row label="Omega Code sends:">
        nothing. No telemetry, crash reports, account, update checks, or remote assets.
      </Row>
      <Row label="Your agent CLIs send:">
        your prompts, and the files and command output the agent reads, to their provider (Claude
        Code → Anthropic, Codex → OpenAI). Web requests the agent makes are marked{" "}
        <span className="text-info" role="img" aria-label="an arrow pointing up and right">
          ↗
        </span>
        .
      </Row>
      <Row label="Stays on this Mac:">threads, settings, diffs, terminal output.</Row>
    </div>
  );
}
