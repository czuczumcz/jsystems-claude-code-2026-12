import "server-only";
import { composeFirstMessage, type PolicyRuleText } from "@/server/ai/compose-first-message";
import type { ResolvedModel } from "@/server/ai/models";
import { analyzeImage } from "@/server/ai/steps/analyze-image";
import { proposeDecision } from "@/server/ai/steps/propose-decision";
import { buildAnalysisMessage, type PipelineEvents } from "@/server/ai/stream";
import type { CaseRepository } from "@/server/db/repositories/case-repository";
import type { OrderReadRepository } from "@/server/db/repositories/order-read-repository";
import { detectInjection } from "@/server/domain/injection";
import { applyThresholds, finalize } from "@/server/domain/routing";
import { computeRules } from "@/server/domain/rules";
import { buildJevRequest, callJev, loadJevQuestions, type JevClientDeps } from "@/server/jev";
import type { KnowledgeBase } from "@/server/kb";
import type { Policies } from "@/server/policies";
import {
  ImageAnalysisSchema,
  InterpretedJevSchema,
  PIPELINE_STEPS,
  RuleResultsSchema,
  type AnalysisStatus,
  type CaseForm,
  type CaseView,
  type ErrorData,
  type FinalizedProposal,
  type ImageAnalysis,
  type InterpretedJev,
  type KbMetadata,
  type PanelData,
  type PipelineStep,
  type ProgressData,
  type ProgressState,
  type RoutingReason,
  type RuleResults,
  type StepStatus,
  type Thresholds,
} from "@/shared";
import { planRerun, type RunTrigger } from "./plan";
import { ApiException } from "../case-service/http";

// Pipeline service (ADR-002 §3.1, ADR-001 §3.6): image -> rules -> jev -> agent -> finalize, every step stored in
// `case_steps`, every external failure degraded to a human-routed case instead of an aborted run (AC-45).

export interface PipelineDeps {
  cases: CaseRepository;
  orders: Pick<OrderReadRepository, "getOrderSnapshot" | "getCustomerHistory">;
  kb: Pick<KnowledgeBase, "getCard">;
  policies: Policies;
  kbMetadata: KbMetadata;
  thresholds: Thresholds;
  /** Pinned Jev model ID (the returned snapshot is stored separately). */
  jevModel: string;
  /** `fetch`, `sleep` and the Jev client config (timeouts, retries); tests inject all three. */
  jev: JevClientDeps;
  timeouts: { imageMs: number; agentMs: number };
  retries: { imageInvalid: number; agentInvalid: number };
  models: { vision(): ResolvedModel; agent(): ResolvedModel };
  /** Bytes of the stored (compressed JPEG) case image. */
  readImage(caseId: string): Promise<Uint8Array>;
  promptsDir?: string;
  jevQuestionsFile?: string;
  now?: () => Date;
}

export interface PipelineOverrides {
  /** Replaces the image step (headless eval, ADR-005 §5.3): the step is stored as `skipped` with this output. */
  imageAnalysis?: ImageAnalysis;
  /** Replaces the case's own business date in the rules step. */
  businessDate?: string;
}

export interface PipelineOptions {
  trigger: RunTrigger;
  /** Absent in headless runs. */
  writer?: PipelineEvents;
  deps: PipelineDeps;
  overrides?: PipelineOverrides;
}

export interface PipelineResult {
  status: AnalysisStatus;
  /** Steps executed by this run, in pipeline order. */
  rerun: PipelineStep[];
  proposal: FinalizedProposal | null;
  /** The composed first message (null when the agent step failed). */
  text: string | null;
  error: ErrorData | null;
}

const CASE_LOCKED_MESSAGE = "Sprawa jest zamknięta — decyzja końcowa została już zapisana.";
export const AGENT_FAILED_MESSAGE = "Nie udało się przygotować propozycji decyzji. Spróbuj ponownie lub zdecyduj ręcznie.";
const RULES_FAILED_MESSAGE = "Nie udało się obliczyć reguł dla tej sprawy. Spróbuj ponownie.";
const PIPELINE_FAILED_MESSAGE = "Wystąpił nieoczekiwany błąd podczas analizy. Spróbuj ponownie.";

// --- claim ---------------------------------------------------------------------------------------------------

/**
 * Atomically moves the case to `running` (`pending` for analyze; `done_with_failures` or `failed` for retry).
 * Throws 404 for an unknown case and 409 when the case is locked, already running or in the wrong state, so a
 * double trigger cannot start the pipeline twice.
 */
