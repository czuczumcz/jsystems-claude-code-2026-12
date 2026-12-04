import type { UIMessage } from "ai";
import type { CaseUIDataTypes } from "@/shared";

/** The chat's message type: typed data parts (progress, panel, error), no metadata (ADR-001 §3.6). */
export type CaseUIMessage = UIMessage<unknown, CaseUIDataTypes>;
