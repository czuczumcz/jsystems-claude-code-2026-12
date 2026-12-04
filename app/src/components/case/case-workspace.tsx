"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import {
  dataPartSchemas,
  type AnalysisStatus,
  type CaseView,
  type FinalDecision,
  type PanelData,
  type ProgressData,
  type ProgressState,
} from "@/shared";
import { DecisionBar, FinalDecisionNotice } from "./decision-bar";
import { MessageParts } from "./message-parts";
import { PipelineProgress } from "./pipeline-progress";
import { SidePanel } from "./side-panel";
import type { CaseUIMessage } from "./types";

const FINISHED: readonly AnalysisStatus[] = ["done", "done_with_failures"];
const RETRYABLE: readonly AnalysisStatus[] = ["failed", "done_with_failures"];
/** Reload during `running`: stop polling after this long (the route's maxDuration is 180 s). */
const POLL_LIMIT_MS = 4 * 60_000;

const GENERIC_ERROR = "Nie udało się wykonać operacji. Spróbuj ponownie.";

/** `useChat` errors carry the response body text; the API's Polish `error.message` is shown when present. */
function errorText(error: Error): string {
  try {
    const parsed = JSON.parse(error.message) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message;
  } catch {
    // not JSON: a network or stream error
  }
  return GENERIC_ERROR;
}

/** Progress shown on reload during `running`: derived from the persisted per-step rows (backend has no resume stream). */
function progressFromSteps(steps: CaseView["steps"], status: AnalysisStatus): ProgressData["steps"] {
  const state = (step: keyof ProgressData["steps"]): ProgressState => {
    const rows = steps.filter((s) => s.step === step);
    const last = rows.at(-1);
    if (!last) return "waiting";
    return last.status === "ok" ? "done" : "unavailable";
  };
  const result = { image: state("image"), rules: state("rules"), jev: state("jev"), agent: state("agent") };
  if (status === "running" || status === "pending") {
    const next = (["image", "rules", "jev", "agent"] as const).find((s) => result[s] === "waiting");
    if (next && status === "running") result[next] = "running";
  }
  return result;
}

/** Fallback panel from the case view, used until a `data-panel` part is present in the messages. */
function panelFromView(view: CaseView): PanelData {
  const availability = (step: "image" | "jev" | "agent"): PanelData["steps"]["image"] => {
    const last = view.steps.filter((s) => s.step === step).at(-1);
    if (!last) return "pending";
    return last.status === "ok" ? "ok" : last.status === "failed" ? "unavailable" : "skipped";
  };
  return {
    ruleResults: view.ruleResults,
    jev: view.jev,
    imageAnalysis: view.imageAnalysis,
    steps: { image: availability("image"), jev: availability("jev"), agent: availability("agent") },
    routing: view.currentProposal?.routing ?? null,
    routingReasons: view.currentProposal?.routingReasons ?? [],
    proposal: view.currentProposal,
    warnings: view.warnings,
  };
}

function lastPanel(messages: CaseUIMessage[]): PanelData | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i]!.parts;
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j]!;
      if (part.type === "data-panel") return part.data;
    }
  }
  return null;
}

const hasErrorPart = (messages: CaseUIMessage[]) => messages.some((m) => m.parts.some((p) => p.type === "data-error"));

interface CaseWorkspaceProps {
  initialView: CaseView;
  /** Poll interval after a reload during `running` (ADR-004 §3.3). */
  pollIntervalMs?: number;
}

