"use client";

import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { decisionLabel, decisionSourceLabel, routingLabel, type FinalDecision, type Routing, type RoutingReason } from "@/shared";
import { postDecision } from "./decision-api";
import { OverrideDialog } from "./override-dialog";

interface DecisionBarProps {
  caseId: string;
  routing: Routing | null;
  routingReasons: RoutingReason[];
  /** False when the agent failed: nothing to confirm. */
  hasProposal: boolean;
  onDecided: (decision: FinalDecision) => void;
}

/** Decision bar above the chat input (PRD 4.7, ADR-004 §3.6). */
export function DecisionBar({ caseId, routing, routingReasons, hasProposal, onDecided }: DecisionBarProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const flagged = routing === "human" || routing === "ask_info";

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await postDecision(caseId, { action: "confirm" });
    setBusy(false);
    if (result.ok) onDecided(result.decision);
    else setError(result.message);
  }

  return (
    <div data-testid="decision-bar" className="space-y-2 rounded-xl border border-border bg-background-light p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 text-sm">
          {routing ? <p className="font-semibold text-heading">{routingLabel(routing)}</p> : null}
          {flagged && routingReasons.length > 0 ? (
            <p className="text-text-secondary">{routingReasons.map((r) => r.messagePl).join(" · ")}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="brand" onClick={confirm} disabled={!hasProposal || busy}>
            {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {flagged ? "Zatwierdź mimo oznaczenia" : "Zatwierdź"}
          </Button>
          <Button variant="brand-secondary" onClick={() => setOverrideOpen(true)} disabled={busy}>
            Zmień decyzję
          </Button>
        </div>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <OverrideDialog open={overrideOpen} onOpenChange={setOverrideOpen} caseId={caseId} onDecided={onDecided} />
    </div>
  );
}

/** Locked state: replaces the bar after a final decision (AC-48, PRD §9.2). */
export function FinalDecisionNotice({ finalDecision }: { finalDecision: FinalDecision }) {
  const reason = finalDecision.overrideReason ? ` · powód: ${finalDecision.overrideReason}` : "";
  return (
    <p data-testid="final-decision" className="rounded-xl border border-border bg-background-mint p-3 text-sm font-semibold text-dark">
      {`Decyzja końcowa: ${decisionLabel(finalDecision.finalDecision)} · źródło: ${decisionSourceLabel(finalDecision.decisionSource)}${reason}`}
    </p>
  );
}