export function claimRun(cases: CaseRepository, caseId: string, trigger: RunTrigger): void {
  const view = /^[A-Za-z0-9_-]+$/.test(caseId) ? cases.getCaseView(caseId) : null;
  if (!view) throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");
  if (view.finalDecision) throw new ApiException(409, "CASE_LOCKED", CASE_LOCKED_MESSAGE);
  const from: AnalysisStatus[] = trigger === "analyze" ? ["pending"] : ["done_with_failures", "failed"];
  if (cases.claimAnalysis(caseId, from)) return;
  switch (view.analysisStatus) {
    case "running":
      throw new ApiException(409, "ANALYSIS_IN_PROGRESS", "Analiza tej sprawy już trwa.");
    case "pending":
      throw new ApiException(409, "ANALYSIS_NOT_STARTED", "Analiza tej sprawy jeszcze się nie rozpoczęła. Uruchom ją, zamiast ponawiać.");
    default:
      throw new ApiException(
        409,
        "ANALYSIS_STATE",
        trigger === "analyze" ? "Ta sprawa została już przeanalizowana." : "Nie ma nieudanych kroków do ponowienia.",
      );
  }
}

/** Claims the case, then runs the pipeline. Rejects with `ApiException` (404/409) when the claim fails. */
export async function runPipeline(caseId: string, options: PipelineOptions): Promise<PipelineResult> {
  claimRun(options.deps.cases, caseId, options.trigger);
  return executePipeline(caseId, options);
}

// --- run -----------------------------------------------------------------------------------------------------

type Availability = "ok" | "skipped" | "failed" | "pending";

const toProgress = (a: Availability): ProgressState => (a === "ok" || a === "skipped" ? "done" : a === "failed" ? "unavailable" : "waiting");
const toPanelStep = (a: Availability) => (a === "failed" ? ("unavailable" as const) : a);

interface RunState {
  availability: Record<PipelineStep, Availability>;
  image: ImageAnalysis | null;
  rules: RuleResults | null;
  jev: InterpretedJev | null;
}

/** Stored output of a step, but only when it still parses; an unreadable output counts as a missing step. */
function restore(view: CaseView): RunState {
  const state: RunState = {
    availability: { image: "pending", rules: "pending", jev: "pending", agent: "pending" },
    image: null,
    rules: null,
    jev: null,
  };
  for (const s of view.steps) {
    let availability: Availability = s.status;
    if (s.status !== "failed") {
      if (s.step === "image") {
        const p = ImageAnalysisSchema.safeParse(s.output);
        if (p.success) state.image = p.data;
        else availability = "failed";
      } else if (s.step === "rules") {
        const p = RuleResultsSchema.safeParse(s.output);
        if (p.success) state.rules = p.data;
        else availability = "failed";
      } else if (s.step === "jev") {
        const out = s.output as { interpreted?: unknown } | null;
        const p = InterpretedJevSchema.safeParse(out?.interpreted);
        if (p.success) state.jev = p.data;
        else availability = "failed";
      }
    }
    state.availability[s.step] = availability;
  }
  return state;
}

const progressOf = (state: RunState): ProgressData => ({
  steps: {
    image: toProgress(state.availability.image),
    rules: toProgress(state.availability.rules),
    jev: toProgress(state.availability.jev),
    agent: toProgress(state.availability.agent),
  },
});

function errorFields(err: unknown, fallbackCode: string): { code: string; message: string } {
  const e = err as { code?: unknown; message?: unknown } | null;
  return {
    code: typeof e?.code === "string" ? e.code : fallbackCode,
    message: typeof e?.message === "string" ? e.message : String(err),
  };
}

function caseInputOf(view: CaseView): CaseForm {
  const f = view.form;
  return {
    caseType: f.caseType,
    orderId: f.orderId ?? undefined,
    productId: f.productId ?? undefined,
    category: f.category,
    modelName: f.modelName,
    purchaseDate: f.formPurchaseDate,
    reasonCategory: f.reasonCategory,
    description: f.description,
  };
}

function policyRulesOf(policies: Policies): Map<string, PolicyRuleText> {
  const map = new Map<string, PolicyRuleText>();
  for (const r of [...policies.returns.rules, ...policies.complaints.rules]) map.set(r.id, { title: r.title, text: r.text });
  return map;
}

function fallbackReasons(state: RunState): RoutingReason[] {
  const reasons: RoutingReason[] = [{ code: "AGENT_UNAVAILABLE", messagePl: "Propozycja agenta niedostępna", policyId: null }];
  if (state.availability.image === "failed") reasons.push({ code: "IMAGE_UNAVAILABLE", messagePl: "Analiza zdjęcia niedostępna", policyId: null });
  if (state.availability.jev === "failed") reasons.push({ code: "JEV_UNAVAILABLE", messagePl: "Model Jev niedostępny", policyId: null });
  if (state.jev) reasons.push(...state.jev.lowConfidenceReasons);
  return reasons;
}

