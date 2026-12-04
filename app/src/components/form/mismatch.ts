import { categoryLabel, type Mismatch } from "@/shared";

export interface ItemComparable {
  category: string;
  modelName: string;
  purchaseDate: string;
}

/** Convenience warning only (ADR-004 §3.2); the server recomputes it authoritatively. */
export function computeMismatches(form: ItemComparable, order: ItemComparable): Mismatch[] {
  const result: Mismatch[] = [];
  if (form.category !== order.category) {
    result.push({ field: "category", formValue: form.category, orderValue: order.category });
  }
  if (form.modelName.trim() !== order.modelName.trim()) {
    result.push({ field: "modelName", formValue: form.modelName.trim(), orderValue: order.modelName.trim() });
  }
  if (form.purchaseDate !== order.purchaseDate) {
    result.push({ field: "purchaseDate", formValue: form.purchaseDate, orderValue: order.purchaseDate });
  }
  return result;
}

const FIELD_LABELS: Record<Mismatch["field"], string> = {
  category: "Kategoria",
  modelName: "Model",
  purchaseDate: "Data zakupu",
};

export function formatMismatch(m: Mismatch): string {
  const show = (v: string) => (m.field === "category" ? categoryLabel(v) : v);
  return `${FIELD_LABELS[m.field]}: formularz ${show(m.formValue)}, zamówienie ${show(m.orderValue)}`;
}
