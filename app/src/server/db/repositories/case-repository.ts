// CaseRepository (ADR-003 §3.5, §5): the only writer of the case tables. Writes go through the writer connection;
// the case list (which joins lab.products) reads through the reader. Rows are mapped with zod.
import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { z } from "zod";
import {
  AnalysisStatusSchema,
  CaseFormDataSchema,
  CaseListRowSchema,
  CaseTypeSchema,
  CaseViewSchema,
  DecisionSchema,
  DecisionSourceSchema,
  FinalizedProposalSchema,
  ImageAnalysisSchema,
  InterpretedJevSchema,
  PIPELINE_STEPS,
  PipelineStepSchema,
  ReasonCategorySchema,
  RoutingSchema,
  RuleResultsSchema,
  StoredMessageSchema,
  WarningSchema,
  type AnalysisStatus,
  type CaseFormData,
  type CaseListResponse,
  type CaseView,
  type Decision,
  type DecisionSource,
  type FinalDecision,
  type FinalizedProposal,
  type PipelineStep,
  type StepRecord,
  type StepStatus,
  type StoredMessage,
  type Warning,
} from "@/shared";
import { getConfig } from "@/server/config";
import { getReaderFor } from "../reader-connection";
import { openReader } from "../connections";
import { openWriter, runInTransaction } from "../writer-connection";

export type CaseRepositoryErrorCode = "CASE_LOCKED" | "CASE_NOT_FOUND" | "INVALID_DECISION";

export class CaseRepositoryError extends Error {
  readonly code: CaseRepositoryErrorCode;
  constructor(code: CaseRepositoryErrorCode, message: string) {
    super(message);
    this.name = "CaseRepositoryError";
    this.code = code;
  }
}

export interface NewCaseInput {
  /** Optional: the caller needs the id before insert to name `uploads/{id}.jpg`. Generated when omitted. */
  id?: string;
  /** Client UUID; idempotency key (AC-12). */
  submissionId: string;
  businessDate: string;
  form: CaseFormData;
  image: { path: string; sha256: string; originalType: string; originalBytes: number; width: number; height: number; bytes: number };
  warnings?: Warning[];
  /** Test hook; defaults to now. */
  createdAt?: string;
}

export interface SaveStepInput {
  caseId: string;
  step: PipelineStep;
  status: StepStatus;
  startedAt: string;
  finishedAt: string | null;
  modelId?: string | null;
  modelSnapshot?: string | null;
  promptVersion?: string | null;
  request?: unknown;
  output?: unknown;
  errorCode?: string | null;
  errorMessage?: string | null;
  usage?: unknown;
}

export type NewProposal = Omit<FinalizedProposal, "sequence" | "source">;

export interface SaveFinalDecisionInput {
  finalDecision: Decision;
  decisionSource: DecisionSource;
  /** Required (>= 10 characters after trim) when `decisionSource` is `human`. */
  overrideReason?: string | null;
  proposalId?: number | null;
}

const MIN_OVERRIDE_REASON = 10;

const nowIso = () => new Date().toISOString();
const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));
const parseJson = (s: string | null): unknown => (s === null ? null : JSON.parse(s));
const plain = <T extends object>(row: T): T => ({ ...row });

// --- row schemas ---------------------------------------------------------------------------------------------

const CaseRowSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  business_date: z.string(),
  case_type: CaseTypeSchema,
  order_id: z.number().int().nullable(),
  customer_id: z.number().int().nullable(),
  product_id: z.number().int().nullable(),
  category: z.string(),
  model_name: z.string(),
  form_purchase_date: z.string(),
  effective_purchase_date: z.string(),
  reason_category: ReasonCategorySchema,
  description: z.string(),
  image_original_type: z.string(),
  image_width: z.number().int(),
  image_height: z.number().int(),
  image_bytes: z.number().int(),
  analysis_status: AnalysisStatusSchema,
  warnings_json: z.string(),
});

const StepRowSchema = z.object({
  step: PipelineStepSchema,
  attempt: z.number().int(),
  status: z.enum(["ok", "failed", "skipped"]),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  model_id: z.string().nullable(),
  model_snapshot: z.string().nullable(),
  prompt_version: z.string().nullable(),
  output_json: z.string().nullable(),
  error_code: z.string().nullable(),
  error_message: z.string().nullable(),
});

const ProposalRowSchema = z.object({ id: z.number().int(), proposal_json: z.string() });

