// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaseForm } from "@/components/form/case-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }));

const capture = (name: string) => JSON.parse(readFileSync(`tests/fixtures/captures/${name}.json`, "utf8")) as { status: number; body: unknown };
const order4868 = capture("api-orders-4868");
const order404 = capture("api-orders-404");
const casePost = capture("api-cases-post");
// The POST capture recorded status 100 (curl "Expect: 100-continue"); the real response line is 201 Created.
const POST_STATUS = 201;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fetchMock = vi.fn();
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:thumb");
  URL.revokeObjectURL = vi.fn();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return json(POST_STATUS, casePost.body);
    if (url === "/api/orders/4868") return json(order4868.status, order4868.body);
    if (url === "/api/orders/999999") return json(order404.status, order404.body);
    throw new Error(`unexpected fetch ${url}`);
  });
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockReset();
  vi.unstubAllGlobals();
});

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const makeFile = (bytes: number[], name: string, size = bytes.length) => {
  const data = new Uint8Array(Math.max(size, bytes.length));
  data.set(bytes);
  return new File([data], name);
};
const uploadImage = (file: File) => {
  fireEvent.change(screen.getByLabelText("Zdjęcie"), { target: { files: [file] } });
};
const setType = (label: "Reklamacja" | "Zwrot") => fireEvent.click(screen.getByRole("button", { name: label }));
const reasonOptions = () =>
  within(screen.getByLabelText("Przyczyna")).getAllByRole("option").filter((o) => (o as HTMLOptionElement).value !== "");

function fillValid(overrides: { description?: string; date?: string } = {}) {
  setType("Reklamacja");
  fireEvent.change(screen.getByLabelText("Kategoria sprzętu"), { target: { value: "laptop" } });
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "Nexon X15" } });
  fireEvent.change(screen.getByLabelText("Data zakupu"), { target: { value: overrides.date ?? "2026-06-01" } });
  fireEvent.change(screen.getByLabelText("Przyczyna"), { target: { value: "battery issue" } });
  fireEvent.change(screen.getByLabelText(/^Opis/), { target: { value: overrides.description ?? "Bateria nie trzyma." } });
}

const renderForm = () => render(<CaseForm businessDate="2026-07-01" />);

