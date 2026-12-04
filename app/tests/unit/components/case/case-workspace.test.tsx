// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CaseWorkspace } from "@/components/case/case-workspace";
import type { CaseView } from "@/shared";
import { analyzeSse, captureView, installDomStubs, jsonResponse, openSse, sseResponse } from "./support";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }) }));

const fetchMock = vi.fn();
beforeAll(installDomStubs);
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  refresh.mockReset();
  vi.unstubAllGlobals();
});

const input = () => screen.getByLabelText("Wiadomość do asystenta") as HTMLTextAreaElement;
const send = () => screen.getByRole("button", { name: "Wyślij" }) as HTMLButtonElement;
const chatPosts = () => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/chat") && init?.method === "POST");
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

let base: CaseView;
beforeAll(async () => {
  base = await captureView({ id: "c1" });
});

describe("CaseWorkspace — analysis start (status pending)", () => {
  it("starts the analysis once (StrictMode-safe), disables input while streaming and renders the streamed parts (AC-39)", async () => {
    const sse = openSse();
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? sseResponse(sse.stream) : jsonResponse(200, base),
    );
    const view = { ...base, analysisStatus: "pending" as const, messages: [], ruleResults: null, imageAnalysis: null, jev: null, currentProposal: null, proposalId: null, proposalCount: 0 };
    render(
      <StrictMode>
        <CaseWorkspace initialView={view} />
      </StrictMode>,
    );
    await waitFor(() => expect(chatPosts()).toHaveLength(1));
    expect(bodyOf(chatPosts()[0]!)).toEqual({ trigger: "analyze" });
    expect(input().disabled).toBe(true);
    expect(send().disabled).toBe(true);

    const text = analyzeSse();
    await act(async () => {
      sse.push(text);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await screen.findByText("Analiza zdjęcia")).toBeTruthy();
    expect(input().disabled).toBe(true); // still streaming

    await act(async () => {
      sse.finish();
      await new Promise((r) => setTimeout(r, 20));
    });
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(screen.getByText(/To jest propozycja decyzji/)).toBeTruthy();
    // the panel part fed the side panel
    expect(within(screen.getByRole("region", { name: "Model Jev" })).getAllByRole("listitem")).toHaveLength(4);
    expect(within(screen.getByRole("region", { name: "Zdjęcie" })).getByText(/pęknięcie z promienistymi odpryskami/)).toBeTruthy();
    expect(chatPosts()).toHaveLength(1);
  });
});

describe("CaseWorkspace — finished analysis", () => {
  it("renders the stored messages and the decision bar; input is enabled", () => {
    render(<CaseWorkspace initialView={base} />);
    expect(screen.getByText(/To jest propozycja decyzji/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zatwierdź mimo oznaczenia" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zmień decyzję" })).toBeTruthy();
    expect(input().disabled).toBe(false);
    expect(chatPosts()).toHaveLength(0);
  });

  it("sends only the new user message with trigger 'message' and locks the input while streaming", async () => {
    const sse = openSse();
    fetchMock.mockResolvedValue(sseResponse(sse.stream));
    render(<CaseWorkspace initialView={base} />);
    fireEvent.change(input(), { target: { value: "Czy klient ma gwarancję?" } });
    fireEvent.click(send());
    await waitFor(() => expect(chatPosts()).toHaveLength(1));
    const body = bodyOf(chatPosts()[0]!);
    expect(body.trigger).toBe("message");
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe("user");
    expect(body.messages[0].parts[0].text).toBe("Czy klient ma gwarancję?");
    expect(screen.getByText("Czy klient ma gwarancję?")).toBeTruthy();
    expect(input().disabled).toBe(true);

    await act(async () => {
      sse.push(
        'data: {"type":"start","messageId":"m-reply"}\n\n' +
          'data: {"type":"text-start","id":"t1"}\n\n' +
          'data: {"type":"text-delta","id":"t1","delta":"Tak, gwarancja jest aktywna."}\n\n' +
          'data: {"type":"text-end","id":"t1"}\n\n' +
          'data: {"type":"finish"}\n\n',
      );
      sse.finish();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await screen.findByText("Tak, gwarancja jest aktywna.")).toBeTruthy();
    await waitFor(() => expect(input().disabled).toBe(false));
  });

  it("shows a Polish alert when the chat request fails (409)", async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { error: { code: "CASE_LOCKED", message: "Sprawa jest zamknięta — decyzja końcowa została już zapisana." } }));
    render(<CaseWorkspace initialView={base} />);
    fireEvent.change(input(), { target: { value: "Pytanie" } });
    fireEvent.click(send());
    expect((await screen.findByText(/Sprawa jest zamknięta/)).textContent).toBeTruthy();
  });
});

