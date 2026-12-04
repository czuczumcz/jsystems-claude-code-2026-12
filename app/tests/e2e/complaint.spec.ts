import { expect, test } from "@playwright/test";
import path from "node:path";

// Smoke version (T20; T24 extends it). Real stack, real models, NOTHING mocked (ADR-005 §6, D-005-2).
// Flow: create a complaint with an image -> analysis streams in -> confirm the proposal -> reload shows the locked case.

const IMAGE = path.resolve(__dirname, "../../../assets/example-images/laptop-2.webp");
const SHOTS = "test-results/t20";

test("complaint: create, analyse, confirm, reload locked", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  await page.goto("/cases/new");
  await page.getByRole("button", { name: "Reklamacja" }).click();
  await page.getByLabel("Kategoria sprzętu").selectOption("laptop");
  await page.getByLabel("Model").fill("Laptop Alfa 15");
  await page.getByLabel("Data zakupu").fill("2026-05-10");
  await page.getByLabel("Przyczyna").selectOption({ label: "Problem z baterią" });
  await page.getByLabel("Opis (wymagane)").fill("Bateria rozładowuje się po około dwóch godzinach pracy, a ekran ma pęknięcie w rogu.");
  await page.getByLabel("Zdjęcie", { exact: true }).setInputFiles(IMAGE);
  await page.getByRole("button", { name: "Analizuj sprawę" }).click();

  // The case screen opens at once and starts the analysis by itself.
  await page.waitForURL(/\/cases\/[\w-]+$/);
  await expect(page.getByTestId("pipeline-progress")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}-1-progress.png`, fullPage: true });

  // The first message (AC-35) ends with the mandatory disclaimer; the chat input is locked until it has streamed.
  await expect(page.getByText("To jest propozycja decyzji. Decyzję końcową zatwierdza pracownik.")).toBeVisible({ timeout: 150_000 });
  const input = page.getByLabel("Wiadomość do asystenta");
  await expect(input).toBeEnabled();
  await expect(page.getByRole("region", { name: "Model Jev" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Zdjęcie" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}-2-analysed.png`, fullPage: true });

  // Confirm the proposal (the label depends on the routing: "Zatwierdź" or "Zatwierdź mimo oznaczenia").
  await page.getByRole("button", { name: /^Zatwierdź/ }).click();
  const finalDecision = page.getByTestId("final-decision");
  await expect(finalDecision).toContainText("Decyzja końcowa:");
  await expect(finalDecision).toContainText("źródło: AI");
  await expect(input).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Zatwierdź/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Zmień decyzję" })).toHaveCount(0);

  // Reload: the same locked state (AC-48).
  await page.reload();
  await expect(page.getByTestId("final-decision")).toContainText("Decyzja końcowa:");
  await expect(page.getByLabel("Wiadomość do asystenta")).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Zatwierdź/ })).toHaveCount(0);
  await expect(page.getByText("To jest propozycja decyzji. Decyzję końcową zatwierdza pracownik.")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}-3-locked-after-reload.png`, fullPage: true });

  expect(consoleErrors, `console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
});
