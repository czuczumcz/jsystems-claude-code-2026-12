// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { MessageParts } from "@/components/case/message-parts";
import { PipelineProgress } from "@/components/case/pipeline-progress";
import { analyzeSse, installDomStubs, messageFromSse, type TestMessage } from "./support";

beforeAll(installDomStubs);
afterEach(cleanup);

describe("MessageParts on the real analyze stream", () => {
  it("folds the capture into progress, panel and text parts", async () => {
    const message = await messageFromSse(analyzeSse());
    expect(message.id).toMatch(/^analysis-/);
    expect(message.parts.map((p) => p.type)).toEqual(["data-progress", "data-panel", "text"]);
  });

  it("renders the four progress steps with their final state", async () => {
    const message = await messageFromSse(analyzeSse());
    render(<MessageParts message={message} />);
    for (const label of ["Analiza zdjęcia", "Reguły", "Model Jev", "Propozycja agenta"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getAllByText("Gotowe")).toHaveLength(4);
  });

  it("renders the first message text as formatted Polish (bold labels, lists) and keeps the panel out of the chat", async () => {
    const message = await messageFromSse(analyzeSse());
    const { container } = render(<MessageParts message={message} />);
    expect(screen.getByText(/To jest propozycja decyzji\. Decyzję końcową zatwierdza pracownik\./)).toBeTruthy();
    expect(container.querySelectorAll("strong").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("li").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("**");
    expect(container.textContent).not.toContain("ruleResults");
    expect(container.textContent).not.toContain("modelSnapshot");
  });

  it("renders a data-error part as an alert with a retry button", () => {
    const onRetry = vi.fn();
    const message = {
      id: "analysis-x",
      role: "assistant",
      parts: [{ type: "data-error", id: "error", data: { code: "AGENT_FAILED", messagePl: "Agent nie odpowiedział." } }],
    } as TestMessage;
    render(<MessageParts message={message} onRetry={onRetry} />);
    expect(screen.getByRole("alert").textContent).toContain("Agent nie odpowiedział.");
    fireEvent.click(screen.getByRole("button", { name: "Ponów analizę" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("disables retry while a request is running", () => {
    const message = {
      id: "analysis-x",
      role: "assistant",
      parts: [{ type: "data-error", id: "error", data: { code: "X", messagePl: "Błąd" } }],
    } as TestMessage;
    render(<MessageParts message={message} onRetry={() => {}} retryDisabled />);
    expect((screen.getByRole("button", { name: "Ponów analizę" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("renders tool parts as compact Polish trace lines", () => {
    const message = {
      id: "m1",
      role: "assistant",
      parts: [
        { type: "tool-customerHistory", toolCallId: "t1", state: "output-available", input: { customerId: 17 }, output: { found: false } },
        { type: "tool-lookupOrder", toolCallId: "t2", state: "input-available", input: { orderId: 4868 } },
        {
          type: "tool-proposeRevision",
          toolCallId: "t3",
          state: "output-available",
          input: {},
          output: { accepted: false, reasonPl: "Reguła twarda HR_WARRANTY_EXPIRED", hardRuleId: "HR_WARRANTY_EXPIRED" },
        },
        { type: "text", text: "Odpowiedź asystenta", state: "done" },
      ],
    } as unknown as TestMessage;
    const { container } = render(<MessageParts message={message} />);
    expect(screen.getByText("Sprawdzono historię reklamacji klienta")).toBeTruthy();
    expect(screen.getByText("Sprawdzanie zamówienia")).toBeTruthy();
    expect(screen.getByText(/Zmiana odrzucona: Reguła twarda/)).toBeTruthy();
    expect(screen.getByText("Odpowiedź asystenta")).toBeTruthy();
    expect(container.textContent).not.toContain("customerHistory");
  });
});

describe("PipelineProgress", () => {
  it("shows Polish state labels for waiting, running, done and unavailable", () => {
    render(<PipelineProgress steps={{ image: "done", rules: "running", jev: "unavailable", agent: "waiting" }} />);
    expect(screen.getByText("Gotowe")).toBeTruthy();
    expect(screen.getByText("W toku")).toBeTruthy();
    expect(screen.getByText("Niedostępne")).toBeTruthy();
    expect(screen.getByText("Oczekuje")).toBeTruthy();
  });
});