/** The case screen (PRD §9.2): chat (about two thirds) and side panel (one third). */
export function CaseWorkspace({ initialView, pollIntervalMs = 2000 }: CaseWorkspaceProps) {
  const router = useRouter();
  const caseId = initialView.id;
  const [view, setView] = useState<CaseView>(initialView);
  const [status, setStatus] = useState<AnalysisStatus>(initialView.analysisStatus);
  // Another request (e.g. a reload mid-analysis) owns the run: we can only poll.
  const [remoteRunning, setRemoteRunning] = useState(initialView.analysisStatus === "running");
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [draft, setDraft] = useState("");
  const startedRef = useRef(false);
  const lastTriggerRef = useRef<"analyze" | "retry" | "message">("message");

  const syncRef = useRef<(replaceMessages: boolean) => Promise<CaseView | null>>(async () => null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<CaseUIMessage>({
        api: `/api/cases/${caseId}/chat`,
        // ADR-004 §3.3: analyze/retry carry only the trigger; a user turn sends only its new message (D-001-5).
        prepareSendMessagesRequest: ({ messages, body }) => {
          const trigger = body?.trigger;
          if (trigger === "analyze" || trigger === "retry") return { body: { trigger } };
          return { body: { trigger: "message", messages: messages.slice(-1) } };
        },
      }),
    [caseId],
  );

  const { messages, setMessages, sendMessage, status: chatStatus, error, clearError } = useChat<CaseUIMessage>({
    id: caseId,
    messages: initialView.messages as unknown as CaseUIMessage[],
    transport,
    dataPartSchemas,
    onFinish: () => {
      if (lastTriggerRef.current !== "message") {
        void syncRef.current(true).then(() => router.refresh());
      }
    },
    onError: () => {
      if (lastTriggerRef.current !== "message") {
        void syncRef.current(true).then((fresh) => {
          if (fresh?.analysisStatus === "running") setRemoteRunning(true);
        });
      }
    },
  });

  const syncFromServer = useCallback(
    async (replaceMessages: boolean): Promise<CaseView | null> => {
      try {
        const res = await fetch(`/api/cases/${caseId}`, { cache: "no-store" });
        if (!res.ok) return null;
        const fresh = (await res.json()) as CaseView;
        setView(fresh);
        setStatus(fresh.analysisStatus);
        if (replaceMessages) setMessages(fresh.messages as unknown as CaseUIMessage[]);
        return fresh;
      } catch {
        return null;
      }
    },
    [caseId, setMessages],
  );

  useEffect(() => {
    syncRef.current = syncFromServer;
  }, [syncFromServer]);

  const streaming = chatStatus === "submitted" || chatStatus === "streaming";
  const locked = view.finalDecision !== null;

  const run = useCallback(
    (trigger: "analyze" | "retry") => {
      lastTriggerRef.current = trigger;
      clearError();
      setStatus("running");
      // The SDK appends a stream into the last assistant message; a retry starts from an empty chat and the
      // stored messages are restored from the server afterwards (ADR-001 §3.6 retry caveat).
      if (trigger === "retry") setMessages([]);
      void sendMessage(undefined, { body: { trigger } });
    },
    [clearError, sendMessage, setMessages],
  );

  // Status `pending`: start the analysis once. `useChat` calls `chat.stop()` when the component unmounts, which
  // StrictMode simulates right after the first effect run; a request started synchronously would be aborted
  // mid-claim. So the start is deferred one tick and cancelled by the cleanup, and the ref marks only a real
  // start. The server's 409 stays the real double-run guard.
  useEffect(() => {
    if (initialView.analysisStatus !== "pending" || startedRef.current) return;
    const timer = setTimeout(() => {
      startedRef.current = true;
      run("analyze");
    }, 0);
    return () => clearTimeout(timer);
  }, [initialView.analysisStatus, run]);

  // Reload during `running`: poll the case view until the analysis ends, then show the stored result.
  useEffect(() => {
    if (!remoteRunning) return;
    const startedAt = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - startedAt > POLL_LIMIT_MS) {
        clearInterval(timer);
        setPollTimedOut(true);
        return;
      }
      try {
        const res = await fetch(`/api/cases/${caseId}`, { cache: "no-store" });
        if (!res.ok) return;
        const fresh = (await res.json()) as CaseView;
        setView(fresh);
        if (fresh.analysisStatus !== "running") {
          clearInterval(timer);
          setStatus(fresh.analysisStatus);
          setMessages(fresh.messages as unknown as CaseUIMessage[]);
          setRemoteRunning(false);
          router.refresh();
        }
      } catch {
        // transient: try again on the next tick
      }
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [remoteRunning, caseId, pollIntervalMs, router, setMessages]);

  const panel = useMemo(() => lastPanel(messages) ?? panelFromView(view), [messages, view]);

  const onDecided = useCallback(
    (final: FinalDecision) => {
      setView((v) => ({ ...v, finalDecision: final }));
      router.refresh();
    },
    [router],
  );

  const analysisMessageShown = messages.some((m) => m.parts.some((p) => p.type === "data-progress"));
  const chatEnabled = FINISHED.includes(status) && !locked && !streaming && !remoteRunning;
  const showRetry = RETRYABLE.includes(status) && !locked && !streaming && !hasErrorPart(messages);
  const showDecisionBar = !locked && !streaming && !remoteRunning && (FINISHED.includes(status) || status === "failed");

  const submit = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      const text = draft.trim();
      if (!text || !chatEnabled) return;
      lastTriggerRef.current = "message";
      clearError();
      setDraft("");
      void sendMessage({ text });
    },
    [draft, chatEnabled, clearError, sendMessage],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
  };

  const hint = locked
    ? "Sprawa jest zamknięta — czat jest wyłączony."
    : !FINISHED.includes(status)
      ? "Czat będzie dostępny po zakończeniu analizy."
      : null;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <section aria-label="Czat" className="flex h-[calc(100dvh-220px)] min-h-[680px] flex-col gap-3 lg:col-span-2">
        <div className="min-h-0 flex-1 rounded-xl border border-border bg-background">
          <MessageScrollerProvider defaultScrollPosition="end">
            <MessageScroller>
              <MessageScrollerViewport aria-label="Rozmowa" className="p-4">
                <MessageScrollerContent>
                  {!analysisMessageShown && (remoteRunning || status === "pending" || status === "running") ? (
                    <MessageScrollerItem>
                      <PipelineProgress steps={progressFromSteps(view.steps, status === "pending" ? "pending" : "running")} />
                    </MessageScrollerItem>
                  ) : null}
                  {messages.map((m) => (
                    <MessageScrollerItem key={m.id} messageId={m.id}>
                      <Message align={m.role === "user" ? "end" : "start"}>
                        <MessageContent>
                          <MessageParts message={m} onRetry={() => run("retry")} retryDisabled={streaming || locked} />
                        </MessageContent>
                      </Message>
                    </MessageScrollerItem>
                  ))}
                  {streaming && chatStatus === "submitted" && messages.length > 0 ? (
                    <MessageScrollerItem>
                      <p className="flex items-center gap-2 text-text-secondary">
                        <Loader2Icon className="size-4 animate-spin" aria-hidden />
                        Asystent odpowiada…
                      </p>
                    </MessageScrollerItem>
                  ) : null}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <MessageScrollerButton>
                <ArrowDownIcon />
                <span className="sr-only">Przewiń na dół</span>
              </MessageScrollerButton>
            </MessageScroller>
          </MessageScrollerProvider>
        </div>

        {pollTimedOut ? (
          <Alert variant="destructive">
            <AlertDescription>
              Analiza trwa dłużej niż zwykle i mogła zostać przerwana (np. po restarcie serwera). Odśwież stronę, aby sprawdzić stan sprawy.
            </AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{errorText(error)}</AlertDescription>
          </Alert>
        ) : null}
        {showRetry ? (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>Analiza zakończyła się błędem lub nie wszystkie kroki były dostępne.</span>
              <Button variant="brand-secondary" onClick={() => run("retry")}>
                Ponów analizę
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {view.finalDecision ? (
          <FinalDecisionNotice finalDecision={view.finalDecision} />
        ) : showDecisionBar ? (
          <DecisionBar
            caseId={caseId}
            routing={panel.routing}
            routingReasons={panel.routingReasons}
            hasProposal={panel.proposal !== null}
            onDecided={onDecided}
          />
        ) : null}

        <form onSubmit={submit} className="space-y-1">
          <InputGroup>
            <InputGroupTextarea
              aria-label="Wiadomość do asystenta"
              placeholder="Zadaj pytanie dotyczące sprawy…"
              rows={2}
              maxLength={4000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              disabled={!chatEnabled}
            />
            <InputGroupAddon align="block-end" className="justify-end">
              <InputGroupButton type="submit" variant="brand" size="sm" disabled={!chatEnabled || draft.trim() === ""}>
                Wyślij
                <ArrowUpIcon aria-hidden />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {hint ? <p className="text-xs text-text-secondary">{hint}</p> : null}
        </form>
      </section>

      <div className="lg:col-span-1 lg:max-h-[calc(100dvh-220px)] lg:overflow-y-auto lg:pr-1">
        <SidePanel caseId={caseId} panel={panel} form={view.form} finalDecision={view.finalDecision} />
      </div>
    </div>
  );
}
