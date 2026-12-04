"use client";

import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { formatMismatch } from "@/components/form/mismatch";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import {
  INJECTION_NOTE,
  PENDING_FINAL_DECISION,
  caseTypeLabel,
  categoryLabel,
  decisionLabel,
  decisionSourceLabel,
  orderStatusLabel,
  reasonLabel,
  routingLabel,
  type CaseFormData,
  type FinalDecision,
  type ImageAnalysis,
  type InterpretedJudgment,
  type PanelData,
  type RuleResults,
} from "@/shared";
import { cn } from "cn";

const UNAVAILABLE = "Niedostępne";

const YES_NO: Record<string, string> = { yes: "Tak", no: "Nie", uncertain: "Niepewne", cannot_judge: "Nie można ocenić" };
const CAUSE: Record<ImageAnalysis["likelyCause"], string> = {
  manufacturing_or_wear: "Wada produkcyjna lub zużycie",
  external_force: "Działanie siły zewnętrznej",
  liquid: "Zalanie",
  user_handling: "Niewłaściwe użytkowanie",
  unknown: "Nieznana",
};
const NEXT_STEP: Record<string, string> = {
  send_to_human: "Przekaż człowiekowi",
  ask_customer: "Zapytaj klienta",
  decide_automatically: "Decyzja automatyczna",
};
const QUESTION: Record<InterpretedJudgment["question"], string> = {
  known_issue_match: "Zgodność ze znanym problemem",
  user_caused_damage: "Uszkodzenie z winy użytkownika",
  recommended_decision: "Rekomendowana decyzja",
  next_step: "Następny krok",
};

const pct = (p: number) => `${Math.round(p * 100)}%`;

function judgmentValue(j: InterpretedJudgment): string {
  if (j.value === "refusal") return "Odmowa modelu";
  if (j.question === "recommended_decision") return decisionLabel(j.value);
  if (j.question === "next_step") return NEXT_STEP[j.value] ?? j.value;
  return YES_NO[j.value] ?? j.value;
}

type Status = "pass" | "fail" | "na";
interface RuleRow {
  label: string;
  value?: string;
  status: Status;
}

const STATUS_TEXT: Record<Status, string> = { pass: "Spełnione", fail: "Niespełnione", na: "Nie dotyczy" };

/** Rule results as pass / fail / n.a. rows (AC-38). Values come from the rule engine; nothing is recomputed here. */
function ruleRows(r: RuleResults): RuleRow[] {
  const rows: RuleRow[] = [];
  rows.push({
    label: "Zamówienie",
    value: r.orderFound === "yes" ? "znalezione" : r.orderFound === "no" ? "nie znaleziono" : "nie podano",
    status: r.orderFound === "yes" ? "pass" : r.orderFound === "no" ? "fail" : "na",
  });
  rows.push({
    label: "Status zamówienia",
    value: r.orderStatus === "n_a" ? undefined : orderStatusLabel(r.orderStatus),
    status: r.orderStatus === "completed" ? "pass" : r.orderStatus === "n_a" ? "na" : "fail",
  });
  rows.push({ label: "Produkt w zamówieniu", status: r.productInOrder === "yes" ? "pass" : r.productInOrder === "no" ? "fail" : "na" });
  rows.push({ label: "Dni od zakupu", value: String(r.daysSincePurchase), status: "na" });
  rows.push({
    label: "Okno zwrotu",
    value: r.returnWindow === "open" ? "otwarte" : r.returnWindow === "closed" ? "zamknięte" : undefined,
    status: r.returnWindow === "open" ? "pass" : r.returnWindow === "closed" ? "fail" : "na",
  });
  rows.push({
    label: "Gwarancja",
    value: `do ${r.warrantyEndDate}`,
    status: r.warranty === "active" ? "pass" : "fail",
  });
  rows.push({
    label: "Znany problem w karcie produktu",
    value: r.knownIssueListed ? (r.knownIssueVerdict === "qualifies" ? "kwalifikuje" : r.knownIssueVerdict === "excludes" ? "wyklucza" : "wymieniony") : "brak",
    status: r.knownIssueVerdict === "qualifies" ? "pass" : r.knownIssueVerdict === "excludes" ? "fail" : "na",
  });
  rows.push({
    label: "Zakup w okresie znanego problemu",
    value: r.purchaseInKnownIssueWindow === "inside" ? "tak" : r.purchaseInKnownIssueWindow === "outside" ? "nie" : undefined,
    status: r.purchaseInKnownIssueWindow === "inside" ? "pass" : r.purchaseInKnownIssueWindow === "outside" ? "fail" : "na",
  });
  if (r.hardRules.length === 0) rows.push({ label: "Reguły twarde", value: "brak naruszeń", status: "pass" });
  for (const hit of r.hardRules) rows.push({ label: "Reguła twarda", value: hit.messagePl, status: "fail" });
  return rows;
}

