import "server-only";
import { CaseRepositoryError } from "@/server/db/repositories/case-repository";
import { DecisionRequestSchema, type FinalDecision } from "@/shared";
import { ApiException } from "./http";
import type { CaseServiceDeps } from "./index";

// Final decision (PRD 4.7, AC-47/AC-48): confirm the current proposal or override it with a reason.

const CASE_ID_RE = /^[A-Za-z0-9_-]+$/;
const LOCKED_MESSAGE = "Sprawa jest zamknięta — decyzja końcowa została już zapisana.";

export function saveDecision(deps: Pick<CaseServiceDeps, "cases">, caseId: string, body: unknown): FinalDecision {
  const parsed = DecisionRequestSchema.safeParse(body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0] ?? "form")] ??= i.message;
    throw new ApiException(400, "VALIDATION", parsed.error.issues[0]?.message ?? "Nieprawidłowe żądanie", fieldErrors);
  }
  const req = parsed.data;
  if (!CASE_ID_RE.test(caseId) || !deps.cases.getCaseView(caseId)) throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");

  try {
    if (req.action === "confirm") {
      const current = deps.cases.getCurrentProposal(caseId);
      if (!current) {
        if (deps.cases.getFinalDecision(caseId)) throw new ApiException(409, "CASE_LOCKED", LOCKED_MESSAGE);
        throw new ApiException(409, "NO_PROPOSAL", "Brak propozycji decyzji do zatwierdzenia. Uruchom analizę lub wybierz decyzję ręcznie.");
      }
      return deps.cases.saveFinalDecision(caseId, { finalDecision: current.proposal.decision, decisionSource: "ai", proposalId: current.id });
    }
    return deps.cases.saveFinalDecision(caseId, {
      finalDecision: req.decision,
      decisionSource: "human",
      overrideReason: req.reason.trim(),
      proposalId: deps.cases.getCurrentProposal(caseId)?.id ?? null,
    });
  } catch (err) {
    if (err instanceof CaseRepositoryError) {
      if (err.code === "CASE_LOCKED") throw new ApiException(409, "CASE_LOCKED", LOCKED_MESSAGE);
      if (err.code === "CASE_NOT_FOUND") throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");
      throw new ApiException(400, "VALIDATION", "Powód musi mieć co najmniej 10 znaków", { reason: "Powód musi mieć co najmniej 10 znaków" });
    }
    throw err;
  }
}