describe("CaseForm validation (AC-03, AC-04)", () => {
  it("blocks an empty complaint description and sends nothing", async () => {
    renderForm();
    fillValid({ description: "   " });
    uploadImage(makeFile(JPEG, "a.jpg"));
    await screen.findByAltText("Podgląd zdjęcia");
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    expect(await screen.findByText("Opis jest wymagany dla reklamacji")).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it("blocks a purchase date later than the business date", async () => {
    renderForm();
    fillValid({ date: "2026-07-02" });
    uploadImage(makeFile(JPEG, "a.jpg"));
    await screen.findByAltText("Podgląd zdjęcia");
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    expect(await screen.findByText("Data zakupu nie może być późniejsza niż 2026-07-01")).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it("shows Polish required messages for empty required fields and a missing image", async () => {
    renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    await waitFor(() => expect(screen.getAllByText("Pole jest wymagane").length).toBeGreaterThanOrEqual(3));
    expect(screen.getByText("Dodaj jedno zdjęcie")).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });
});

describe("CaseForm reasons by type (AC-02)", () => {
  it("shows 6 complaint or 3 return reasons and resets the selection", () => {
    renderForm();
    expect(screen.getByRole("button", { name: "Reklamacja" }).getAttribute("aria-pressed")).toBe("false");
    setType("Reklamacja");
    expect(reasonOptions()).toHaveLength(6);
    fireEvent.change(screen.getByLabelText("Przyczyna"), { target: { value: "battery issue" } });
    expect((screen.getByLabelText("Przyczyna") as HTMLSelectElement).value).toBe("battery issue");
    setType("Zwrot");
    expect(reasonOptions()).toHaveLength(3);
    expect((screen.getByLabelText("Przyczyna") as HTMLSelectElement).value).toBe("");
    expect(screen.getByText("Zmiana decyzji")).toBeTruthy();
    expect(screen.queryByText("Problem z baterią")).toBeNull();
  });

  it("marks the description as required only for complaints", () => {
    renderForm();
    setType("Reklamacja");
    expect(screen.getByText("Opis (wymagane)")).toBeTruthy();
    setType("Zwrot");
    expect(screen.queryByText("Opis (wymagane)")).toBeNull();
  });
});

describe("CaseForm order lookup (AC-06..09)", () => {
  it("shows the server message for an unknown order and blocks submit", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Numer zamówienia"), { target: { value: "999999" } });
    fireEvent.click(screen.getByRole("button", { name: "Wczytaj" }));
    expect(await screen.findByText("Nie znaleziono zamówienia o numerze 999999")).toBeTruthy();
    fillValid();
    uploadImage(makeFile(JPEG, "a.jpg"));
    await screen.findByAltText("Podgląd zdjęcia");
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(posts()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Numer zamówienia"), { target: { value: "" } });
    expect(screen.queryByText("Nie znaleziono zamówienia o numerze 999999")).toBeNull();
  });

  it("loads order 4868, shows items and history, and picking fills the fields", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Numer zamówienia"), { target: { value: "4868" } });
    fireEvent.blur(screen.getByLabelText("Numer zamówienia"));
    const item = await screen.findByRole("button", { name: /Pixelon P9 Lite/ });
    expect(screen.getByText(/Zrealizowane/)).toBeTruthy();
    expect(screen.getByText(/2026-06-20/)).toBeTruthy();
    expect(screen.getByText("Wcześniejsze zgłoszenia klienta: 1 (0 reklamacji, 1 zwrot)")).toBeTruthy();
    expect(item.textContent).toContain("Smartfon");
    fireEvent.click(item);
    await waitFor(() => expect((screen.getByLabelText("Kategoria sprzętu") as HTMLSelectElement).value).toBe("smartphone"));
    expect((screen.getByLabelText("Model") as HTMLInputElement).value).toBe("Pixelon P9 Lite");
    expect((screen.getByLabelText("Data zakupu") as HTMLInputElement).value).toBe("2026-06-20");
    expect(screen.queryByText(/formularz .*, zamówienie/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wczytaj" }));
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/orders/4868")).toHaveLength(1);
  });

  it("shows the mismatch line after changing the date and removes it on revert", async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Numer zamówienia"), { target: { value: "4868" } });
    fireEvent.click(screen.getByRole("button", { name: "Wczytaj" }));
    fireEvent.click(await screen.findByRole("button", { name: /Pixelon P9 Lite/ }));
    fireEvent.change(screen.getByLabelText("Data zakupu"), { target: { value: "2026-05-02" } });
    expect(await screen.findByText("Data zakupu: formularz 2026-05-02, zamówienie 2026-06-20")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Data zakupu"), { target: { value: "2026-06-20" } });
    await waitFor(() => expect(screen.queryByText(/Data zakupu: formularz/)).toBeNull());
  });

  it("shows a status warning for a cancelled order", async () => {
    fetchMock.mockImplementation(async () => {
      const body = structuredClone(order4868.body) as { order: { status: string } };
      body.order.status = "cancelled";
      return json(200, body);
    });
    renderForm();
    fireEvent.change(screen.getByLabelText("Numer zamówienia"), { target: { value: "4868" } });
    fireEvent.click(screen.getByRole("button", { name: "Wczytaj" }));
    const warning = await screen.findByRole("status");
    expect(warning.textContent).toContain("Anulowane");
  });
});

describe("CaseForm image (AC-10, AC-11)", () => {
  it("rejects an 11 MB file with the size message", async () => {
    renderForm();
    uploadImage(makeFile(JPEG, "big.jpg", 11 * 1024 * 1024));
    expect(await screen.findByText("Plik przekracza limit 10 MB")).toBeTruthy();
    expect(screen.queryByAltText("Podgląd zdjęcia")).toBeNull();
  });

  it("rejects GIF content with the format message", async () => {
    renderForm();
    uploadImage(makeFile([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], "a.jpg"));
    expect(await screen.findByText("Dozwolone formaty: JPEG, PNG, WebP")).toBeTruthy();
  });

  it("accepts JPEG content named .png and shows a thumbnail with a replace control", async () => {
    renderForm();
    uploadImage(makeFile(JPEG, "photo.png"));
    const img = await screen.findByAltText("Podgląd zdjęcia");
    expect(img.getAttribute("src")).toBe("blob:thumb");
    expect(screen.getByText("Zmień zdjęcie")).toBeTruthy();
    expect(screen.queryByText("Dozwolone formaty: JPEG, PNG, WebP")).toBeNull();
  });

  it("revokes the object URL on unmount", async () => {
    const { unmount } = renderForm();
    uploadImage(makeFile(JPEG, "photo.png"));
    await screen.findByAltText("Podgląd zdjęcia");
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:thumb");
  });
});

describe("CaseForm submit (AC-12)", () => {
  async function fillAll() {
    fillValid();
    uploadImage(makeFile(JPEG, "a.jpg"));
    await screen.findByAltText("Podgląd zdjęcia");
  }

  it("sends exactly one multipart POST on a double click and opens the case", async () => {
    renderForm();
    await fillAll();
    const button = screen.getByRole("button", { name: "Analizuj sprawę" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/cases/${(casePost.body as { caseId: string }).caseId}`));
    expect(posts()).toHaveLength(1);
    const [url, init] = posts()[0] as [string, RequestInit];
    expect(url).toBe("/api/cases");
    const fd = init.body as FormData;
    expect(fd.get("caseType")).toBe("complaint");
    expect(fd.get("category")).toBe("laptop");
    expect(fd.get("reasonCategory")).toBe("battery issue");
    expect(fd.get("modelName")).toBe("Nexon X15");
    expect(fd.get("purchaseDate")).toBe("2026-06-01");
    expect(fd.get("image")).toBeInstanceOf(File);
    expect(String(fd.get("submissionId"))).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps the data and shows a page-level alert on a server error", async () => {
    fetchMock.mockImplementation(async () => json(500, { error: { code: "INTERNAL", message: "x" } }));
    renderForm();
    await fillAll();
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    expect(await screen.findByText("Nie udało się zapisać sprawy. Spróbuj ponownie.")).toBeTruthy();
    expect((screen.getByLabelText("Model") as HTMLInputElement).value).toBe("Nexon X15");
    expect(push).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Analizuj sprawę" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("maps 400 field errors onto the fields", async () => {
    fetchMock.mockImplementation(async () =>
      json(400, { error: { code: "VALIDATION", message: "Błąd", fieldErrors: { modelName: "Pole jest wymagane" } } }),
    );
    renderForm();
    await fillAll();
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    expect(await screen.findByText("Pole jest wymagane")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });

  it("maps 415 to the image field", async () => {
    fetchMock.mockImplementation(async () => json(415, { error: { code: "UNSUPPORTED", message: "Dozwolone formaty: JPEG, PNG, WebP" } }));
    renderForm();
    await fillAll();
    fireEvent.click(screen.getByRole("button", { name: "Analizuj sprawę" }));
    expect(await screen.findByText("Dozwolone formaty: JPEG, PNG, WebP")).toBeTruthy();
  });
});
