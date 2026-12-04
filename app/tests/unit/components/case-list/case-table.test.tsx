// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CaseTable } from "@/components/case-list/case-table";
import type { CaseListRow } from "@/shared";

afterEach(cleanup);

const row: CaseListRow = {
  id: "case-123",
  createdAt: "2026-07-01T10:15:00.000Z",
  caseType: "complaint",
  productName: "Laptop Alfa 15",
  reasonCategory: "battery issue",
  proposalDecision: "accept",
  routing: "human",
  finalDecision: null,
  decisionSource: null,
  analysisStatus: "done",
};

describe("CaseTable", () => {
  it("shows the empty state with a link to a new case", () => {
    render(<CaseTable rows={[]} />);
    expect(screen.getByText("Brak zapisanych spraw")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Nowa sprawa" });
    expect(link.getAttribute("href")).toBe("/cases/new");
  });

  it("renders Polish labels and no English enum values", () => {
    const { container } = render(<CaseTable rows={[row]} />);
    for (const text of ["Reklamacja", "Laptop Alfa 15", "Problem z baterią", "Uznany", "Wymaga oceny człowieka", "Oczekuje"]) {
      expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    }
    const body = container.textContent ?? "";
    for (const raw of ["complaint", "battery issue", "accept", "human", "null"]) {
      expect(body).not.toContain(raw);
    }
  });

  it("renders final decision and source labels when decided", () => {
    render(<CaseTable rows={[{ ...row, finalDecision: "reject", decisionSource: "human" }]} />);
    expect(screen.queryByText("Oczekuje")).toBeNull();
    expect(screen.getByText("Odrzucony")).toBeTruthy();
    expect(screen.getByText("człowiek")).toBeTruthy();
  });

  it("links the row to the case screen", () => {
    render(<CaseTable rows={[row]} />);
    const rowEl = screen.getAllByRole("row")[1]!;
    const link = within(rowEl).getByRole("link");
    expect(link.getAttribute("href")).toBe("/cases/case-123");
  });
});
