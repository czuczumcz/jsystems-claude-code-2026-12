import { AlertTriangleIcon, CheckIcon, Loader2Icon, XIcon } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Button } from "@/components/ui/button";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { MarkdownLite } from "./markdown-lite";
import { PipelineProgress } from "./pipeline-progress";
import type { CaseUIMessage } from "./types";

type Part = CaseUIMessage["parts"][number];

interface ToolLabels {
  running: string;
  done: string;
}

// Polish trace lines for the four read-only chat tools (ADR-004 §3.4).
const TOOL_LABELS: Record<string, ToolLabels> = {
  lookupOrder: { running: "Sprawdzanie zamówienia", done: "Sprawdzono zamówienie" },
  customerHistory: { running: "Sprawdzanie historii reklamacji klienta", done: "Sprawdzono historię reklamacji klienta" },
  searchProductCards: { running: "Przeszukiwanie kart produktów", done: "Przeszukano karty produktów" },
  proposeRevision: { running: "Sprawdzanie propozycji zmiany decyzji", done: "Zaproponowano zmianę decyzji" },
};

interface ToolLike {
  type: string;
  state: string;
  output?: unknown;
}

function toolLine(part: ToolLike): { text: string; status: "running" | "error" | "done" } {
  const name = part.type.slice("tool-".length);
  const labels = TOOL_LABELS[name] ?? { running: "Sprawdzanie danych sprawy", done: "Sprawdzono dane sprawy" };
  if (part.state === "output-error" || part.state === "output-denied") return { text: "Nie udało się wykonać sprawdzenia", status: "error" };
  if (part.state !== "output-available") return { text: labels.running, status: "running" };
  if (name === "proposeRevision") {
    const out = part.output as { accepted?: boolean; reasonPl?: string } | undefined;
    if (out && out.accepted === false) return { text: `Zmiana odrzucona: ${out.reasonPl ?? "sprzeczna z regułami"}`, status: "error" };
  }
  return { text: labels.done, status: "done" };
}

function ToolLine({ part }: { part: ToolLike }) {
  const { text, status } = toolLine(part);
  return (
    <Trace>
      <TraceLine status={status === "done" ? undefined : status}>
        <TraceIcon>
          {status === "running" ? <Loader2Icon className="animate-spin" /> : status === "error" ? <XIcon /> : <CheckIcon />}
        </TraceIcon>
        <TraceTitle>{text}</TraceTitle>
      </TraceLine>
    </Trace>
  );
}

interface MessagePartsProps {
  message: CaseUIMessage;
  /** Retry the analysis from a `data-error` part. */
  onRetry?: () => void;
  retryDisabled?: boolean;
}

/** Renders one message's parts (ADR-004 §3.4). `data-panel` feeds the side panel and is not rendered here. */
export function MessageParts({ message, onRetry, retryDisabled }: MessagePartsProps) {
  const user = message.role === "user";
  return (
    <>
      {message.parts.map((part: Part, i) => {
        const key = `${message.id}-${i}`;
        if (part.type === "text") {
          if (part.text === "") return null;
          return (
            <Bubble key={key} variant={user ? "default" : "outline"} align={user ? "end" : "start"} className={user ? "" : "max-w-full"}>
              <BubbleContent>{user ? <p className="whitespace-pre-wrap">{part.text}</p> : <MarkdownLite text={part.text} />}</BubbleContent>
            </Bubble>
          );
        }
        if (part.type === "data-progress") return <PipelineProgress key={key} steps={part.data.steps} />;
        if (part.type === "data-error") {
          return (
            <Alert key={key} variant="destructive">
              <AlertTriangleIcon />
              <AlertDescription>{part.data.messagePl}</AlertDescription>
              {onRetry ? (
                <div className="col-span-full mt-2">
                  <Button variant="brand-secondary" onClick={onRetry} disabled={retryDisabled}>
                    Ponów analizę
                  </Button>
                </div>
              ) : null}
            </Alert>
          );
        }
        if (part.type.startsWith("tool-")) return <ToolLine key={key} part={part as unknown as ToolLike} />;
        return null; // data-panel, reasoning, step-start, …
      })}
    </>
  );
}
