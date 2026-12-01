import {
  ArrowUpRight,
  Bot,
  FilePen,
  FileText,
  Lightbulb,
  ListTodo,
  Search,
  SquareTerminal,
  Text,
  Wrench,
} from "lucide-react";
import { Spinner } from "@/components/StatusGlyph";
import type { StepIcon as StepIconName } from "@/state/selectors/steps";

const ICONS = {
  command: SquareTerminal,
  edit: FilePen,
  read: FileText,
  search: Search,
  web: ArrowUpRight,
  plan: ListTodo,
  agent: Bot,
  reasoning: Lightbulb,
  note: Text,
  tool: Wrench,
} satisfies Record<StepIconName, unknown>;

/** The 14px icon of a step row; a spinner while the step is running. */
export function StepIcon({ icon, running }: { icon: StepIconName; running: boolean }) {
  if (running) {
    return (
      <span className="flex size-icon-sm shrink-0 items-center justify-center">
        <Spinner size={11} className="text-status-running" />
      </span>
    );
  }
  const Icon = ICONS[icon];
  // ↗ marks agent network activity, in the info colour (docs/design.md §1.6).
  return (
    <Icon
      size={14}
      aria-hidden="true"
      className={icon === "web" ? "shrink-0 text-info" : "shrink-0 text-fg-subtle"}
    />
  );
}