const STATUS_ICON: Record<Status, ReactNode> = {
  pass: <CheckIcon className="size-4 text-dark" aria-hidden />,
  fail: <XIcon className="size-4 text-primary" aria-hidden />,
  na: <MinusIcon className="size-4 text-text-secondary" aria-hidden />,
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2 border-b border-border pb-4 last:border-b-0 last:pb-0">
      <h3 className="text-base font-semibold text-heading">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="min-w-0 text-right font-medium wrap-break-word">{children}</dd>
    </div>
  );
}

function JudgmentRow({ j }: { j: InterpretedJudgment }) {
  const below = !j.meetsThreshold;
  return (
    <li
      data-below-threshold={below ? "true" : "false"}
      className={cn("space-y-1 rounded-lg px-2 py-1.5", below ? "bg-background-peach-light ring-1 ring-background-peach" : "bg-background-light")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-text-secondary">{QUESTION[j.question]}</span>
        <span className="font-semibold">{judgmentValue(j)}</span>
      </div>
      {j.probability !== null ? (
        <>
          <div className="flex items-center gap-2 text-xs">
            <div className="relative h-2 flex-1 rounded-full bg-border" role="img" aria-label={`Prawdopodobieństwo ${pct(j.probability)}, próg ${pct(j.threshold)}`}>
              <div className={cn("absolute inset-y-0 left-0 rounded-full", below ? "bg-brand-accent" : "bg-dark")} style={{ width: pct(j.probability) }} />
              <div className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-foreground" style={{ left: pct(j.threshold) }} />
            </div>
            <span className="w-10 text-right font-semibold tabular-nums">{pct(j.probability)}</span>
          </div>
          <p className="text-xs text-text-secondary">
            próg {pct(j.threshold)}
            {below ? " · poniżej progu" : ""}
            {!j.usedForRouting ? " · nie wpływa na routing" : ""}
          </p>
        </>
      ) : (
        <p className="text-xs text-text-secondary">brak prawdopodobieństwa · próg {pct(j.threshold)}</p>
      )}
    </li>
  );
}

function ImageSection({ caseId, analysis }: { caseId: string; analysis: ImageAnalysis | null }) {
  const src = `/api/cases/${caseId}/image`;
  return (
    <Section title="Zdjęcie">
      <Dialog>
        <DialogTrigger
          render={<button type="button" className="block w-full overflow-hidden rounded-lg border border-border bg-background-light focus-visible:ring-3 focus-visible:ring-ring/50" aria-label="Powiększ zdjęcie" />}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- stored case image served by an API route */}
          <img src={src} alt="Zdjęcie dołączone do sprawy" className="h-40 w-full object-contain" />
        </DialogTrigger>
        <DialogContent showCloseButton={false} className="sm:max-w-3xl">
          <DialogTitle>Zdjęcie dołączone do sprawy</DialogTitle>
          {/* eslint-disable-next-line @next/next/no-img-element -- stored case image served by an API route */}
          <img src={src} alt="Zdjęcie dołączone do sprawy (powiększenie)" className="max-h-[70vh] w-full rounded-lg object-contain" />
          <DialogFooter>
            <DialogClose render={<Button variant="brand-secondary" />}>Zamknij</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {analysis ? (
        <>
          <p className="leading-relaxed">{analysis.summaryPl}</p>
          <dl className="space-y-0.5 text-sm">
            <Row label="Widoczne uszkodzenie">{YES_NO[analysis.damageVisible]}</Row>
            {analysis.damageType ? <Row label="Rodzaj uszkodzenia">{analysis.damageType}</Row> : null}
            {analysis.damageLocation ? <Row label="Miejsce uszkodzenia">{analysis.damageLocation}</Row> : null}
            <Row label="Prawdopodobna przyczyna">{CAUSE[analysis.likelyCause]}</Row>
            <Row label="Ślady użytkowania">{YES_NO[analysis.signsOfUse]}</Row>
            <Row label="Kompletność">{YES_NO[analysis.appearsComplete]}</Row>
            <Row label="Oryginalne opakowanie">{YES_NO[analysis.originalPackagingVisible]}</Row>
            <Row label="Do sprzedaży jako nowy">{YES_NO[analysis.resellableAsNew]}</Row>
          </dl>
          {analysis.uncertaintyNote ? <p className="text-xs text-text-secondary">{analysis.uncertaintyNote}</p> : null}
        </>
      ) : (
        <p className="text-text-secondary">{UNAVAILABLE}</p>
      )}
    </Section>
  );
}

