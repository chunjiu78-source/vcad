import { describe, it, expect, beforeEach } from "vitest";
import {
  useSketchStore,
  useDocumentStore,
  mergeParametersIntoDocument,
  buildRectangle,
  buildCircle,
  computeCircleSegments,
  chainClosedProfileSegments,
  remapConstraintsForChainedSegments,
  partitionSketchSegmentsAndRemap,
  reconcileConstraintsWithDiff,
  solveSketchSegmentsJS,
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

  it("remaps constraints and reverses endpoint refs when segments are reordered/flipped during chaining", () => {
    // Segment 2 goes backwards relative to the loop so chaining reverses it
    const outOfOrder = [
      { type: "Line" as const, start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { type: "Line" as const, start: { x: 0, y: 5 }, end: { x: 0, y: 0 } },
      { type: "Line" as const, start: { x: 10, y: 5 }, end: { x: 10, y: 0 } }, // reversed!
      { type: "Line" as const, start: { x: 10, y: 5 }, end: { x: 0, y: 5 } },
    ];
    const chained = chainClosedProfileSegments(outOfOrder);
    expect(chained.closed).toBe(true);
    expect(chained.mapping).toBeDefined();

    const remapped = remapConstraintsForChainedSegments(
      [
        {
          type: "Distance",
          pointA: { type: "LineStart", index: 0 },
          pointB: { type: "LineEnd", index: 2 },
          distance: 10,
        },
        { type: "Length", line: 2, length: 5 },
      ],
      chained.mapping,
    );

    expect(remapped[0]).toEqual({
      type: "Distance",
      pointA: { type: "LineStart", index: 0 },
      pointB: { type: "LineStart", index: 1 },
      distance: 10,
    });
    expect(remapped[1]).toEqual({
      type: "Length",
      line: 1,
      length: 5,
    });
  });

  it("updates constraint parameters in sketch-store and re-solves segments", () => {
    useSketchStore.getState().enterSketchMode("XY");
    useSketchStore.getState().addRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    useSketchStore.getState().addConstraint({
      type: "Distance",
      pointA: { type: "LineStart", index: 0 },
      pointB: { type: "LineEnd", index: 0 },
      distance: 10,
    });

    const ok = useSketchStore.getState().updateConstraintParams(0, { distance: 25 });
    expect(ok).toBe(true);

    const state = useSketchStore.getState();
    expect(state.constraints[0]).toMatchObject({ type: "Distance", distance: 25 });
    const seg0 = state.segments[0]!;
    const dist = Math.hypot(seg0.end.x - seg0.start.x, seg0.end.y - seg0.start.y);
    expect(dist).toBeCloseTo(25, 3);
  });

  it("caches full 24-constraint arrays per sketch node in document-store", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 5 });
    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "7": {
            id: 7,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 0 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: segs,
            },
          },
          "8": {
            id: 8,
            name: "ext",
            op: {
              type: "Extrude",
              sketch: 7,
              direction: { x: 0, y: 0, z: 10 },
              twist_angle: 0,
              scale_end: 1,
            },
          },
        },
        materials: {},
        part_materials: {},
        roots: [{ root: 8, material: "default" }],
        constraints: [],
      } as never,
      parts: [
        {
          id: "part-ext-1",
          name: "ext",
          kind: "extrude",
          sketchNodeId: 7,
          extrudeNodeId: 8,
        } as never,
      ],
      sketchConstraintsByNode: {},
      _crdtEngine: null,
    });

    const fullConstraints: SketchConstraint[] = [
      { type: "Length", line: 0, length: 10 },
      {
        type: "Midpoint",
        point: { type: "LineStart", index: 0 },
        line: 1,
      },
    ];
    useDocumentStore.getState().persistSketchConstraints("part-ext-1", fullConstraints);
    expect(useDocumentStore.getState().getSketchConstraintsForPart("part-ext-1")).toEqual(
      fullConstraints,
    );
  });

  it("solves LineLineDistance making two lines parallel at target perpendicular spacing", () => {
    const segs = [
      { type: "Line" as const, start: { x: 0, y: 0 }, end: { x: 20, y: 0 } },
      { type: "Line" as const, start: { x: 0, y: 6 }, end: { x: 20, y: 9 } },
    ];
    const res = solveSketchSegmentsJS(segs, [
      { type: "Fixed", point: { type: "LineStart", index: 0 }, x: 0, y: 0 },
      { type: "Fixed", point: { type: "LineEnd", index: 0 }, x: 20, y: 0 },
      { type: "LineLineDistance", lineA: 0, lineB: 1, distance: 15 },
    ]);
    const b = res.segments[1]!;
    expect(Math.abs(b.start.y - b.end.y)).toBeLessThan(1e-2);
    expect(Math.abs(0.5 * (b.start.y + b.end.y))).toBeCloseTo(15, 2);
  });

  it("reconciles dimensional constraints after segment edits and partitions external refs", () => {
    const edited = buildRectangle({ x: 0, y: 0 }, { x: 30, y: 12 });
    const { constraints, changedIndices } = reconcileConstraintsWithDiff(edited, [
      { type: "Length", line: 0, length: 10 },
      { type: "LineLineDistance", lineA: 0, lineB: 2, distance: 5 },
      { type: "Horizontal", line: 0 },
    ]);
    expect(changedIndices).toEqual([0, 1]);
    expect(constraints[0]).toMatchObject({ type: "Length", length: 30 });
    expect(constraints[1]).toMatchObject({ type: "LineLineDistance", distance: 12 });

    const withRef = [
      ...edited,
      { type: "Line" as const, start: { x: -5, y: 0 }, end: { x: -5, y: 10 } },
    ];
    const part = partitionSketchSegmentsAndRemap(
      withRef,
      [4],
      [{ type: "LineLineDistance", lineA: 4, lineB: 3, distance: 5 }],
    );
    expect(part.solidSegments).toHaveLength(4);
    expect(part.closed).toBe(true);
    expect(part.remappedConstraints[0]).toMatchObject({
      type: "LineLineDistance",
      lineA: 4,
      distance: 5,
    });
  });

  it("filters TS-managed constraint and feature bindings before sending doc to WASM", () => {
    const merged = mergeParametersIntoDocument(
      { version: "0.1", nodes: {}, materials: {}, part_materials: {}, roots: [] } as never,
      { w: { value: 20 } } as never,
      {
        "1:size.x": "w",
        "2:constraint.0.length": "w * 2",
        "3:feature.depth": "w / 2",
        "draft:constraint.0.distance": "w",
      },
    );
    expect(merged.bindings).toEqual({ "1:size.x": "w" });
  });

  it("pins external reference segments in solver without polluting constraints with Fixed anchors", () => {
    useSketchStore.getState().enterSketchMode("XY");
    useSketchStore.getState().addRectangle({ x: 10, y: 0 }, { x: 20, y: 10 });
    const refIdx = useSketchStore.getState().addExternalReference(
      {
        targetPartId: "pillar-1",
        kind: "edge",
        localStart: { x: 0, y: 0, z: 0 },
        localEnd: { x: 0, y: 20, z: 0 },
      },
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 20 } },
      { keepTool: true, selectAs: "line" },
    );
    expect(refIdx).toBe(4);
    // Deduplication returns same ref index
    const dupIdx = useSketchStore.getState().addExternalReference(
      {
        targetPartId: "pillar-1",
        kind: "edge",
        localStart: { x: 0, y: 0, z: 0 },
        localEnd: { x: 0, y: 20, z: 0 },
      },
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 20 } },
      { keepTool: true },
    );
    expect(dupIdx).toBe(4);
    // Zero Fixed constraints added to user constraint list!
    expect(useSketchStore.getState().constraints).toEqual([]);

    // Constrain rectangle left edge (index 3, x=10) at 25mm parallel distance from pillar face (refIdx=4, x=0)
    useSketchStore.getState().setConstraintTool("lineLineDistance");
    useSketchStore.getState().toggleSegmentSelection(refIdx);
    useSketchStore.getState().toggleSegmentSelection(3);
    const applied = useSketchStore.getState().applyActiveConstraint({ distance: 25 });
    expect(applied).toBe(true);
    const s = useSketchStore.getState();
    // Only the user constraint exists (no Fixed clutter!)
    expect(s.constraints).toEqual([
      { type: "LineLineDistance", lineA: refIdx, lineB: 3, distance: 25 },
    ]);
    // External ref stays pinned at x=0; sketch rectangle moves to x=25
    expect(s.segments[refIdx]).toEqual({
      type: "Line",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 20 },
    });
    expect(Math.abs(s.segments[3]!.start.x)).toBeCloseTo(25, 2);
  });

  it("preserves externalRefs and referenceSegmentIndices across sketch undo/redo", () => {
    useSketchStore.getState().enterSketchMode("XY");
    useSketchStore.getState().addRectangle({ x: 10, y: 0 }, { x: 20, y: 10 });
    const refIdx = useSketchStore.getState().addExternalReference(
      {
        targetPartId: "pillar-1",
        kind: "edge",
        localStart: { x: 0, y: 0, z: 0 },
        localEnd: { x: 0, y: 20, z: 0 },
      },
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 20 } },
      { keepTool: true },
    );
    expect(refIdx).toBe(4);
    useSketchStore.getState().undoSketch();
    expect(useSketchStore.getState().referenceSegmentIndices).toEqual([]);
    expect(useSketchStore.getState().externalRefs).toEqual([]);
    useSketchStore.getState().redoSketch();
    expect(useSketchStore.getState().referenceSegmentIndices).toEqual([4]);
    expect(useSketchStore.getState().externalRefs).toHaveLength(1);
  });
});
