import type {
  AnalysisStatus,
  CaseType,
  Category,
  Decision,
  DecisionSource,
  OrderStatus,
  PipelineStep,
  ProgressState,
  ReasonCategory,
  Routing,
} from "./enums";

// Polish UI labels (AC-57). English enum values must never reach the UI (TAC-004-02).

export const CASE_TYPE_LABELS: Record<CaseType, string> = { complaint: "Reklamacja", return: "Zwrot" };

export const CATEGORY_LABELS: Record<Category, string> = {
  laptop: "Laptop",
  monitor: "Monitor",
  router: "Router",
  smartphone: "Smartfon",
  headphones: "Słuchawki",
  smartwatch: "Smartwatch",
  tablet: "Tablet",
};

export const REASON_LABELS: Record<ReasonCategory, string> = {
  "battery issue": "Problem z baterią",
  "connectivity issues": "Problemy z łącznością",
  "damaged in transport": "Uszkodzenie w transporcie",
  "manufacturing defect": "Wada fabryczna",
  "performance issues": "Problemy z wydajnością",
  "screen defect": "Wada ekranu",
  "changed mind": "Zmiana decyzji",
  "does not meet expectations": "Nie spełnia oczekiwań",
  "wrong item delivered": "Dostarczono niewłaściwy towar",
};

export const DECISION_LABELS: Record<Decision, string> = {
  accept: "Uznany",
  reject: "Odrzucony",
  partial_refund: "Częściowy zwrot",
};

export const ROUTING_LABELS: Record<Routing, string> = {
  auto: "Gotowe do zatwierdzenia",
  human: "Wymaga oceny człowieka",
  ask_info: "Potrzebne dodatkowe informacje",
};

export const DECISION_SOURCE_LABELS: Record<DecisionSource, string> = { ai: "AI (zatwierdzona propozycja)", human: "człowiek" };

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  completed: "Zrealizowane",
  cancelled: "Anulowane",
  pending: "Oczekujące",
};

export const STEP_LABELS: Record<PipelineStep, string> = {
  image: "Analiza zdjęcia",
  rules: "Reguły",
  jev: "Model Jev",
  agent: "Propozycja agenta",
};

export const PROGRESS_LABELS: Record<ProgressState, string> = {
  waiting: "Oczekuje",
  running: "W toku",
  done: "Gotowe",
  unavailable: "Niedostępne",
};

export const ANALYSIS_STATUS_LABELS: Record<AnalysisStatus, string> = {
  pending: "Oczekuje na analizę",
  running: "Analiza w toku",
  done: "Przeanalizowano",
  done_with_failures: "Przeanalizowano z błędami",
  failed: "Błąd analizy",
};

export const MANDATORY_DISCLAIMER = "To jest propozycja decyzji. Decyzję końcową zatwierdza pracownik.";
export const INJECTION_NOTE = "Opis zawiera polecenia dla systemu";
export const PENDING_FINAL_DECISION = "Oczekuje";

const lookup =
  <K extends string>(map: Record<K, string>) =>
  (value: K | string): string =>
    (map as Record<string, string>)[value] ?? value;

export const caseTypeLabel = lookup(CASE_TYPE_LABELS);
export const categoryLabel = lookup(CATEGORY_LABELS);
export const reasonLabel = lookup(REASON_LABELS);
export const decisionLabel = lookup(DECISION_LABELS);
export const routingLabel = lookup(ROUTING_LABELS);
export const decisionSourceLabel = lookup(DECISION_SOURCE_LABELS);
export const orderStatusLabel = lookup(ORDER_STATUS_LABELS);