const MessageRowSchema = z.object({
  message_id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  parts_json: z.string(),
  metadata_json: z.string().nullable(),
});

const DecisionRowSchema = z.object({
  final_decision: DecisionSchema,
  decision_source: DecisionSourceSchema,
  override_reason: z.string().nullable(),
  proposal_id: z.number().int().nullable(),
  decided_at: z.string(),
});

const ListRowSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  case_type: CaseTypeSchema,
  product_name: z.string(),
  reason_category: ReasonCategorySchema,
  proposal_decision: DecisionSchema.nullable(),
  routing: RoutingSchema.nullable(),
  final_decision: DecisionSchema.nullable(),
  decision_source: DecisionSourceSchema.nullable(),
  analysis_status: AnalysisStatusSchema,
});

function mapDecision(row: unknown): FinalDecision {
  const d = DecisionRowSchema.parse(plain(row as object));
  return {
    finalDecision: d.final_decision,
    decisionSource: d.decision_source,
    overrideReason: d.override_reason,
    proposalId: d.proposal_id,
    decidedAt: d.decided_at,
  };
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify([createdAt, id])).toString("base64url");
}

function decodeCursor(cursor: string): [string, string] | null {
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    return Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string" ? [v[0], v[1]] : null;
  } catch {
    return null;
  }
}

export class CaseRepository {
  private readonly writer: DatabaseSync;
  private readonly reader: DatabaseSync;

  constructor(writer: DatabaseSync, reader: DatabaseSync) {
    this.writer = writer;
    this.reader = reader;
  }

  // --- cases ---------------------------------------------------------------------------------------------

  /** Idempotent on `submissionId`: a repeat returns the existing id with `created: false`. */
  createCase(input: NewCaseInput): { caseId: string; created: boolean } {
    const id = input.id ?? randomUUID();
    const now = input.createdAt ?? nowIso();
    const f = input.form;
    const res = this.writer
      .prepare(
        `INSERT INTO cases (id, submission_id, created_at, updated_at, business_date, case_type, order_id, customer_id,
           product_id, category, model_name, form_purchase_date, effective_purchase_date, reason_category, description,
           image_path, image_sha256, image_original_type, image_original_bytes, image_width, image_height, image_bytes,
           analysis_status, warnings_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
         ON CONFLICT(submission_id) DO NOTHING`,
      )
      .run(
        id,
        input.submissionId,
        now,
        now,
        input.businessDate,
        f.caseType,
        f.orderId,
        f.customerId,
        f.productId,
        f.category,
        f.modelName,
        f.formPurchaseDate,
        f.effectivePurchaseDate,
        f.reasonCategory,
        f.description,
        input.image.path,
        input.image.sha256,
        input.image.originalType,
        input.image.originalBytes,
        input.image.width,
        input.image.height,
        input.image.bytes,
        JSON.stringify(input.warnings ?? []),
      );
    if (Number(res.changes) === 1) return { caseId: id, created: true };
    const existing = this.writer.prepare("SELECT id FROM cases WHERE submission_id = ?").get(input.submissionId) as { id: string } | undefined;
    if (!existing) throw new Error("createCase: insert ignored but no case found for the submission id");
    return { caseId: existing.id, created: false };
  }

  /** Atomic claim: `UPDATE ... WHERE analysis_status IN (from)`; true only for the caller that changed the row. */
  claimAnalysis(caseId: string, fromStatuses: readonly AnalysisStatus[]): boolean {
    if (fromStatuses.length === 0) return false;
    const marks = fromStatuses.map(() => "?").join(", ");
    const res = this.writer
      .prepare(`UPDATE cases SET analysis_status = 'running', updated_at = ? WHERE id = ? AND analysis_status IN (${marks})`)
      .run(nowIso(), caseId, ...fromStatuses);
    return Number(res.changes) === 1;
  }

  setAnalysisStatus(caseId: string, status: AnalysisStatus): void {
    this.writer.prepare("UPDATE cases SET analysis_status = ?, updated_at = ? WHERE id = ?").run(status, nowIso(), caseId);
  }

  // --- steps ---------------------------------------------------------------------------------------------

