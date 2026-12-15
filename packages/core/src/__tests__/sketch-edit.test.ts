import { describe, it, expect, beforeEach } from "vitest";
import {
  useSketchStore,
  buildRectangle,
  buildCircle,
  computeCircleSegments,
  chainClosedProfileSegments,
  normalizeSegmentsForHelixSweep,
  sketchConstraintToDesign,
  designConstraintsToSketch,
  sketchLocalToWorld,
  sketchWorldToLocal,
  type PartTransform,
} from "../index.js";
import type { DesignConstraint, SketchConstraint } from "@vcad/ir";

describe("sketch re-editing and constraint round-trip", () => {
  beforeEach(() => {
    useSketchStore.getState().exitSketchMode();
  });

  it("round-trips SketchConstraints through DesignConstraints for a sketch node", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    const session: SketchConstraint[] = [
      { type: "Horizontal", line: 0 },
      { type: "Length", line: 0, length: 10 },
      { type: "Perpendicular", lineA: 0, lineB: 1 },
      {
        type: "Distance",
        pointA: { type: "LineStart", index: 0 },
        pointB: { type: "LineEnd", index: 0 },
        distance: 10,
      },
    ];
    const design: DesignConstraint[] = session
      .map((c, idx) => ({
        id: `c${idx + 1}`,
        kind: sketchConstraintToDesign(42, c)!,
        driven: false,
      }))
      .filter((c) => c.kind != null);

    const restored = designConstraintsToSketch(design, 42, segs);
    expect(restored).toEqual(session);
  });

  it("enterSketchEdit loads segments, constraints, and editingPartId cleanly", () => {
    const segs = buildRectangle({ x: -5, y: -5 }, { x: 5, y: 5 });
    const constraints: SketchConstraint[] = [{ type: "Horizontal", line: 0 }];

    useSketchStore.getState().enterSketchEdit(
      "part-123",
      "XY",
      { x: 0, y: 0, z: 10 },
      segs,
      { kind: "extrude", depth: 15, flip: false, twistDeg: 0, scaleEnd: 1 },
      constraints,
    );

    const s = useSketchStore.getState();
    expect(s.active).toBe(true);
    expect(s.editingPartId).toBe("part-123");
    expect(s.tool).toBe("select");
    expect(s.segments).toHaveLength(4);
    expect(s.constraints).toEqual(constraints);
    expect(s.pendingOperation).toEqual({
      kind: "extrude",
      depth: 15,
      flip: false,
      twistDeg: 0,
      scaleEnd: 1,
    });

    // Exit clears editingPartId
    s.exitSketchMode();
    expect(useSketchStore.getState().editingPartId).toBeNull();
  });

  it("sketchLocalToWorld and sketchWorldToLocal round-trip accurately with translation and rotation", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    const transform: PartTransform = {
      translation: { x: 25, y: -10, z: 3 },
      rotation: { x: 0, y: 0, z: 90 },
      scale: { x: 1, y: 1, z: 1 },
    };

    const world = sketchLocalToWorld(
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      segs,
      transform,
    );
    expect(world.origin).toEqual({ x: 25, y: -10, z: 3 });
    expect(world.plane.xDir.x).toBeCloseTo(0, 5);
    expect(world.plane.xDir.y).toBeCloseTo(1, 5);
    expect(world.plane.yDir.x).toBeCloseTo(-1, 5);
    expect(world.plane.yDir.y).toBeCloseTo(0, 5);

    const local = sketchWorldToLocal(world.plane, world.origin, world.segments, transform);
    expect(local.origin.x).toBeCloseTo(0, 5);
    expect(local.origin.y).toBeCloseTo(0, 5);
    expect(local.origin.z).toBeCloseTo(0, 5);
    expect(local.plane.xDir.x).toBeCloseTo(1, 5);
    expect(local.plane.yDir.y).toBeCloseTo(1, 5);
    expect(local.segments).toEqual(segs);
  });

  it("computeCircleSegments scales dynamically with radius and normalizes circles for Helix sweep", () => {
    expect(computeCircleSegments(0.5)).toBe(8);
    expect(computeCircleSegments(2)).toBe(12);
    expect(computeCircleSegments(5)).toBe(20);
    expect(computeCircleSegments(20)).toBe(32);

    const adaptiveCircle = buildCircle({ x: 0, y: 0 }, 5);
    expect(adaptiveCircle).toHaveLength(20);

    // Dense 20-arc circle collapses to 4 quarter-arcs (4 * 8 = 32 vertices in Helix sweep)
    const helixReady = normalizeSegmentsForHelixSweep(adaptiveCircle);
    expect(helixReady).toHaveLength(4);
    expect(helixReady.every((s) => s.type === "Arc")).toBe(true);

    // When turns is provided, converts circles to turn-adaptive chord lines so Rust
    // doesn't re-subdivide each arc by arc_segments=8 on top of (turns * 48) path steps.
    const lowTurnChords = normalizeSegmentsForHelixSweep(adaptiveCircle, { turns: 2 });
    expect(lowTurnChords).toHaveLength(16);
    expect(lowTurnChords.every((s) => s.type === "Line")).toBe(true);

    const highTurnChords = normalizeSegmentsForHelixSweep(adaptiveCircle, { turns: 10 });
    expect(highTurnChords).toHaveLength(8);
    expect(highTurnChords.every((s) => s.type === "Line")).toBe(true);
  });

  it("chains reversed and out-of-order closed loops and rejects open polylines", () => {
    // Closed triangle where edge 2 was drawn backwards (A->C instead of C->A)
    const reversedTriangle = [
      { type: "Line" as const, start: { x: -20, y: 5 }, end: { x: -10, y: -5 } },
      { type: "Line" as const, start: { x: -10, y: -5 }, end: { x: -8, y: 8 } },
      { type: "Line" as const, start: { x: -20, y: 5 }, end: { x: -8, y: 8 } },
    ];
    const res = chainClosedProfileSegments(reversedTriangle);
    expect(res.closed).toBe(true);
    expect(res.segments).toHaveLength(3);
    for (let i = 0; i < res.segments.length; i++) {
      const next = res.segments[(i + 1) % res.segments.length]!;
      expect(res.segments[i]!.end).toEqual(next.start);
    }

    // Open two-segment corner should not report closed
    const open = [
      { type: "Line" as const, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { type: "Line" as const, start: { x: 10, y: 0 }, end: { x: 10, y: 10 } },
    ];
    const openRes = chainClosedProfileSegments(open);
    expect(openRes.closed).toBe(false);
    expect(openRes.maxGap).toBeGreaterThan(10);
  });
});
