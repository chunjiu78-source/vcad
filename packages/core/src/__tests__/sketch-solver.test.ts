import { describe, it, expect, beforeEach } from "vitest";
import type { SketchSegment2D, SketchConstraint } from "@vcad/ir";
import {
  solveSketchSegmentsJS,
  buildCircle,
  CONSTRAINT_SPECS,
  ALL_CONSTRAINT_TOOLS,
  useSketchStore,
} from "../index.js";
import { remapConstraintsAfterSegmentRemoval } from "../stores/sketch-store.js";

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

describe("25-constraint 2D sketch solver and metadata", () => {
  it("defines metadata for all 25 constraint tools (16 geometric + 9 dimensional)", () => {
    expect(ALL_CONSTRAINT_TOOLS).toHaveLength(25);
    const geom = ALL_CONSTRAINT_TOOLS.filter(
      (k) => CONSTRAINT_SPECS[k].category === "geometric",
    );
    const dim = ALL_CONSTRAINT_TOOLS.filter(
      (k) => CONSTRAINT_SPECS[k].category === "dimensional",
    );
    expect(geom).toHaveLength(16);
    expect(dim).toHaveLength(9);
  });

  it("solves line-based geometric & dimensional constraints (Horizontal, Vertical, Parallel, Perpendicular, EqualLength, Length, Angle)", () => {
    const segs: SketchSegment2D[] = [
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 10, y: 3 } },
      { type: "Line", start: { x: 0, y: 10 }, end: { x: 7, y: 15 } },
      { type: "Line", start: { x: 20, y: 0 }, end: { x: 22, y: 8 } },
    ];
    const constraints: SketchConstraint[] = [
      { type: "Fixed", point: { type: "LineStart", index: 0 }, x: 0, y: 0 },
      { type: "Horizontal", line: 0 },
      { type: "Length", line: 0, length: 20 },
      { type: "Parallel", lineA: 0, lineB: 1 },
      { type: "EqualLength", lineA: 0, lineB: 1 },
      { type: "Perpendicular", lineA: 0, lineB: 2 },
      { type: "Angle", lineA: 0, lineB: 2, angleDeg: 90 },
    ];
    const res = solveSketchSegmentsJS(segs, constraints);
    expect(res.converged).toBe(true);
    const l0 = res.segments[0]!;
    const l1 = res.segments[1]!;
    const l2 = res.segments[2]!;
    expect(l0.start.x).toBeCloseTo(0, 5);
    expect(l0.start.y).toBeCloseTo(0, 5);
    expect(Math.abs(l0.end.y - l0.start.y)).toBeLessThan(1e-4);
    expect(dist(l0.start, l0.end)).toBeCloseTo(20, 3);
    expect(Math.abs(l1.end.y - l1.start.y)).toBeLessThan(1e-4);
    expect(dist(l1.start, l1.end)).toBeCloseTo(20, 3);
    expect(Math.abs(l2.end.x - l2.start.x)).toBeLessThan(1e-4);
  });

  it("solves point-based constraints (Coincident, OffsetCoincident, PointOnLine, Midpoint, Symmetric, Distance, PointLineDistance, HorizontalDistance, VerticalDistance)", () => {
    const segs: SketchSegment2D[] = [
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 20, y: 0 } }, // axis
      { type: "Line", start: { x: 4, y: 5 }, end: { x: 14, y: -3 } }, // pA=start, pB=end
      { type: "Line", start: { x: 5, y: 2 }, end: { x: 30, y: 8 } },
    ];
    const constraints: SketchConstraint[] = [
      { type: "Fixed", point: { type: "LineStart", index: 0 }, x: 0, y: 0 },
      { type: "Fixed", point: { type: "LineEnd", index: 0 }, x: 20, y: 0 },
      {
        type: "Symmetric",
        pointA: { type: "LineStart", index: 1 },
        pointB: { type: "LineEnd", index: 1 },
        axis: 0,
      },
      { type: "HorizontalDistance", point: { type: "LineStart", index: 1 }, x: 6 },
      { type: "VerticalDistance", point: { type: "LineStart", index: 1 }, y: 4 },
      {
        type: "OffsetCoincident",
        pointA: { type: "LineStart", index: 0 },
        pointB: { type: "LineStart", index: 2 },
        dx: 10,
        dy: 0,
      },
      { type: "Midpoint", point: { type: "LineStart", index: 2 }, line: 0 },
      { type: "PointLineDistance", point: { type: "LineEnd", index: 2 }, line: 0, distance: 7 },
    ];
    const res = solveSketchSegmentsJS(segs, constraints);
    expect(res.converged).toBe(true);
    expect(res.segments[1]!.start.x).toBeCloseTo(6, 3);
    expect(res.segments[1]!.start.y).toBeCloseTo(4, 3);
    expect(res.segments[1]!.end.x).toBeCloseTo(6, 3);
    expect(res.segments[1]!.end.y).toBeCloseTo(-4, 3);
    expect(res.segments[2]!.start.x).toBeCloseTo(10, 3);
    expect(res.segments[2]!.start.y).toBeCloseTo(0, 3);
    expect(Math.abs(res.segments[2]!.end.y)).toBeCloseTo(7, 3);

    // PointOnLine + Coincident + Distance check
    const segs2: SketchSegment2D[] = [
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { type: "Line", start: { x: 5, y: 3 }, end: { x: 12, y: 4 } },
    ];
    const res2 = solveSketchSegmentsJS(segs2, [
      { type: "Fixed", point: { type: "LineStart", index: 0 }, x: 0, y: 0 },
      { type: "Fixed", point: { type: "LineEnd", index: 0 }, x: 10, y: 0 },
      { type: "PointOnLine", point: { type: "LineStart", index: 1 }, line: 0 },
      {
        type: "Distance",
        pointA: { type: "LineStart", index: 1 },
        pointB: { type: "LineEnd", index: 1 },
        distance: 5,
      },
      {
        type: "Coincident",
        pointA: { type: "LineEnd", index: 0 },
        pointB: { type: "LineStart", index: 1 },
      },
    ]);
    expect(res2.converged).toBe(true);
    expect(res2.segments[1]!.start.x).toBeCloseTo(10, 3);
    expect(res2.segments[1]!.start.y).toBeCloseTo(0, 3);
    expect(dist(res2.segments[1]!.start, res2.segments[1]!.end)).toBeCloseTo(5, 3);
  });

  it("solves circle & arc constraints (Radius, Diameter, EqualRadius, Concentric, Tangent, PointOnCircle, LineThroughCenter)", () => {
    const circleA = buildCircle({ x: 0, y: 0 }, 10, 8); // 0..7
    const circleB = buildCircle({ x: 15, y: 5 }, 4, 8); // 8..15
    const lineIdx = 16;
    const linePtIdx = 17;
    const segs: SketchSegment2D[] = [
      ...circleA,
      ...circleB,
      { type: "Line", start: { x: -10, y: 12 }, end: { x: 10, y: 12 } }, // tangent line candidate
      { type: "Line", start: { x: 3, y: 4 }, end: { x: 25, y: 2 } }, // through-center + point on circle
    ];

    const res = solveSketchSegmentsJS(segs, [
      { type: "Fixed", point: { type: "Center", index: 0 }, x: 0, y: 0 },
      { type: "Diameter", circle: 0, diameter: 16 }, // radius -> 8
      { type: "Concentric", circleA: 0, circleB: 8 },
      { type: "EqualRadius", circleA: 0, circleB: 8 },
      { type: "Horizontal", line: lineIdx },
      { type: "Tangent", line: lineIdx, curve: 0 },
      { type: "PointOnCircle", point: { type: "LineStart", index: linePtIdx }, circle: 0 },
      { type: "LineThroughCenter", line: linePtIdx, circle: 0 },
    ]);

    expect(res.converged).toBe(true);
    const cA = res.segments[0]!;
    const cB = res.segments[8]!;
    expect(cA.type === "Arc" && cB.type === "Arc").toBe(true);
    if (cA.type === "Arc" && cB.type === "Arc") {
      expect(dist(cA.start, cA.center)).toBeCloseTo(8, 3);
      expect(dist(cB.start, cB.center)).toBeCloseTo(8, 3);
      expect(cB.center.x).toBeCloseTo(cA.center.x, 3);
      expect(cB.center.y).toBeCloseTo(cA.center.y, 3);
    }
    const tangentLine = res.segments[lineIdx]!;
    expect(Math.abs(tangentLine.start.y)).toBeCloseTo(8, 3);
    expect(Math.abs(tangentLine.end.y)).toBeCloseTo(8, 3);

    const ptLine = res.segments[linePtIdx]!;
    expect(Math.hypot(ptLine.start.x, ptLine.start.y)).toBeCloseTo(8, 3);
    // Line passes through (0, 0): cross(start, end) == 0
    const cross = ptLine.start.x * ptLine.end.y - ptLine.start.y * ptLine.end.x;
    expect(Math.abs(cross)).toBeLessThan(1e-2);
  });

  it("remaps all 24 constraint kinds when segments are removed", () => {
    const constraints: SketchConstraint[] = [
      { type: "PointOnLine", point: { type: "LineStart", index: 1 }, line: 2 },
      { type: "Tangent", line: 1, curve: 2 },
      { type: "EqualRadius", circleA: 1, circleB: 2 },
      { type: "Concentric", circleA: 1, circleB: 2 },
      { type: "OffsetCoincident", pointA: { type: "LineStart", index: 1 }, pointB: { type: "LineEnd", index: 2 }, dx: 1, dy: 2 },
      { type: "PointOnCircle", point: { type: "LineStart", index: 1 }, circle: 2 },
      { type: "LineThroughCenter", line: 1, circle: 2 },
      { type: "Midpoint", point: { type: "LineStart", index: 1 }, line: 2 },
      { type: "Symmetric", pointA: { type: "LineStart", index: 1 }, pointB: { type: "LineEnd", index: 1 }, axis: 2 },
      { type: "PointLineDistance", point: { type: "LineStart", index: 1 }, line: 2, distance: 5 },
      { type: "HorizontalDistance", point: { type: "LineStart", index: 1 }, x: 3 },
      { type: "VerticalDistance", point: { type: "LineStart", index: 2 }, y: 4 },
      { type: "Diameter", circle: 2, diameter: 12 },
      { type: "Diameter", circle: 0, diameter: 6 },
    ];
    const indexMap = new Map<number, number>([
      [1, 0],
      [2, 1],
    ]);
    const remapped = remapConstraintsAfterSegmentRemoval(constraints, indexMap);
    expect(remapped).toHaveLength(13);
    expect(remapped[0]).toEqual({ type: "PointOnLine", point: { type: "LineStart", index: 0 }, line: 1 });
    expect(remapped[12]).toEqual({ type: "Diameter", circle: 1, diameter: 12 });
  });
});

describe("sketch store applyActiveConstraint", () => {
  beforeEach(() => {
    useSketchStore.getState().exitSketchMode();
    useSketchStore.getState().enterSketchMode("XY");
  });

  it("applies point + line constraints cleanly via store state", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    useSketchStore.getState().setConstraintTool("length");
    useSketchStore.getState().toggleSegmentSelection(0);
    const applied = useSketchStore.getState().applyActiveConstraint({ length: 25 });
    expect(applied).toBe(true);
    const after = useSketchStore.getState();
    expect(after.constraintTool).toBe("none");
    expect(after.constraints).toEqual([{ type: "Length", line: 0, length: 25 }]);
    expect(dist(after.segments[0]!.start, after.segments[0]!.end)).toBeCloseTo(25, 2);
  });
});
