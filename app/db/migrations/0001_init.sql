-- 0001_init: Phase 1 application tables (ADR-003 §4). Append-only: never edit after it has been applied.
-- Timestamps are ISO-8601 UTC text, business dates are YYYY-MM-DD text, *_json columns hold zod-validated JSON.

CREATE TABLE cases (
  id                      TEXT PRIMARY KEY,
  submission_id           TEXT NOT NULL UNIQUE,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  business_date           TEXT NOT NULL,
  case_type               TEXT NOT NULL CHECK (case_type IN ('complaint', 'return')),
  order_id                INTEGER,
  customer_id             INTEGER,
  product_id              INTEGER,
  category                TEXT NOT NULL,
  model_name              TEXT NOT NULL,
  form_purchase_date      TEXT NOT NULL,
  effective_purchase_date TEXT NOT NULL,
  reason_category         TEXT NOT NULL CHECK (reason_category IN (
    'battery issue',
    'connectivity issues',
    'damaged in transport',
    'manufacturing defect',
    'performance issues',
    'screen defect',
    'changed mind',
    'does not meet expectations',
    'wrong item delivered'
  )),
  description             TEXT NOT NULL DEFAULT '',
  image_path              TEXT NOT NULL,
  image_sha256            TEXT NOT NULL,
  image_original_type     TEXT NOT NULL,
  image_original_bytes    INTEGER NOT NULL,
  image_width             INTEGER NOT NULL,
  image_height            INTEGER NOT NULL,
  image_bytes             INTEGER NOT NULL,
  analysis_status         TEXT NOT NULL DEFAULT 'pending'
    CHECK (analysis_status IN ('pending', 'running', 'done', 'done_with_failures', 'failed')),
  warnings_json           TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX idx_cases_created ON cases(created_at DESC);
CREATE INDEX idx_cases_customer ON cases(customer_id);
CREATE INDEX idx_cases_product ON cases(product_id);

CREATE TABLE case_steps (
  case_id         TEXT NOT NULL REFERENCES cases(id),
  step            TEXT NOT NULL CHECK (step IN ('image', 'rules', 'jev', 'agent')),
  attempt         INTEGER NOT NULL CHECK (attempt >= 1),
  status          TEXT NOT NULL CHECK (status IN ('ok', 'failed', 'skipped')),
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  model_id        TEXT,
  model_snapshot  TEXT,
  prompt_version  TEXT,
  request_json    TEXT,
  output_json     TEXT,
  error_code      TEXT,
  error_message   TEXT,
  usage_json      TEXT,
  PRIMARY KEY (case_id, step, attempt)
);

CREATE TABLE case_proposals (
  id                   INTEGER PRIMARY KEY,
  case_id              TEXT NOT NULL REFERENCES cases(id),
  seq                  INTEGER NOT NULL CHECK (seq >= 1),
  source               TEXT NOT NULL CHECK (source IN ('pipeline', 'chat')),
  decision             TEXT NOT NULL CHECK (decision IN ('accept', 'reject', 'partial_refund')),
  routing              TEXT NOT NULL CHECK (routing IN ('auto', 'human', 'ask_info')),
  routing_reasons_json TEXT NOT NULL,
  hard_rule_override   TEXT,
  conflict             INTEGER NOT NULL CHECK (conflict IN (0, 1)),
  cited_rules_json     TEXT NOT NULL,
  known_issue_json     TEXT NOT NULL,
  proposal_json        TEXT NOT NULL,
  created_at           TEXT NOT NULL,
  UNIQUE (case_id, seq)
);

CREATE TABLE chat_messages (
  case_id       TEXT NOT NULL REFERENCES cases(id),
  seq           INTEGER NOT NULL CHECK (seq >= 1),
  message_id    TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  parts_json    TEXT NOT NULL,
  metadata_json TEXT,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (case_id, seq),
  UNIQUE (case_id, message_id)
);

-- One decision per case: the primary key is the lock (AC-44).
CREATE TABLE case_decisions (
  case_id         TEXT PRIMARY KEY REFERENCES cases(id),
  final_decision  TEXT NOT NULL CHECK (final_decision IN ('accept', 'reject', 'partial_refund')),
  decision_source TEXT NOT NULL CHECK (decision_source IN ('ai', 'human')),
  override_reason TEXT,
  proposal_id     INTEGER REFERENCES case_proposals(id),
  decided_at      TEXT NOT NULL,
  CHECK (decision_source = 'ai' OR (override_reason IS NOT NULL AND length(trim(override_reason)) >= 10))
);
