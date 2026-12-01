import { ChevronRight } from "lucide-react";
import { memo, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useComposerStore } from "@/state/composer-store";
import { useDisclosure } from "@/state/hooks";
import { describeStep, stepCopyText } from "@/state/selectors/steps";
import type { Step } from "@/state/selectors/work-group";
import { StepDetail } from "./StepDetail";
import { StepIcon } from "./StepIcon";

/** `Allowed once`, `Always allowed`, `Denied — "feedback"`: how the user answered, if they did. */
function useDecisionPrefix(step: Step): string | null {
  const decision = useComposerStore((state) => state.decisions[step.id]);
  if (step.kind !== "tool") return null;
  if (decision?.decision === "allow_once") return "Allowed once";
  if (decision?.decision === "allow_always") return "Always allowed";
  if (step.item.status !== "denied") return null;
  const feedback = decision?.feedback ?? (step.item.error !== "Denied" ? step.item.error : null);
  return feedback ? `Denied — “${feedback}”` : "Denied";
}

interface RowShellProps {
  open: boolean;
  onToggle: () => void;
  copyText: string;
  children: ReactNode;
}

/** The clickable 26px line shared by step rows, merged rows and group headers. */
export function RowButton({ open, onToggle, copyText, children }: RowShellProps) {
  return (
    <button
      type="button"
      aria-expanded={open}
      data-timeline-item=""
      data-copy={copyText}
      onClick={onToggle}
      className="focus-inset group flex h-row-compact w-full items-center gap-2 rounded-sm px-1.5 text-left text-sm hover:bg-hover"
    >
      {children}
      <ChevronRight
        size={12}
        aria-hidden="true"
        className={cn(
          "shrink-0 text-fg-subtle opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          open && "rotate-90 opacity-100",
        )}
      />
    </button>
  );
}

interface StepRowProps {
  step: Step;
  cwd: string | null;
  /** True in a turn that ended in error: its failing step opens by itself, with more output. */
  turnFailed: boolean;
}

/** One step: `icon verb target … result`, opening to its detail. */
export const StepRow = memo(function StepRow({ step, cwd, turnFailed }: StepRowProps) {
  const summary = describeStep(step, cwd);
  const failing = step.kind === "tool" && step.item.status === "failed";
  const [open, toggle] = useDisclosure(`step:${step.id}`, turnFailed && failing);
  const prefix = useDecisionPrefix(step);
  const children = step.kind === "tool" ? step.children : [];

  return (
    <div>
      <RowButton open={open} onToggle={toggle} copyText={stepCopyText(step)}>
        <StepIcon icon={summary.icon} running={summary.running} />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          {prefix ? <span className="shrink-0 text-fg-subtle">{prefix} ·</span> : null}
          {summary.verb ? (
            <span className={cn("shrink-0 text-fg-muted", summary.verb === "$" && "font-mono")}>
              {summary.verb}
            </span>
          ) : null}
          <span
            className={cn(
              "min-w-0 truncate",
              summary.targetMono ? "font-mono text-fg" : "text-fg-muted",
              step.kind === "tool" && step.item.status === "denied" && "line-through",
            )}
          >
            {summary.target}
          </span>
        </span>
        {summary.result ? (
          <span
            className={cn(
              "shrink-0 text-xs tabular",
              summary.resultTone === "danger" ? "text-danger" : "text-fg-subtle",
            )}
          >
            {summary.result}
          </span>
        ) : null}
      </RowButton>
      {open ? (
        <div className="py-1.5 pr-1.5 pl-7.5">
          <StepDetail step={step} cwd={cwd} tailLines={turnFailed && failing ? 20 : 12} />
          {children.length > 0 ? (
            // A sub-agent's own steps, indented 16px under it.
            <div className="mt-1 ml-0.5 border-l border-line-subtle pl-3.5">
              {children.map((child) => (
                <StepRow key={child.id} step={child} cwd={cwd} turnFailed={turnFailed} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
