import { Markdown } from "@/features/markdown/Markdown";
import { TodoList } from "@/features/thread/steps/StepDetail";
import { useThreadCache } from "@/state/hooks";
import { latestTodos } from "@/state/selectors/timeline";

/** The agent's latest task list and, when it proposed one, its latest plan. */
export function PlanPanel({ threadId }: { threadId: string }) {
  const cache = useThreadCache(threadId);
  const todos = cache ? latestTodos(cache.items) : null;
  const plan = cache?.latestPlan ?? null;

  if (!todos && plan === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        <p className="text-base font-semibold text-fg">No plan yet.</p>
        <p className="mt-1 text-sm text-fg-muted">The agent's task list appears here.</p>
      </div>
    );
  }
  const done = todos?.filter((entry) => entry.status === "completed").length ?? 0;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
      {todos ? (
        <section aria-label="Tasks">
          <h2 className="mb-2.5 text-sm font-medium text-fg-muted tabular">
            {done} of {todos.length} done
          </h2>
          <TodoList entries={todos} />
        </section>
      ) : null}
      {plan !== null ? (
        <section
          aria-label="Plan"
          className={todos ? "mt-5 border-t border-line-subtle pt-4" : undefined}
        >
          <h2 className="mb-2.5 text-sm font-medium text-fg-muted">Plan</h2>
          <Markdown text={plan} />
        </section>
      ) : null}
    </div>
  );
}
