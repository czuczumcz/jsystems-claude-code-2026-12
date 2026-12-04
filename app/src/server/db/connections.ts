// Connection entry point for application code (ADR-003 §3.2). Exposes the read-only reader and `closeConnections`.
// The writer is deliberately NOT re-exported: only the repositories import `writer-connection` (ESLint).
import type { DatabaseSync } from "node:sqlite";
import { getConfig } from "@/server/config";
import { closeReader, getReaderFor } from "./reader-connection";
import { closeWriter, openWriter } from "./writer-connection";

/** Reader for an explicit data dir (tests). Makes sure app.db exists and is migrated first (via the writer). */
export function openReader(dataDir: string): DatabaseSync {
  openWriter(dataDir);
  return getReaderFor(dataDir);
}

/** Lazy process-wide reader for `DATA_DIR`. */
export function getReader(): DatabaseSync {
  return openReader(getConfig().dataDir);
}

/** Closes every cached writer and reader connection (tests, graceful shutdown). */
export function closeConnections(): void {
  closeReader();
  closeWriter();
}
