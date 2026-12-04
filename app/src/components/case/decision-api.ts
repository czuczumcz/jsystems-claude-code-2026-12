import type { ApiError, DecisionRequest, FinalDecision } from "@/shared";

const GENERIC_ERROR = "Nie udało się zapisać decyzji. Spróbuj ponownie.";

export type DecisionResult = { ok: true; decision: FinalDecision } | { ok: false; message: string };

/** POST /api/cases/{id}/decision (AC-47). Returns the server's Polish message on 400/409. */
export async function postDecision(caseId: string, body: DecisionRequest): Promise<DecisionResult> {
  try {
    const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return { ok: true, decision: (await res.json()) as FinalDecision };
    const err = (await res.json().catch(() => null)) as ApiError | null;
    return { ok: false, message: err?.error?.message ?? GENERIC_ERROR };
  } catch {
    return { ok: false, message: GENERIC_ERROR };
  }
}
