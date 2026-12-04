import fs from "node:fs";
import path from "node:path";
import type { CaseType } from "@/shared";
import { getConfig } from "@/server/config";

export interface PolicyRule {
  id: string;
  title: string;
  text: string;
}
export interface ParsedPolicy {
  version: number;
  rules: PolicyRule[];
  /** Full markdown, injected into the agent prompt. */
  markdown: string;
}
export interface Policies {
  returns: ParsedPolicy;
  complaints: ParsedPolicy;
  ruleIds: Set<string>;
  forCaseType(caseType: CaseType): ParsedPolicy;
}

const RULE_LINE = /^-\s+\*\*((?:ZW|RK|OG)-\d+)\s+[—–-]\s+(.+?)\*\*\s*(.*)$/;

export function parsePolicy(markdown: string): ParsedPolicy {
  const v = /^---\s*\r?\n(?:[\s\S]*?\r?\n)?version:\s*(\d+)/.exec(markdown);
  const rules: PolicyRule[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = RULE_LINE.exec(line);
    if (m) rules.push({ id: m[1]!, title: m[2]!, text: (m[3] ?? "").trim() });
  }
  return { version: v ? Number(v[1]) : 1, rules, markdown };
}

export function loadPolicies(dir: string): Policies {
  const read = (f: string) => parsePolicy(fs.readFileSync(path.join(dir, f), "utf8"));
  const returns = read("returns-policy.md");
  const complaints = read("complaints-policy.md");
  const ruleIds = new Set([...returns.rules, ...complaints.rules].map((r) => r.id));
  return {
    returns,
    complaints,
    ruleIds,
    forCaseType: (t) => (t === "return" ? returns : complaints),
  };
}

let cached: Policies | undefined;
export function getPolicies(): Policies {
  cached ??= loadPolicies(getConfig().policiesDir);
  return cached;
}