describe("CaseWorkspace — locked state (AC-48)", () => {
  it("disables the input, hides decision buttons and shows the final decision", () => {
    const locked: CaseView = {
      ...base,
      finalDecision: { finalDecision: "reject", decisionSource: "human", overrideReason: "Zdjęcie wskazuje uszkodzenie mechaniczne", proposalId: 1, decidedAt: "2026-07-01T11:00:00Z" },
    };
    render(<CaseWorkspace initialView={locked} />);
    expect(input().disabled).toBe(true);
    expect(send().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Zatwierdź/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Zmień decyzję" })).toBeNull();
    expect(screen.getByTestId("final-decision").textContent).toBe(
      "Decyzja końcowa: Odrzucony · źródło: człowiek · powód: Zdjęcie wskazuje uszkodzenie mechaniczne",
    );
  });

  it("locks after confirming and refreshes the route", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { finalDecision: "accept", decisionSource: "ai", overrideReason: null, proposalId: 1, decidedAt: "2026-07-01T11:00:00Z" }),
    );
    render(<CaseWorkspace initialView={base} />);
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź mimo oznaczenia" }));
    await waitFor(() => expect(screen.getByTestId("final-decision")).toBeTruthy());
    expect(input().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Zmień decyzję" })).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });
});

describe("CaseWorkspace — retry and running", () => {
  it("offers 'Ponów analizę' after a failure and sends trigger 'retry'", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return sseResponse(analyzeSse());
      return jsonResponse(200, { ...base, analysisStatus: "done" });
    });
    const failed: CaseView = { ...base, analysisStatus: "failed", messages: [], currentProposal: null, proposalId: null };
    render(<CaseWorkspace initialView={failed} />);
    expect(chatPosts()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Ponów analizę" }));
    await waitFor(() => expect(chatPosts()).toHaveLength(1));
    expect(bodyOf(chatPosts()[0]!)).toEqual({ trigger: "retry" });
    expect(await screen.findByText(/To jest propozycja decyzji/)).toBeTruthy();
  });

  it("on reload during 'running' shows step states, polls until done, then shows the message", async () => {
    let polls = 0;
    fetchMock.mockImplementation(async () => {
      polls += 1;
      return jsonResponse(200, polls < 2 ? { ...base, analysisStatus: "running", messages: [] } : base);
    });
    const running: CaseView = {
      ...base,
      analysisStatus: "running",
      messages: [],
      steps: [
        { step: "image", attempt: 1, status: "ok", errorCode: null, errorMessage: null, modelId: "m", modelSnapshot: null, promptVersion: "1", output: null, startedAt: "2026-07-01T10:00:00Z", finishedAt: "2026-07-01T10:00:05Z" },
      ],
    };
    render(<CaseWorkspace initialView={running} pollIntervalMs={10} />);
    expect(screen.getByText("Analiza zdjęcia")).toBeTruthy();
    expect(screen.getAllByText("Gotowe")).toHaveLength(1);
    expect(screen.getByText("W toku")).toBeTruthy();
    expect(input().disabled).toBe(true);
    expect(await screen.findByText(/To jest propozycja decyzji/)).toBeTruthy();
    await waitFor(() => expect(input().disabled).toBe(false));
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/cases/c1");
    expect(chatPosts()).toHaveLength(0);
    expect(refresh).toHaveBeenCalled();
  });
});
