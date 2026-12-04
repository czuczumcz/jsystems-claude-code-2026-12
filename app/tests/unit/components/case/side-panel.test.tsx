// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { SidePanel } from "@/components/case/side-panel";
import type { CaseFormData, FinalDecision, PanelData } from "@/shared";
import { capturePanel, captureView, installDomStubs } from "./support";

beforeAll(installDomStubs);
afterEach(cleanup);

let panel: PanelData;
let form: CaseFormData;
beforeAll(async () => {
  panel = await capturePanel();
  form = (await captureView()).form;
});

const section = (name: string) => screen.getByRole("region", { name });

describe("SidePanel on the real analyze capture", () => {
  it("shows the decision and routing with Polish reasons", () => {
    render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={null} />);
    expect(within(section("Decyzja")).getByText("Uznany")).toBeTruthy();
    expect(within(section("Routing")).getByText("Wymaga oceny człowieka")).toBeTruthy();
    expect(within(section("Routing")).getByText("Niska pewność modelu Jev: zgodność ze znanym problemem")).toBeTruthy();
    expect(within(section("Decyzja")).getByText("Oczekuje")).toBeTruthy();
  });

  it("shows each Jev judgment with value, probability, threshold and highlights below-threshold values (AC-38)", () => {
    render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={null} />);
    const jev = section("Model Jev");
    const rows = within(jev).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    const known = rows[0]!;
    expect(known.textContent).toContain("43%");
    expect(known.textContent).toContain("próg 70%");
    expect(known.getAttribute("data-below-threshold")).toBe("true");
    const nextStep = rows[3]!;
    expect(nextStep.textContent).toContain("87%");
    expect(nextStep.textContent).toContain("próg 60%");
    expect(nextStep.getAttribute("data-below-threshold")).toBe("false");
    expect(jev.textContent).not.toContain("send_to_human");
  });

  it("shows rule results with status and values", () => {
    render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={null} />);
    const rules = section("Reguły");
    expect(rules.textContent).toContain("Dni od zakupu: 263");
    expect(within(rules).getAllByText("Spełnione").length).toBeGreaterThan(0);
    expect(within(rules).getAllByText("Nie dotyczy").length).toBeGreaterThan(0);
  });

  it("shows the image thumbnail and the stored image description (AC-17)", () => {
    render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={null} />);
    const image = section("Zdjęcie");
    expect(within(image).getByText(/pęknięcie z promienistymi odpryskami/)).toBeTruthy();
    const img = within(image).getAllByRole("img")[0] as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/cases/case-123/image");
  });

  it("shows case data with Polish labels and no English enum values", () => {
    const { container } = render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={null} />);
    const data = section("Dane sprawy");
    expect(data.textContent).toContain("Reklamacja");
    expect(data.textContent).toContain("Problem z baterią");
    for (const raw of ["complaint", "battery issue", "accept", "external_force", "uncertain", "human"]) {
      expect(container.textContent).not.toContain(raw);
    }
  });

  it("marks a chat revision with 'Zmieniono w czacie'", () => {
    const revised: PanelData = { ...panel, proposal: { ...panel.proposal!, source: "chat", sequence: 2, decision: "reject" } };
    render(<SidePanel caseId="case-123" panel={revised} form={form} finalDecision={null} />);
    expect(within(section("Decyzja")).getByText("Zmieniono w czacie")).toBeTruthy();
    expect(within(section("Decyzja")).getByText("Odrzucony")).toBeTruthy();
  });

  it("shows the final decision with its source", () => {
    const final: FinalDecision = {
      finalDecision: "reject",
      decisionSource: "human",
      overrideReason: "Zdjęcie wskazuje uszkodzenie mechaniczne",
      proposalId: 1,
      decidedAt: "2026-07-01T11:00:00Z",
    };
    render(<SidePanel caseId="case-123" panel={panel} form={form} finalDecision={final} />);
    const decision = section("Decyzja");
    expect(decision.textContent).toContain("Decyzja końcowa");
    expect(decision.textContent).toContain("Odrzucony");
    expect(decision.textContent).toContain("człowiek");
  });

  it("shows 'Niedostępne' for failed steps", () => {
    const failed: PanelData = {
      ...panel,
      jev: null,
      imageAnalysis: null,
      proposal: null,
      routing: "human",
      steps: { image: "unavailable", jev: "unavailable", agent: "unavailable" },
    };
    render(<SidePanel caseId="case-123" panel={failed} form={form} finalDecision={null} />);
    expect(within(section("Model Jev")).getByText("Niedostępne")).toBeTruthy();
    expect(within(section("Zdjęcie")).getByText("Niedostępne")).toBeTruthy();
  });

  it("lists warnings: mismatches, backend warnings and the prompt-injection note", () => {
    const warned: PanelData = {
      ...panel,
      ruleResults: { ...panel.ruleResults!, mismatches: [{ field: "purchaseDate", formValue: "2026-05-02", orderValue: "2026-04-28" }] },
      proposal: { ...panel.proposal!, injectionSuspected: true },
      warnings: [{ code: "NO_ORDER", messagePl: "Brak weryfikacji zamówienia" }],
    };
    render(<SidePanel caseId="case-123" panel={warned} form={form} finalDecision={null} />);
    const warnings = section("Ostrzeżenia");
    expect(warnings.textContent).toContain("Data zakupu: formularz 2026-05-02, zamówienie 2026-04-28");
    expect(warnings.textContent).toContain("Brak weryfikacji zamówienia");
    expect(warnings.textContent).toContain("Opis zawiera polecenia dla systemu");
  });
});
