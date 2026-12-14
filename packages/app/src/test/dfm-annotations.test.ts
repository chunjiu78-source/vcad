import { describe, it, expect } from "vitest";
import type { DfmIssue } from "@vcad/engine";
import { clusterAndCapBadges } from "@/components/DfmAnnotations";

function makeIssue(id: string, x: number, y: number, z: number, severity: DfmIssue["severity"] = "warning"): DfmIssue {
  return {
    id,
    rule: "overhang",
    severity,
    process: "fdm",
    message: `Issue ${id}`,
    explanation: "",
    face_indices: [],
    edge_indices: [],
    anchor: [x, y, z],
    measured: 60,
    limit: 45,
    units: "deg",
    origin_op: null,
    suggested_fix: null,
  };
}

describe("clusterAndCapBadges", () => {
  it("clusters dense issues and caps rendered portals to 24 while keeping selected issue", () => {
    const issues: DfmIssue[] = [];
    for (let i = 0; i < 200; i++) {
      issues.push(makeIssue(`warn-${i}`, i * 2, 0, i * 1.5, "warning"));
    }
    issues.push(makeIssue("err-selected", 999, 999, 999, "info"));
    issues.push(makeIssue("err-top", -999, -999, -999, "error"));

    const result = clusterAndCapBadges(issues, "err-selected");
    expect(result.length).toBeLessThanOrEqual(24);
    expect(result.some((c) => c.issues.some((i) => i.id === "err-selected"))).toBe(true);
    expect(result.some((c) => c.issues.some((i) => i.id === "err-top"))).toBe(true);
  });
});
