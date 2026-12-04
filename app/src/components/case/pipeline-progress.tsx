import { CheckIcon, CircleDashedIcon, Loader2Icon, MinusCircleIcon } from "lucide-react";
import { PIPELINE_STEPS, PROGRESS_LABELS, STEP_LABELS, type ProgressData, type ProgressState } from "@/shared";
import { cn } from "cn";

const STATE_ICON: Record<ProgressState, React.ReactNode> = {
  waiting: <CircleDashedIcon className="size-4 text-text-secondary" aria-hidden />,
  running: <Loader2Icon className="size-4 animate-spin text-primary" aria-hidden />,
  done: <CheckIcon className="size-4 text-dark" aria-hidden />,
  unavailable: <MinusCircleIcon className="size-4 text-primary" aria-hidden />,
};

/** The four analysis steps (PRD §9.2): waiting / running / done / unavailable. */
export function PipelineProgress({ steps, className }: { steps: ProgressData["steps"]; className?: string }) {
  return (
    <ol
      aria-label="Postęp analizy"
      data-testid="pipeline-progress"
      className={cn("grid w-full grid-cols-2 gap-2 rounded-xl border border-border bg-background-light p-3 sm:grid-cols-4", className)}
    >
      {PIPELINE_STEPS.map((step) => {
        const state = steps[step];
        return (
          <li key={step} data-state={state} className="flex min-w-0 items-center gap-2">
            {STATE_ICON[state]}
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate font-semibold text-heading">{STEP_LABELS[step]}</span>
              <span className={cn("text-xs", state === "running" ? "text-primary" : "text-text-secondary")}>{PROGRESS_LABELS[state]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
