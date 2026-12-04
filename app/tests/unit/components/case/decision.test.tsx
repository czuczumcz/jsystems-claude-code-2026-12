// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecisionBar, FinalDecisionNotice } from "@/components/case/decision-bar";
import { OverrideDialog } from "@/components/case/override-dialog";
import type { FinalDecision } from "@/shared";
import { jsonResponse } from "./support";

const fetchMock = vi.fn();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const final = (over: Partial<FinalDecision> = {}): FinalDecision => ({
  finalDecision: "accept",
  decisionSource: "ai",
  overrideReason: null,
  proposalId: 1,
  decidedAt: "2026-07-01T11:00:00Z",
  ...over,
});
const reasons = [{ code: "LOW_CONFIDENCE:known_issue_match", messagePl: "Niska pewność modelu Jev: zgodność ze znanym problemem", policyId: null }];

describe("DecisionBar", () => {
  it("routing auto: 'Zatwierdź' and 'Zmień decyzję'", () => {
    render(<DecisionBar caseId="c1" routing="auto" routingReasons={[]} hasProposal onDecided={() => {}} />);
    expect(screen.getByText("Gotowe do zatwierdzenia")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zatwierdź" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zmień decyzję" })).toBeTruthy();
  });

  it("routing human: 'Zatwierdź mimo oznaczenia' with the routing reason (PRD 4.7)", () => {
    render(<DecisionBar caseId="c1" routing="human" routingReasons={reasons} hasProposal onDecided={() => {}} />);
    expect(screen.getByText("Wymaga oceny człowieka")).toBeTruthy();
    expect(screen.getByText(/Niska pewność modelu Jev: zgodność ze znanym problemem/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zatwierdź mimo oznaczenia" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Zatwierdź" })).toBeNull();
  });

  it("routing ask_info shows its Polish label", () => {
    render(<DecisionBar caseId="c1" routing="ask_info" routingReasons={[]} hasProposal onDecided={() => {}} />);
    expect(screen.getByText("Potrzebne dodatkowe informacje")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zatwierdź mimo oznaczenia" })).toBeTruthy();
  });

  it("disables confirm when no proposal exists (agent failure) but keeps the override", () => {
    render(<DecisionBar caseId="c1" routing="human" routingReasons={[]} hasProposal={false} onDecided={() => {}} />);
    expect((screen.getByRole("button", { name: "Zatwierdź mimo oznaczenia" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Zmień decyzję" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("posts { action: 'confirm' } and reports the final decision", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, final()));
    const onDecided = vi.fn();
    render(<DecisionBar caseId="c1" routing="auto" routingReasons={[]} hasProposal onDecided={onDecided} />);
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    await waitFor(() => expect(onDecided).toHaveBeenCalledWith(final()));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/cases/c1/decision");
    expect(JSON.parse(init.body)).toEqual({ action: "confirm" });
  });

  it("shows the API error message (e.g. 409 locked)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, { error: { code: "CASE_LOCKED", message: "Sprawa jest zamknięta — decyzja końcowa została już zapisana." } }),
    );
    render(<DecisionBar caseId="c1" routing="auto" routingReasons={[]} hasProposal onDecided={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Sprawa jest zamknięta");
  });
});

describe("FinalDecisionNotice (locked state)", () => {
  it("shows decision, source and reason, with no buttons", () => {
    render(
      <FinalDecisionNotice
        finalDecision={final({ finalDecision: "reject", decisionSource: "human", overrideReason: "Uszkodzenie mechaniczne ekranu" })}
      />,
    );
    expect(screen.getByTestId("final-decision").textContent).toBe(
      "Decyzja końcowa: Odrzucony · źródło: człowiek · powód: Uszkodzenie mechaniczne ekranu",
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("omits the reason for an AI confirmation", () => {
    render(<FinalDecisionNotice finalDecision={final()} />);
    expect(screen.getByTestId("final-decision").textContent).toBe("Decyzja końcowa: Uznany · źródło: AI (zatwierdzona propozycja)");
  });
});

describe("OverrideDialog", () => {
  const open = (onDecided = vi.fn()) => render(<OverrideDialog open onOpenChange={() => {}} caseId="c1" onDecided={onDecided} />);
  const save = () => screen.getByRole("button", { name: "Zapisz decyzję" }) as HTMLButtonElement;
  const reason = () => screen.getByLabelText("Powód zmiany decyzji") as HTMLTextAreaElement;

  it("offers the three Polish decisions and a counter", () => {
    open();
    for (const label of ["Uznany", "Odrzucony", "Częściowy zwrot"]) expect(screen.getByRole("radio", { name: label })).toBeTruthy();
    expect(screen.getByText("0/10")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Anuluj" })).toBeTruthy();
  });

  it("keeps 'Zapisz decyzję' disabled until a decision and a trimmed reason of 10+ characters are given", () => {
    open();
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Odrzucony" }));
    expect(save().disabled).toBe(true);
    fireEvent.change(reason(), { target: { value: "  krótki   " } });
    expect(screen.getByText("6/10")).toBeTruthy();
    expect(save().disabled).toBe(true);
    fireEvent.change(reason(), { target: { value: "Uszkodzenie mechaniczne" } });
    expect(save().disabled).toBe(false);
  });

  it("posts the override with the trimmed reason", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, final({ finalDecision: "reject", decisionSource: "human", overrideReason: "Uszkodzenie mechaniczne" })),
    );
    const onDecided = vi.fn();
    open(onDecided);
    fireEvent.click(screen.getByRole("radio", { name: "Odrzucony" }));
    fireEvent.change(reason(), { target: { value: "  Uszkodzenie mechaniczne  " } });
    fireEvent.click(save());
    await waitFor(() => expect(onDecided).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({
      action: "override",
      decision: "reject",
      reason: "Uszkodzenie mechaniczne",
    });
  });

  it("shows a server validation error inside the dialog", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { error: { code: "VALIDATION", message: "Powód musi mieć co najmniej 10 znaków" } }));
    open();
    fireEvent.click(screen.getByRole("radio", { name: "Uznany" }));
    fireEvent.change(reason(), { target: { value: "Wystarczająco długi powód" } });
    fireEvent.click(save());
    expect((await screen.findByRole("alert")).textContent).toContain("Powód musi mieć co najmniej 10 znaków");
  });
});
