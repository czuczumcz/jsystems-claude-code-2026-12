import { describe, expect, it } from "vitest";
import { computeMismatches, formatMismatch } from "@/components/form/mismatch";
import { customerHistoryLine } from "@/components/form/format";

const order = { category: "smartphone", modelName: "Pixelon P9 Lite", purchaseDate: "2026-06-20" } as const;

describe("computeMismatches", () => {
  it("returns nothing when the form equals the order item", () => {
    expect(computeMismatches({ ...order }, order)).toEqual([]);
  });

  it("lists each differing field with both values", () => {
    const result = computeMismatches({ category: "laptop", modelName: "Pixelon P9 Lite", purchaseDate: "2026-05-02" }, order);
    expect(result).toEqual([
      { field: "category", formValue: "laptop", orderValue: "smartphone" },
      { field: "purchaseDate", formValue: "2026-05-02", orderValue: "2026-06-20" },
    ]);
  });

  it("compares the model name after trimming", () => {
    expect(computeMismatches({ ...order, modelName: "  Pixelon P9 Lite " }, order)).toEqual([]);
    expect(computeMismatches({ ...order, modelName: "Inny" }, order).map((m) => m.field)).toEqual(["modelName"]);
  });
});

describe("formatMismatch", () => {
  it("renders the PRD wording", () => {
    expect(formatMismatch({ field: "purchaseDate", formValue: "2026-05-02", orderValue: "2026-04-28" })).toBe(
      "Data zakupu: formularz 2026-05-02, zamówienie 2026-04-28",
    );
    expect(formatMismatch({ field: "category", formValue: "laptop", orderValue: "smartphone" })).toBe(
      "Kategoria: formularz Laptop, zamówienie Smartfon",
    );
    expect(formatMismatch({ field: "modelName", formValue: "A", orderValue: "B" })).toBe("Model: formularz A, zamówienie B");
  });
});

describe("customerHistoryLine", () => {
  it("uses Polish plural forms", () => {
    expect(customerHistoryLine(1, 1)).toBe("Wcześniejsze zgłoszenia klienta: 2 (1 reklamacja, 1 zwrot)");
    expect(customerHistoryLine(0, 1)).toBe("Wcześniejsze zgłoszenia klienta: 1 (0 reklamacji, 1 zwrot)");
    expect(customerHistoryLine(2, 3)).toBe("Wcześniejsze zgłoszenia klienta: 5 (2 reklamacje, 3 zwroty)");
    expect(customerHistoryLine(5, 12)).toBe("Wcześniejsze zgłoszenia klienta: 17 (5 reklamacji, 12 zwrotów)");
    expect(customerHistoryLine(22, 14)).toBe("Wcześniejsze zgłoszenia klienta: 36 (22 reklamacje, 14 zwrotów)");
  });
});