function panelOf(state: RunState, warnings: CaseView["warnings"], proposal: FinalizedProposal | null): PanelData {
  const agentFailed = state.availability.agent === "failed";
  return {
    ruleResults: state.rules,
    jev: state.jev,
    imageAnalysis: state.image,
    steps: {
      image: toPanelStep(state.availability.image),
      jev: toPanelStep(state.availability.jev),
      agent: toPanelStep(state.availability.agent),
    },
    routing: proposal ? proposal.routing : agentFailed ? "human" : null,
    routingReasons: proposal ? proposal.routingReasons : agentFailed ? fallbackReasons(state) : [],
    proposal,
    warnings,
  };
}

/** Runs the pipeline for an already claimed case (the route claims before it opens the stream). */
export async function executePipeline(caseId: string, options: PipelineOptions): Promise<PipelineResult> {
  const { deps, writer, overrides } = options;
  const clock = deps.now ?? (() => new Date());
  const view = deps.cases.getCaseView(caseId);
  if (!view) throw new ApiException(404, "CASE_NOT_FOUND", "Nie znaleziono sprawy");

  const state = restore(view);
  const effective = PIPELINE_STEPS.map((step) => ({ step, status: stepStatus(state.availability[step]) }));
  const rerun = planRerun(options.trigger, effective);
  for (const step of rerun) state.availability[step] = "pending";
  const will = (step: PipelineStep) => rerun.includes(step);

  const caseInput = caseInputOf(view);
  const warnings = view.warnings;
  const emit = () => writer?.progress(progressOf(state));
  const mark = (step: PipelineStep, availability: Availability | "running") => {
    if (availability === "running") {
      // `running` is a progress-only state; availability stays pending until the step finishes.
      writer?.progress({ steps: { ...progressOf(state).steps, [step]: "running" } });
      return;
    }
    state.availability[step] = availability;
    emit();
  };

  try {
    emit();

    // --- image -------------------------------------------------------------------------------------------
    if (will("image")) {
      const startedAt = clock();
      if (overrides?.imageAnalysis) {
        state.image = overrides.imageAnalysis;
        deps.cases.saveStep({
          caseId,
          step: "image",
          status: "skipped",
          startedAt: startedAt.toISOString(),
          finishedAt: startedAt.toISOString(),
          output: overrides.imageAnalysis,
        });
        mark("image", "skipped");
      } else {
        mark("image", "running");
        let modelId: string | null = null;
        try {
          const bytes = await deps.readImage(caseId);
          const resolved = deps.models.vision();
          modelId = resolved.modelId;
          const res = await analyzeImage({
            caseType: caseInput.caseType,
            image: { bytes, mediaType: "image/jpeg" },
            deps: {
              model: resolved.model,
              timeoutMs: deps.timeouts.imageMs,
              maxInvalidRetries: deps.retries.imageInvalid,
              ...(deps.promptsDir ? { promptsDir: deps.promptsDir } : {}),
            },
          });
          const finishedAt = clock();
          state.image = res.analysis;
          deps.cases.saveStep({
            caseId,
            step: "image",
            status: "ok",
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
            modelId,
            promptVersion: res.promptVersion,
            request: { caseType: caseInput.caseType, mediaType: "image/jpeg", imageBytes: bytes.byteLength },
            output: res.analysis,
            usage: { ...res.usage, costUsd: res.costUsd, attempts: res.attempts, latencyMs: finishedAt.getTime() - startedAt.getTime() },
          });
          mark("image", "ok");
        } catch (err) {
          const finishedAt = clock();
          const f = errorFields(err, "IMAGE_ANALYSIS_FAILED");
          state.image = null;
          deps.cases.saveStep({
            caseId,
            step: "image",
            status: "failed",
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
            modelId,
            errorCode: f.code,
            errorMessage: f.message,
            usage: { latencyMs: finishedAt.getTime() - startedAt.getTime() },
          });
          mark("image", "failed");
        }
      }
    }

    // --- rules -------------------------------------------------------------------------------------------
    if (will("rules")) {
      mark("rules", "running");
      const startedAt = clock();
      try {
        const order = view.form.orderId !== null ? deps.orders.getOrderSnapshot(view.form.orderId) : null;
        const history =
          view.form.customerId !== null
            ? deps.orders.getCustomerHistory(view.form.customerId, { excludeCaseId: caseId })
            : { priorComplaints: 0, priorReturns: 0, reasonCategories: [] as string[] };
        const card = view.form.productId !== null ? (deps.kb.getCard(view.form.productId) ?? null) : null;
        state.rules = computeRules(
          {
            caseType: caseInput.caseType,
            reasonCategory: caseInput.reasonCategory,
            category: caseInput.category,
            modelName: caseInput.modelName,
            formPurchaseDate: caseInput.purchaseDate,
            productId: view.form.productId,
            orderGiven: view.form.orderId !== null,
            customerHistory: {
              priorComplaints: history.priorComplaints,
              priorReturns: history.priorReturns,
              reasonCategories: [...history.reasonCategories],
            },
          },
          order,
          card,
          deps.kbMetadata,
          overrides?.businessDate ?? view.businessDate,
        );
        deps.cases.saveStep({
          caseId,
          step: "rules",
          status: "ok",
          startedAt: startedAt.toISOString(),
          finishedAt: clock().toISOString(),
          output: state.rules,
        });
        mark("rules", "ok");
      } catch (err) {
        // A code exception here is a bug: fail the run (ADR-002 §3.1).
        const f = errorFields(err, "RULES_FAILED");
        deps.cases.saveStep({
          caseId,
          step: "rules",
          status: "failed",
          startedAt: startedAt.toISOString(),
          finishedAt: clock().toISOString(),
          errorCode: f.code,
          errorMessage: f.message,
        });
        mark("rules", "failed");
        return await finishFailed(RULES_FAILED_MESSAGE, "RULES_FAILED");
      }
    }
    const rules = state.rules;
    if (!rules) return await finishFailed(RULES_FAILED_MESSAGE, "RULES_FAILED");

    // --- jev ---------------------------------------------------------------------------------------------
    if (will("jev")) {
      mark("jev", "running");
      const startedAt = clock();
      let request: unknown = null;
      let promptVersion: string | null = null;
      try {
        promptVersion = loadJevQuestions(deps.jevQuestionsFile).version;
        request = buildJevRequest({
          ruleResults: rules,
          imageAnalysis: state.image,
          caseInput: {
            caseType: caseInput.caseType,
            reasonCategory: caseInput.reasonCategory,
            description: caseInput.description,
            productName: caseInput.modelName,
            category: caseInput.category,
          },
          model: deps.jevModel,
          ...(deps.jevQuestionsFile ? { questionsFile: deps.jevQuestionsFile } : {}),
        });
        const res = await callJev(request as Parameters<typeof callJev>[0], deps.jev);
        const interpreted = applyThresholds(res.answers, deps.thresholds, rules, res.model);
        state.jev = interpreted;
        deps.cases.saveStep({
          caseId,
          step: "jev",
          status: "ok",
          startedAt: startedAt.toISOString(),
          finishedAt: clock().toISOString(),
          modelId: deps.jevModel,
          modelSnapshot: res.model,
          promptVersion,
          request: res.requestBody,
          // `interpreted` carries the thresholds that were applied (TAC-002-05); `thresholds` repeats them for the eval tuner.
          output: { answers: res.answers, interpreted, thresholds: deps.thresholds, model: res.model },
          usage: { costUsd: res.costUsd, latencyMs: res.latencyMs },
        });
        mark("jev", "ok");
      } catch (err) {
        const f = errorFields(err, "JEV_ERROR");
        const details = err as { requestBody?: unknown; responseBody?: unknown; latencyMs?: number; attempts?: number };
        state.jev = null;
        deps.cases.saveStep({
          caseId,
          step: "jev",
          status: "failed",
          startedAt: startedAt.toISOString(),
          finishedAt: clock().toISOString(),
          modelId: deps.jevModel,
          promptVersion,
          request: details.requestBody ?? request,
          output: details.responseBody === undefined ? null : { responseBody: details.responseBody },
          errorCode: f.code,
          errorMessage: f.message,
          usage: { latencyMs: details.latencyMs ?? clock().getTime() - startedAt.getTime(), attempts: details.attempts ?? null, thresholds: deps.thresholds },
        });
        mark("jev", "failed");
      }
    }

    // --- agent + finalize --------------------------------------------------------------------------------
    mark("agent", "running");
    const agentStartedAt = clock();
    let proposal: FinalizedProposal | null = null;
    let agentError: ErrorData | null = null;
    let agentModelId: string | null = null;
    try {
      const resolved = deps.models.agent();
      agentModelId = resolved.modelId;
      const card = view.form.productId !== null ? (deps.kb.getCard(view.form.productId) ?? null) : null;
      const res = await proposeDecision({
        caseInput,
        ruleResults: rules,
        imageAnalysis: state.image,
        jev: state.jev,
        card,
        policies: deps.policies,
        deps: {
          model: resolved.model,
          timeoutMs: deps.timeouts.agentMs,
          maxInvalidRetries: deps.retries.agentInvalid,
          ...(resolved.providerOptions ? { providerOptions: resolved.providerOptions } : {}),
          ...(deps.promptsDir ? { promptsDir: deps.promptsDir } : {}),
        },
      });
      const finishedAt = clock();
      const previous = deps.cases.getCurrentProposal(caseId);
      const finalized = finalize(res.proposal, rules, state.jev, {
        imageUnavailable: state.availability.image === "failed",
        injectionSuspected: detectInjection(caseInput.description, state.image?.visibleText ?? "").suspected,
        source: "pipeline",
        sequence: (previous?.proposal.sequence ?? 0) + 1,
      });
      deps.cases.saveStep({
        caseId,
        step: "agent",
        status: "ok",
        startedAt: agentStartedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        modelId: agentModelId,
        promptVersion: res.promptVersion,
        request: { caseType: caseInput.caseType, policyVersion: deps.policies.forCaseType(caseInput.caseType).version },
        output: res.proposal,
        usage: { ...res.usage, costUsd: res.costUsd, attempts: res.attempts, latencyMs: finishedAt.getTime() - agentStartedAt.getTime() },
      });
      // `saveProposal` assigns the real sequence and source; the finalized values above are only its input.
      const saved = deps.cases.saveProposal(caseId, finalized, "pipeline");
      proposal = { ...finalized, sequence: saved.sequence };
      mark("agent", "ok");
    } catch (err) {
      const finishedAt = clock();
      const f = errorFields(err, "PROPOSAL_FAILED");
      deps.cases.saveStep({
        caseId,
        step: "agent",
        status: "failed",
        startedAt: agentStartedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        modelId: agentModelId,
        errorCode: f.code,
        errorMessage: f.message,
        usage: { latencyMs: finishedAt.getTime() - agentStartedAt.getTime() },
      });
      agentError = { code: "PROPOSAL_FAILED", messagePl: AGENT_FAILED_MESSAGE };
      mark("agent", "failed");
    }

    // --- persist, then stream the result ----------------------------------------------------------------
    const text = proposal
      ? composeFirstMessage({
          finalized: proposal,
          ruleResults: rules,
          imageAnalysis: state.image,
          policyRules: policyRulesOf(deps.policies),
          jevUnavailable: state.availability.jev === "failed",
        })
      : null;
    const panel = panelOf(state, warnings, proposal);
    const status: AnalysisStatus = agentError
      ? "failed"
      : state.availability.image === "failed" || state.availability.jev === "failed"
        ? "done_with_failures"
        : "done";
    // Persisted before streaming, so a client that disconnects mid-stream loses nothing.
    deps.cases.appendMessages(caseId, [buildAnalysisMessage({ caseId, progress: progressOf(state), panel, text, error: agentError })]);
    deps.cases.setAnalysisStatus(caseId, status);

    writer?.panel(panel);
    if (text !== null) writer?.text(text);
    if (agentError) writer?.error(agentError);
    return { status, rerun, proposal, text, error: agentError };
  } catch (err) {
    // Unexpected (database, programming) error: never leave the case `running`.
    console.error("[pipeline] unexpected error", err);
    try {
      deps.cases.setAnalysisStatus(caseId, "failed");
    } catch {
      // the original error matters more
    }
    if (!writer) throw err;
    const error: ErrorData = { code: "PIPELINE_ERROR", messagePl: PIPELINE_FAILED_MESSAGE };
    writer.error(error);
    return { status: "failed", rerun, proposal: null, text: null, error };
  }

  /** Rules failed: store what exists, tell the client, mark the case failed. */
  async function finishFailed(messagePl: string, code: string): Promise<PipelineResult> {
    const error: ErrorData = { code, messagePl };
    const panel = panelOf(state, warnings, null);
    deps.cases.appendMessages(caseId, [buildAnalysisMessage({ caseId, progress: progressOf(state), panel, text: null, error })]);
    deps.cases.setAnalysisStatus(caseId, "failed");
    writer?.panel(panel);
    writer?.error(error);
    return { status: "failed", rerun, proposal: null, text: null, error };
  }
}

function stepStatus(a: Availability): StepStatus {
  // `pending` (never ran) is reported as failed so the plan reruns it.
  return a === "ok" ? "ok" : a === "skipped" ? "skipped" : "failed";
}
