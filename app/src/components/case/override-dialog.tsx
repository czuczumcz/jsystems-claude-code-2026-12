"use client";

import { Loader2Icon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { DECISIONS, decisionLabel, type Decision, type FinalDecision } from "@/shared";
import { postDecision } from "./decision-api";

const MIN_REASON = 10;

interface OverrideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  caseId: string;
  onDecided: (decision: FinalDecision) => void;
}

/** "Zmień decyzję": one of three decisions plus a reason of at least 10 characters (AC-47). */
export function OverrideDialog({ open, onOpenChange, caseId, onDecided }: OverrideDialogProps) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();
  const valid = decision !== null && trimmed.length >= MIN_REASON;

  async function save() {
    if (!decision || !valid) return;
    setBusy(true);
    setError(null);
    const result = await postDecision(caseId, { action: "override", decision, reason: trimmed });
    setBusy(false);
    if (result.ok) {
      onOpenChange(false);
      onDecided(result.decision);
    } else {
      setError(result.message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Zmień decyzję</DialogTitle>
          <DialogDescription>Wybierz decyzję końcową i opisz powód zmiany. Powód zapisujemy razem z decyzją.</DialogDescription>
        </DialogHeader>
        <RadioGroup value={decision ?? ""} onValueChange={(v) => setDecision(v as Decision)} aria-label="Decyzja">
          {DECISIONS.map((d) => (
            <div key={d} className="flex items-center gap-2">
              <RadioGroupItem value={d} id={`override-${d}`} />
              <Label htmlFor={`override-${d}`}>{decisionLabel(d)}</Label>
            </div>
          ))}
        </RadioGroup>
        <div className="space-y-1">
          <Label htmlFor="override-reason">Powód zmiany decyzji</Label>
          <Textarea id="override-reason" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="text-right text-xs text-text-secondary">{`${trimmed.length}/${MIN_REASON}`}</p>
        </div>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button variant="brand-secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Anuluj
          </Button>
          <Button variant="brand" onClick={save} disabled={!valid || busy}>
            {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            Zapisz decyzję
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
