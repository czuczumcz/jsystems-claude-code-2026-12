import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { appDir } from "../../../scripts/db-lib.mjs";

describe("npm run db:explain (TAC-003-05)", () => {
  it("prints before/after plans and shows USING INDEX for all five reference queries", () => {
    const res = spawnSync(process.execPath, ["scripts/db-explain.mjs"], { cwd: appDir, encoding: "utf8" });
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
    const sections = res.stdout.split(/\n\[\d\] /).slice(1);
    expect(sections).toHaveLength(5);
    for (const s of sections) {
      const [before = "", after = ""] = s.split("  after:");
      expect(before).toMatch(/SCAN/);
      expect(after).toMatch(/USING (COVERING )?INDEX/);
      expect(s).toContain("USING INDEX: OK");
    }
    expect(res.stdout.match(/USING INDEX: OK/g)).toHaveLength(5);
  });
});
