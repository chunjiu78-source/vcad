import { describe, it, expect, beforeEach } from "vitest";
import {
  useSketchStore,
  findConnectedSegmentIndices,
  remapConstraintsAfterSegmentRemoval,
} from "../stores/sketch-store.js";
import type { SketchConstraint } from "@vcad/ir";

describe("sketch segment and loop deletion", () => {
  beforeEach(() => {
    useSketchStore.getState().exitSketchMode();
    useSketchStore.getState().enterSketchMode("XY");
  });

  it("removes selected segments, remaps surviving constraints, and supports undo/redo", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 10 }); // segments 0..3
    store.addRectangle({ x: 30, y: 0 }, { x: 40, y: 10 }); // segments 4..7

    store.addConstraint({ type: "Horizontal", line: 0 });
    store.addConstraint({ type: "Length", line: 4, length: 10 });
    store.addConstraint({ type: "Parallel", lineA: 0, lineB: 4 });
    store.addConstraint({
      type: "Distance",
      pointA: { type: "LineStart", index: 4 },
      pointB: { type: "LineEnd", index: 6 },
      distance: 10,
    });

    // Select segment 0 (first rectangle) and segment 5 (second rectangle)
    store.toggleSegmentSelection(0);
    store.toggleSegmentSelection(5);

    // Delete only segment 0
    useSketchStore.getState().removeSegments([0]);

    const after = useSketchStore.getState();
    expect(after.segments).toHaveLength(7);
    // Selected segment 0 was removed; segment 5 shifted down to index 4
    expect(after.selectedSegments).toEqual([4]);
    // Horizontal(0) and Parallel(0, 4) were dropped; Length(4) -> 3; Distance(4, 6) -> (3, 5)
    expect(after.constraints).toEqual([
      { type: "Length", line: 3, length: 10 },
      {
        type: "Distance",
        pointA: { type: "LineStart", index: 3 },
        pointB: { type: "LineEnd", index: 5 },
        distance: 10,
      },
    ]);

    // Undo restores all 8 segments, 4 constraints, and original selection
    useSketchStore.getState().undoSketch();
    const undone = useSketchStore.getState();
    expect(undone.segments).toHaveLength(8);
    expect(undone.constraints).toHaveLength(4);
    expect(undone.selectedSegments).toEqual([0, 5]);

    // Redo reapplies deletion
    useSketchStore.getState().redoSketch();
    expect(useSketchStore.getState().segments).toHaveLength(7);
    expect(useSketchStore.getState().constraints).toHaveLength(2);
  });

  it("removes an entire connected rectangle or circle contour without affecting other contours", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 10 }); // segments 0..3
    store.addCircle({ x: 50, y: 0 }, 5, 16); // segments 4..19

    expect(useSketchStore.getState().segments).toHaveLength(20);

    // Delete rectangle via any of its segments (index 2)
    useSketchStore.getState().removeConnectedLoop(2);
    expect(useSketchStore.getState().segments).toHaveLength(16);
    expect(useSketchStore.getState().segments.every((s) => s.type === "Arc")).toBe(true);

    // Undo and delete circle via any arc segment (index 10)
    useSketchStore.getState().undoSketch();
    expect(useSketchStore.getState().segments).toHaveLength(20);

    useSketchStore.getState().removeConnectedLoop(10);
    expect(useSketchStore.getState().segments).toHaveLength(4);
    expect(useSketchStore.getState().segments.every((s) => s.type === "Line")).toBe(true);
  });

  it("removeSelectedSegments deletes all selected segments", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 10 });
    store.toggleSegmentSelection(1);
    store.toggleSegmentSelection(3);

    useSketchStore.getState().removeSelectedSegments();
    const after = useSketchStore.getState();
    expect(after.segments).toHaveLength(2);
    expect(after.selectedSegments).toEqual([]);
  });

  it("findConnectedSegmentIndices handles out-of-range safely", () => {
    expect(findConnectedSegmentIndices([], 0)).toEqual([]);
    expect(findConnectedSegmentIndices([], -1)).toEqual([]);
  });

  it("cancelActiveTool ends active drawing/constraint tool first, then returns false when idle", () => {
    const store = useSketchStore.getState();
    // Default tool after enterSketchMode is rectangle
    expect(store.tool).toBe("rectangle");
    expect(useSketchStore.getState().cancelActiveTool()).toBe(true);
    expect(useSketchStore.getState().tool).toBe("select");
    expect(useSketchStore.getState().constraintTool).toBe("none");

    // Second call while already in select mode returns false so Esc can trigger requestExit
    expect(useSketchStore.getState().cancelActiveTool()).toBe(false);

    // Works for line with pending points and constraint tools too
    useSketchStore.getState().setTool("line");
    useSketchStore.getState().addPoint({ x: 0, y: 0 });
    expect(useSketchStore.getState().points).toHaveLength(1);
    expect(useSketchStore.getState().cancelActiveTool()).toBe(true);
    expect(useSketchStore.getState().tool).toBe("select");
    expect(useSketchStore.getState().points).toHaveLength(0);

    useSketchStore.getState().setConstraintTool("horizontal");
    expect(useSketchStore.getState().cancelActiveTool()).toBe(true);
    expect(useSketchStore.getState().constraintTool).toBe("none");
    expect(useSketchStore.getState().tool).toBe("select");
  });

  it("selectSegments supports replace and additive selection", () => {
    const store = useSketchStore.getState();
    store.addRectangle({ x: 0, y: 0 }, { x: 10, y: 10 }); // 0..3

    store.selectSegments([0, 2]);
    expect(useSketchStore.getState().selectedSegments).toEqual([0, 2]);

    store.selectSegments([1, 2], true);
    expect(useSketchStore.getState().selectedSegments).toEqual([0, 2, 1]);

    store.selectSegments([3]);
    expect(useSketchStore.getState().selectedSegments).toEqual([3]);

    store.selectSegments([]);
    expect(useSketchStore.getState().selectedSegments).toEqual([]);
  });

  it("remapConstraintsAfterSegmentRemoval covers Radius, Fixed, EqualLength, Angle, Coincident", () => {
    const constraints: SketchConstraint[] = [
      { type: "Radius", circle: 1, radius: 5 },
      { type: "Radius", circle: 3, radius: 8 },
      { type: "Fixed", point: { type: "Center", index: 3 }, x: 0, y: 0 },
      { type: "EqualLength", lineA: 0, lineB: 2 },
      { type: "Angle", lineA: 2, lineB: 3, angleDeg: 90 },
      {
        type: "Coincident",
        pointA: { type: "Point", index: 0 },
        pointB: { type: "ArcEnd", index: 3 },
      },
    ];
    // Remove segment 1 and 2; keep 0 -> 0, 3 -> 1
    const indexMap = new Map<number, number>([
      [0, 0],
      [3, 1],
    ]);
    expect(remapConstraintsAfterSegmentRemoval(constraints, indexMap)).toEqual([
      { type: "Radius", circle: 1, radius: 8 },
      { type: "Fixed", point: { type: "Center", index: 1 }, x: 0, y: 0 },
      {
        type: "Coincident",
        pointA: { type: "Point", index: 0 },
        pointB: { type: "ArcEnd", index: 1 },
      },
    ]);
  });
});