  /** Appends a row; `attempt` is max + 1 for (case, step). Returns the attempt number. */
  saveStep(input: SaveStepInput): number {
    return runInTransaction(this.writer, () => {
      const row = this.writer
        .prepare("SELECT COALESCE(MAX(attempt), 0) + 1 AS next FROM case_steps WHERE case_id = ? AND step = ?")
        .get(input.caseId, input.step) as { next: number };
      this.writer
        .prepare(
          `INSERT INTO case_steps (case_id, step, attempt, status, started_at, finished_at, model_id, model_snapshot,
             prompt_version, request_json, output_json, error_code, error_message, usage_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.caseId,
          input.step,
          row.next,
          input.status,
          input.startedAt,
          input.finishedAt,
          input.modelId ?? null,
          input.modelSnapshot ?? null,
          input.promptVersion ?? null,
          json(input.request),
          json(input.output),
          input.errorCode ?? null,
          input.errorMessage ?? null,
          json(input.usage),
        );
      return row.next;
    });
  }

  /** The latest attempt of each step, in pipeline order. */
  getLatestSteps(caseId: string): StepRecord[] {
    const rows = this.writer
      .prepare(
        `SELECT s.step, s.attempt, s.status, s.started_at, s.finished_at, s.model_id, s.model_snapshot, s.prompt_version,
                s.output_json, s.error_code, s.error_message
         FROM case_steps s
         WHERE s.case_id = ? AND s.attempt = (SELECT MAX(attempt) FROM case_steps WHERE case_id = s.case_id AND step = s.step)`,
      )
      .all(caseId)
      .map((r) => StepRowSchema.parse(plain(r)));
    return rows
      .sort((a, b) => PIPELINE_STEPS.indexOf(a.step) - PIPELINE_STEPS.indexOf(b.step))
      .map((r) => ({
        step: r.step,
        attempt: r.attempt,
        status: r.status,
        errorCode: r.error_code,
        errorMessage: r.error_message,
        modelId: r.model_id,
        modelSnapshot: r.model_snapshot,
        promptVersion: r.prompt_version,
        output: parseJson(r.output_json),
        startedAt: r.started_at,
        finishedAt: r.finished_at,
      }));
  }

  // --- proposals -----------------------------------------------------------------------------------------

  /** Appends a proposal with the next `seq`; the stored JSON carries the final `sequence` and `source`. */
  saveProposal(caseId: string, proposal: NewProposal, source: "pipeline" | "chat"): { id: number; sequence: number } {
    return runInTransaction(this.writer, () => {
      const { next } = this.writer.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM case_proposals WHERE case_id = ?").get(caseId) as {
        next: number;
      };
      const full: FinalizedProposal = FinalizedProposalSchema.parse({ ...proposal, source, sequence: next });
      const res = this.writer
        .prepare(
          `INSERT INTO case_proposals (case_id, seq, source, decision, routing, routing_reasons_json, hard_rule_override, conflict,
             cited_rules_json, known_issue_json, proposal_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          caseId,
          next,
          source,
          full.decision,
          full.routing,
          JSON.stringify(full.routingReasons),
          full.hardRuleOverride,
          full.conflict ? 1 : 0,
          JSON.stringify(full.citedRuleIds),
          JSON.stringify(full.knownIssue),
          JSON.stringify(full),
          nowIso(),
        );
      return { id: Number(res.lastInsertRowid), sequence: next };
    });
  }

  /** The proposal with the highest `seq`, or null. */
  getCurrentProposal(caseId: string): { id: number; proposal: FinalizedProposal } | null {
    const row = this.writer
      .prepare("SELECT id, proposal_json FROM case_proposals WHERE case_id = ? ORDER BY seq DESC LIMIT 1")
      .get(caseId);
    if (!row) return null;
    const r = ProposalRowSchema.parse(plain(row));
    return { id: r.id, proposal: FinalizedProposalSchema.parse(JSON.parse(r.proposal_json)) };
  }

  // --- messages ------------------------------------------------------------------------------------------

  /** Replaces the whole stored conversation (seq 1..n). */
  saveMessages(caseId: string, messages: readonly StoredMessage[]): void {
    runInTransaction(this.writer, () => {
      this.writer.prepare("DELETE FROM chat_messages WHERE case_id = ?").run(caseId);
      this.insertMessages(caseId, messages, 1);
    });
  }

  /** Adds messages after the last seq; a known `message.id` is updated in place (e.g. a finished assistant reply). */
  appendMessages(caseId: string, messages: readonly StoredMessage[]): void {
    runInTransaction(this.writer, () => {
      const { next } = this.writer.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM chat_messages WHERE case_id = ?").get(caseId) as {
        next: number;
      };
      this.insertMessages(caseId, messages, next);
    });
  }

