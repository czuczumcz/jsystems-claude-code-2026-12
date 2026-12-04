import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadPolicies, parsePolicy } from "@/server/policies";

const DIR = path.resolve(process.cwd(), "../docs/policies");
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");

describe("parsePolicy", () => {
  it("parses version and rules of the complaints policy (13 rules)", () => {
    const p = parsePolicy(read("complaints-policy.md"));
    expect(p.version).toBe(1);
    expect(p.rules).toHaveLength(13);
    const rk1 = p.rules.find((r) => r.id === "RK-1")!;
    expect(rk1.title).toBe("Okres gwarancji.");
    expect(rk1.text).toContain("24 miesiące");
  });
  it("ignores non-rule lines", () => {
    const p = parsePolicy("---\nversion: 3\n---\n- plain\n- **ZW-1 — Termin.** Tekst\n- **XX-1 — Nope.** x");
    expect(p.version).toBe(3);
    expect(p.rules.map((r) => r.id)).toEqual(["ZW-1"]);
  });
});

describe("loadPolicies", () => {
  const pol = loadPolicies(DIR);
  it("has 20 unique rule IDs across both files", () => {
    expect(pol.ruleIds.size).toBe(20);
    const expected = [
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => `ZW-${n}`),
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `RK-${n}`),
      ...[1, 2, 3, 4, 5].map((n) => `OG-${n}`),
    ];
    expect([...pol.ruleIds].sort()).toEqual(expected.sort());
  });
  it("keeps full markdown and selects by case type", () => {
    expect(pol.returns.markdown).toContain("Polityka zwrotów");
    expect(pol.forCaseType("return")).toBe(pol.returns);
    expect(pol.forCaseType("complaint")).toBe(pol.complaints);
    expect(pol.complaints.markdown).toContain("RK-1");
  });
});
