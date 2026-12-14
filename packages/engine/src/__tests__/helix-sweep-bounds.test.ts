import { describe, expect, it, beforeAll } from "vitest";
import { createDocument, type SketchSegment2D } from "@vcad/ir";
import { boundHelixSweepNodes, hasHelixSweep } from "../evaluate.js";
import { Engine } from "../index.js";

function makeCircleArcs(count: number): SketchSegment2D[] {
  const out: SketchSegment2D[] = [];
  for (let i = 0; i < count; i++) {
    const a0 = (2 * Math.PI * i) / count;
    const a1 = (2 * Math.PI * (i + 1)) / count;
    out.push({
      type: "Arc",
      start: { x: 2 * Math.cos(a0), y: 2 * Math.sin(a0) },
      end: { x: 2 * Math.cos(a1), y: 2 * Math.sin(a1) },
      center: { x: 0, y: 0 },
      ccw: true,
    });
  }
  return out;
}

describe("boundHelixSweepNodes", () => {
  it("bounds legacy unbounded Helix sweep nodes without mutating the input document", () => {
    const doc = createDocument();
    doc.nodes["1"] = {
      id: 1,
      name: "Sketch",
      op: {
        type: "Sketch2D",
        origin: { x: 0, y: 0, z: 0 },
        x_dir: { x: 1, y: 0, z: 0 },
        y_dir: { x: 0, y: 1, z: 0 },
        segments: makeCircleArcs(20),
      },
    };
    doc.nodes["2"] = {
      id: 2,
      name: "Sweep",
      op: {
        type: "Sweep",
        sketch: 1,
        path: { type: "Helix", radius: 10, pitch: 2, height: 20, turns: 10 },
      },
    };
    doc.roots.push({ root: 2, material: "default" });

    const bounded = boundHelixSweepNodes(doc);
    expect(bounded).not.toBe(doc);
    expect((doc.nodes["2"]!.op as { path_segments?: number }).path_segments).toBeUndefined();
    expect((bounded.nodes["2"]!.op as { path_segments?: number }).path_segments).toBe(64);
    expect((bounded.nodes["2"]!.op as { arc_segments?: number }).arc_segments).toBe(1);
  });

  it("returns the same document reference when no unbounded Helix sweep exists", () => {
    const doc = createDocument();
    doc.nodes["1"] = {
      id: 1,
      name: "Box",
      op: { type: "Cube", size: { x: 10, y: 10, z: 10 } },
    };
    doc.roots.push({ root: 1, material: "default" });
    expect(boundHelixSweepNodes(doc)).toBe(doc);
  });

  it("detects Helix sweep nodes via hasHelixSweep", () => {
    const doc = createDocument();
    doc.nodes["1"] = {
      id: 1,
      name: "Box",
      op: { type: "Cube", size: { x: 10, y: 10, z: 10 } },
    };
    expect(hasHelixSweep(doc)).toBe(false);

    doc.nodes["2"] = {
      id: 2,
      name: "Sweep",
      op: {
        type: "Sweep",
        sketch: 1,
        path: { type: "Helix", radius: 10, pitch: 5, height: 20, turns: 4 },
      },
    };
    expect(hasHelixSweep(doc)).toBe(true);
  });
});

function makeCircleLines(cx: number, cy: number, r: number, n = 16): SketchSegment2D[] {
  const out: SketchSegment2D[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n;
    const a1 = (2 * Math.PI * ((i + 1) % n)) / n;
    out.push({
      type: "Line",
      start: { x: cx + r * Math.cos(a0), y: cy + r * Math.sin(a0) },
      end: { x: cx + r * Math.cos(a1), y: cy + r * Math.sin(a1) },
    });
  }
  return out;
}

function bboxOf(positions: Float32Array): [number, number, number, number, number, number] {
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return [minX, maxX, minY, maxY, minZ, maxZ];
}

describe("Sweep preview vs document evaluation parity", () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await Engine.init();
  });

  it("matches evaluateSweepPreview bounds for off-origin Helix Sweep without mutating stored sketch", () => {
    const segments = makeCircleLines(45, 15, 3, 16);
    const preview = engine.evaluateSweepPreview(
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      segments,
      { type: "Helix", radius: 10, pitch: 10, height: 20, turns: 2 },
    );
    expect(preview).not.toBeNull();
    const previewBox = bboxOf(preview!.positions);

    const doc = createDocument();
    doc.nodes["1"] = {
      id: 1,
      name: "Sketch",
      op: {
        type: "Sketch2D",
        origin: { x: 0, y: 0, z: 0 },
        x_dir: { x: 1, y: 0, z: 0 },
        y_dir: { x: 0, y: 1, z: 0 },
        segments,
      },
    };
    doc.nodes["2"] = {
      id: 2,
      name: "Sweep",
      op: {
        type: "Sweep",
        sketch: 1,
        path: { type: "Helix", radius: 10, pitch: 10, height: 20, turns: 2 },
      },
    };
    doc.roots.push({ root: 2, material: "default" });

    const scene = engine.evaluate(doc, { skipClashDetection: true });
    expect(scene.parts).toHaveLength(1);
    const evalBox = bboxOf(scene.parts[0]!.mesh.positions);

    for (let i = 0; i < 6; i++) {
      expect(evalBox[i]!).toBeCloseTo(previewBox[i]!, 0);
    }
    // Original stored sketch stays at (45, 15) for re-editing.
    const storedSeg0 = (doc.nodes["1"]!.op as { segments: SketchSegment2D[] }).segments[0]!;
    expect(storedSeg0.start.x).toBeGreaterThan(40);
  });

  it("matches evaluateSweepPreview bounds for off-origin Line Sweep", () => {
    const segments = makeCircleLines(45, 15, 3, 16);
    const path = {
      type: "Line" as const,
      start: { x: 0, y: 0, z: 0 },
      end: { x: 0, y: 0, z: 20 },
    };
    const preview = engine.evaluateSweepPreview(
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      segments,
      path,
    );
    expect(preview).not.toBeNull();
    const previewBox = bboxOf(preview!.positions);

    const doc = createDocument();
    doc.nodes["1"] = {
      id: 1,
      name: "Sketch",
      op: {
        type: "Sketch2D",
        origin: { x: 0, y: 0, z: 0 },
        x_dir: { x: 1, y: 0, z: 0 },
        y_dir: { x: 0, y: 1, z: 0 },
        segments,
      },
    };
    doc.nodes["2"] = {
      id: 2,
      name: "Sweep",
      op: { type: "Sweep", sketch: 1, path },
    };
    doc.roots.push({ root: 2, material: "default" });

    const scene = engine.evaluate(doc, { skipClashDetection: true });
    expect(scene.parts).toHaveLength(1);
    const evalBox = bboxOf(scene.parts[0]!.mesh.positions);

    for (let i = 0; i < 6; i++) {
      expect(evalBox[i]!).toBeCloseTo(previewBox[i]!, 0);
    }
  });
});