export interface SidePanelProps {
  caseId: string;
  panel: PanelData;
  form: CaseFormData;
  finalDecision: FinalDecision | null;
}

/** Side panel in PRD §9.2 order: Decyzja, Reguły, Model Jev, Routing, Zdjęcie, Ostrzeżenia, Dane sprawy. */
export function SidePanel({ caseId, panel, form, finalDecision }: SidePanelProps) {
  const proposal = panel.proposal;
  const routing = panel.routing ?? proposal?.routing ?? null;
  const routingReasons = panel.routingReasons.length > 0 ? panel.routingReasons : (proposal?.routingReasons ?? []);
  const mismatches = panel.ruleResults?.mismatches ?? [];
  const warnings: string[] = [
    ...mismatches.map(formatMismatch),
    ...panel.warnings.map((w) => w.messagePl),
    ...(proposal?.injectionSuspected ? [INJECTION_NOTE] : []),
  ];
  const conflicts = proposal?.conflicts ?? [];

  return (
    <aside aria-label="Panel sprawy" className="space-y-4 text-sm">
      <Section title="Decyzja">
        <dl className="space-y-0.5">
          <Row label="Propozycja">{proposal ? <span>{decisionLabel(proposal.decision)}</span> : <span className="text-text-secondary">Brak propozycji</span>}</Row>
          {proposal?.source === "chat" ? (
            <Row label="Zmiana">
              <span className="rounded-full bg-background-mint px-2 py-0.5 text-xs font-semibold text-dark">Zmieniono w czacie</span>
            </Row>
          ) : null}
          {proposal && proposal.citedRuleIds.length > 0 ? <Row label="Przywołane reguły">{proposal.citedRuleIds.join(", ")}</Row> : null}
          <Row label="Decyzja końcowa">
            {finalDecision ? <span>{decisionLabel(finalDecision.finalDecision)}</span> : <span className="text-text-secondary">{PENDING_FINAL_DECISION}</span>}
          </Row>
          {finalDecision ? <Row label="Źródło">{decisionSourceLabel(finalDecision.decisionSource)}</Row> : null}
          {finalDecision?.overrideReason ? <Row label="Powód">{finalDecision.overrideReason}</Row> : null}
        </dl>
        {proposal?.hardRuleOverride || conflicts.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-text-secondary">
            {conflicts.map((c) => (
              <li key={c.code}>{c.messagePl}</li>
            ))}
          </ul>
        ) : null}
      </Section>

      <Section title="Reguły">
        {panel.ruleResults ? (
          <ul className="space-y-1">
            {ruleRows(panel.ruleResults).map((row, i) => (
              <li key={`${row.label}-${i}`} data-status={row.status} className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0">
                  {STATUS_ICON[row.status]}
                  <span className="sr-only">{STATUS_TEXT[row.status]}</span>
                </span>
                <span className="min-w-0 wrap-break-word">{row.value !== undefined ? `${row.label}: ${row.value}` : row.label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-text-secondary">{UNAVAILABLE}</p>
        )}
      </Section>

      <Section title="Model Jev">
        {panel.jev ? (
          <ul className="space-y-2">
            {panel.jev.judgments.map((j) => (
              <JudgmentRow key={j.question} j={j} />
            ))}
          </ul>
        ) : (
          <p className="text-text-secondary">{UNAVAILABLE}</p>
        )}
      </Section>

      <Section title="Routing">
        {routing ? (
          <>
            <p className="font-semibold">{routingLabel(routing)}</p>
            {routingReasons.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-5 text-text-secondary">
                {routingReasons.map((r) => (
                  <li key={r.code}>{r.messagePl}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-text-secondary">{UNAVAILABLE}</p>
        )}
      </Section>

      <ImageSection caseId={caseId} analysis={panel.imageAnalysis} />

      <Section title="Ostrzeżenia">
        {warnings.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-5 text-primary">
            {warnings.map((w, i) => (
              <li key={`${w}-${i}`}>{w}</li>
            ))}
          </ul>
        ) : (
          <p className="text-text-secondary">Brak ostrzeżeń</p>
        )}
      </Section>

      <Section title="Dane sprawy">
        <dl className="space-y-0.5">
          <Row label="Typ sprawy">{caseTypeLabel(form.caseType)}</Row>
          {form.orderId !== null ? <Row label="Zamówienie">{form.orderId}</Row> : null}
          <Row label="Kategoria">{categoryLabel(form.category)}</Row>
          <Row label="Model">{form.modelName}</Row>
          <Row label="Data zakupu">{form.effectivePurchaseDate}</Row>
          <Row label="Przyczyna">{reasonLabel(form.reasonCategory)}</Row>
          {form.description ? <Row label="Opis">{form.description}</Row> : null}
        </dl>
      </Section>
    </aside>
  );
}
