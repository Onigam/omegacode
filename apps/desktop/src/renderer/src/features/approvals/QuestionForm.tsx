import type { QuestionRequest } from "@omegacode/contracts";
import { useState } from "react";
import { Button } from "@/components/Button";
import { cn } from "@/lib/cn";

interface QuestionFormProps {
  request: QuestionRequest;
  /** One entry per question: the chosen labels, or the typed answer. */
  onSubmit: (answers: string[][]) => void;
}

function answerOf(selected: readonly string[], other: string): string[] {
  const typed = other.trim();
  return typed === "" ? [...selected] : [...selected, typed];
}

/** The agent's questions with their options. A lone single-choice question answers on click. */
export function QuestionForm({ request, onSubmit }: QuestionFormProps) {
  const [selected, setSelected] = useState<string[][]>(() => request.questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => request.questions.map(() => ""));
  const [single] = request.questions;
  const answersOnClick = request.questions.length === 1 && single?.multiSelect === false;

  const answers = request.questions.map((_, index) =>
    answerOf(selected[index] ?? [], other[index] ?? ""),
  );
  const complete = answers.every((answer) => answer.length > 0);

  const choose = (questionIndex: number, label: string, multi: boolean) => {
    if (answersOnClick) {
      onSubmit([[label]]);
      return;
    }
    setSelected((current) =>
      current.map((labels, index) => {
        if (index !== questionIndex) return labels;
        if (!multi) return [label];
        return labels.includes(label)
          ? labels.filter((item) => item !== label)
          : [...labels, label];
      }),
    );
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) onSubmit(answers);
      }}
    >
      {request.questions.map((question, questionIndex) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a request's questions are fixed and ordered.
        <fieldset key={questionIndex} className="flex flex-col gap-1.5">
          <legend className="selectable mb-1.5 text-base text-fg">
            {question.header ? (
              <span className="mr-2 text-xs font-medium text-fg-muted">{question.header}</span>
            ) : null}
            {question.question}
            {question.multiSelect ? (
              <span className="ml-2 text-xs text-fg-muted">Choose any</span>
            ) : null}
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {question.options.map((option) => {
              const active = selected[questionIndex]?.includes(option.label) ?? false;
              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={active}
                  title={option.description ?? undefined}
                  onClick={() => choose(questionIndex, option.label, question.multiSelect)}
                  className={cn(
                    "flex min-h-control flex-col justify-center rounded-sm border px-2.5 py-1 text-left text-base",
                    active
                      ? "border-accent bg-accent-subtle text-fg"
                      : "border-line bg-surface-overlay text-fg hover:bg-surface-2",
                  )}
                >
                  <span className="font-medium">{option.label}</span>
                  {option.description ? (
                    <span className="text-xs text-fg-muted">{option.description}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <input
            value={other[questionIndex] ?? ""}
            onChange={(event) =>
              setOther((current) =>
                current.map((value, index) =>
                  index === questionIndex ? event.target.value : value,
                ),
              )
            }
            aria-label={`Other answer to: ${question.question}`}
            placeholder="Or type your own answer"
            className="h-control rounded-sm border border-line-control bg-surface-overlay px-2 text-base text-fg"
          />
        </fieldset>
      ))}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!complete} shortcut="approval.allowOnce">
          Answer
        </Button>
      </div>
    </form>
  );
}