  private insertMessages(caseId: string, messages: readonly StoredMessage[], firstSeq: number): void {
    const exists = this.writer.prepare("SELECT 1 AS x FROM chat_messages WHERE case_id = ? AND message_id = ?");
    const update = this.writer.prepare("UPDATE chat_messages SET role = ?, parts_json = ?, metadata_json = ? WHERE case_id = ? AND message_id = ?");
    const insert = this.writer.prepare(
      "INSERT INTO chat_messages (case_id, seq, message_id, role, parts_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    let seq = firstSeq;
    for (const raw of messages) {
      const m = StoredMessageSchema.parse(raw);
      const args: SQLInputValue[] = [m.role, JSON.stringify(m.parts), json(m.metadata)];
      if (exists.get(caseId, m.id)) {
        update.run(...args, caseId, m.id);
      } else {
        insert.run(caseId, seq++, m.id, ...args, nowIso());
      }
    }
  }

  getMessages(caseId: string): StoredMessage[] {
    return this.writer
      .prepare("SELECT message_id, role, parts_json, metadata_json FROM chat_messages WHERE case_id = ? ORDER BY seq")
      .all(caseId)
      .map((r) => {
        const m = MessageRowSchema.parse(plain(r));
        const metadata = parseJson(m.metadata_json);
        return StoredMessageSchema.parse({
          id: m.message_id,
          role: m.role,
          parts: JSON.parse(m.parts_json),
          ...(metadata === null ? {} : { metadata }),
        });
      });
  }

  // --- final decision ------------------------------------------------------------------------------------

  /**
   * Single transaction; the primary key on `case_decisions.case_id` is the lock. Throws `CASE_LOCKED` when a decision
   * exists, `CASE_NOT_FOUND` for an unknown case and `INVALID_DECISION` for a human decision without a reason.
   */
  saveFinalDecision(caseId: string, input: SaveFinalDecisionInput): FinalDecision {
    const reason = input.overrideReason?.trim() ?? null;
    if (input.decisionSource === "human" && (reason === null || reason.length < MIN_OVERRIDE_REASON)) {
      throw new CaseRepositoryError("INVALID_DECISION", `A human decision needs an override reason of at least ${MIN_OVERRIDE_REASON} characters`);
    }
    return runInTransaction(this.writer, () => {
      if (!this.writer.prepare("SELECT 1 AS x FROM cases WHERE id = ?").get(caseId)) {
        throw new CaseRepositoryError("CASE_NOT_FOUND", `Case ${caseId} not found`);
      }
      if (this.writer.prepare("SELECT 1 AS x FROM case_decisions WHERE case_id = ?").get(caseId)) {
        throw new CaseRepositoryError("CASE_LOCKED", `Case ${caseId} already has a final decision`);
      }
      const decidedAt = nowIso();
      this.writer
        .prepare(
          "INSERT INTO case_decisions (case_id, final_decision, decision_source, override_reason, proposal_id, decided_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(caseId, input.finalDecision, input.decisionSource, input.decisionSource === "human" ? reason : null, input.proposalId ?? null, decidedAt);
      return {
        finalDecision: input.finalDecision,
        decisionSource: input.decisionSource,
        overrideReason: input.decisionSource === "human" ? reason : null,
        proposalId: input.proposalId ?? null,
        decidedAt,
      };
    });
  }

  getFinalDecision(caseId: string): FinalDecision | null {
    const row = this.writer
      .prepare("SELECT final_decision, decision_source, override_reason, proposal_id, decided_at FROM case_decisions WHERE case_id = ?")
      .get(caseId);
    return row ? mapDecision(row) : null;
  }

  // --- views ---------------------------------------------------------------------------------------------

  getCaseView(caseId: string): CaseView | null {
    const row = this.writer
      .prepare(
        `SELECT id, created_at, business_date, case_type, order_id, customer_id, product_id, category, model_name,
                form_purchase_date, effective_purchase_date, reason_category, description, image_original_type,
                image_width, image_height, image_bytes, analysis_status, warnings_json
         FROM cases WHERE id = ?`,
      )
      .get(caseId);
    if (!row) return null;
    const c = CaseRowSchema.parse(plain(row));
    const steps = this.getLatestSteps(caseId);
    const okOutput = (step: PipelineStep): unknown => {
      const s = steps.find((x) => x.step === step);
      return s?.status === "ok" ? s.output : null;
    };
    const jevOutput = okOutput("jev");
    const jevCandidate =
      jevOutput !== null && typeof jevOutput === "object" && "interpreted" in jevOutput ? (jevOutput as { interpreted: unknown }).interpreted : jevOutput;
    const current = this.getCurrentProposal(caseId);
    const count = this.writer.prepare("SELECT COUNT(*) AS n FROM case_proposals WHERE case_id = ?").get(caseId) as { n: number };

    return CaseViewSchema.parse({
      id: c.id,
      createdAt: c.created_at,
      businessDate: c.business_date,
      analysisStatus: c.analysis_status,
      form: CaseFormDataSchema.parse({
        caseType: c.case_type,
        orderId: c.order_id,
        productId: c.product_id,
        customerId: c.customer_id,
        category: c.category,
        modelName: c.model_name,
        formPurchaseDate: c.form_purchase_date,
        effectivePurchaseDate: c.effective_purchase_date,
        reasonCategory: c.reason_category,
        description: c.description,
      }),
      image: { width: c.image_width, height: c.image_height, bytes: c.image_bytes, originalType: c.image_original_type },
      warnings: z.array(WarningSchema).parse(JSON.parse(c.warnings_json)),
      steps,
      ruleResults: RuleResultsSchema.nullable().catch(null).parse(okOutput("rules")),
      imageAnalysis: ImageAnalysisSchema.nullable().catch(null).parse(okOutput("image")),
      jev: InterpretedJevSchema.nullable().catch(null).parse(jevCandidate),
      currentProposal: current?.proposal ?? null,
      proposalId: current?.id ?? null,
      proposalCount: count.n,
      finalDecision: this.getFinalDecision(caseId),
      messages: this.getMessages(caseId),
    });
  }

  /** AC-50 list, newest first. Product name: `lab.products` by product id, else the form's model name. */
  listCases(opts: { limit?: number; cursor?: string | null } = {}): CaseListResponse {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const cursor = opts.cursor ? decodeCursor(opts.cursor) : null;
    const rows = this.reader
      .prepare(
        `SELECT c.id AS id, c.created_at AS created_at, c.case_type AS case_type,
                COALESCE(p.name, c.model_name) AS product_name, c.reason_category AS reason_category,
                cp.decision AS proposal_decision, cp.routing AS routing,
                d.final_decision AS final_decision, d.decision_source AS decision_source,
                c.analysis_status AS analysis_status
         FROM app.cases c
         LEFT JOIN main.products p ON p.id = c.product_id
         LEFT JOIN app.case_proposals cp
           ON cp.case_id = c.id AND cp.seq = (SELECT MAX(seq) FROM app.case_proposals WHERE case_id = c.id)
         LEFT JOIN app.case_decisions d ON d.case_id = c.id
         WHERE (?1 IS NULL OR c.created_at < ?1 OR (c.created_at = ?1 AND c.id < ?2))
         ORDER BY c.created_at DESC, c.id DESC
         LIMIT ?3`,
      )
      .all(cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1)
      .map((r) => ListRowSchema.parse(plain(r)));
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      rows: page.map((r) =>
        CaseListRowSchema.parse({
          id: r.id,
          createdAt: r.created_at,
          caseType: r.case_type,
          productName: r.product_name,
          reasonCategory: r.reason_category,
          proposalDecision: r.proposal_decision,
          routing: r.routing,
          finalDecision: r.final_decision,
          decisionSource: r.decision_source,
          analysisStatus: r.analysis_status,
        }),
      ),
      nextCursor: rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  countCases(): number {
    return (this.reader.prepare("SELECT COUNT(*) AS n FROM app.cases").get() as { n: number }).n;
  }
}

/** Repository over an explicit data dir (tests, scripts). Opens and migrates app.db if needed. */
export function createCaseRepository(dataDir: string): CaseRepository {
  const writer = openWriter(dataDir);
  openReader(dataDir);
  return new CaseRepository(writer, getReaderFor(dataDir));
}

/** Repository over the process-wide connections (`DATA_DIR`). */
export function getCaseRepository(): CaseRepository {
  return createCaseRepository(getConfig().dataDir);
}
