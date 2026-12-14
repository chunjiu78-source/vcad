import { describe, it, expect } from "vitest";
import type { TriangleMesh } from "@vcad/engine";
import { buildRectangle } from "@vcad/core";
import type { SketchSegment2D } from "@vcad/ir";
import {
  extractPlanarFaceProfile,
  offsetExtrudeSideFaceSegments,
} from "../lib/face-push-pull";

describe("extractPlanarFaceProfile", () => {
  it("extracts outer boundary loop and normal from a planar quad split into 2 triangles", () => {
    // 20x10 rectangle on Z = 5 plane, facing +Z
    const mesh: TriangleMesh = {
      positions: new Float32Array([
        0, 0, 5,
        20, 0, 5,
        20, 10, 5,
        0, 10, 5,
      ]),
      indices: new Uint32Array([
        0, 1, 2,
        0, 2, 3,
      ]),
    };

    const profile = extractPlanarFaceProfile(mesh, 0);
    expect(profile).not.toBeNull();
    expect(profile!.normal.x).toBeCloseTo(0, 5);
    expect(profile!.normal.y).toBeCloseTo(0, 5);
    expect(profile!.normal.z).toBeCloseTo(1, 5);
    expect(profile!.area).toBeCloseTo(200, 4);
    expect(profile!.segments).toHaveLength(4);
    expect(profile!.origin.z).toBeCloseTo(5, 5);
  });

  it("simplifies subdivided collinear edges on a planar face", () => {
    // 10x10 square on Z=0 with an extra midpoint vertex at (5, 0, 0)
    const mesh: TriangleMesh = {
      positions: new Float32Array([
        0, 0, 0,
        5, 0, 0,
        10, 0, 0,
        10, 10, 0,
        0, 10, 0,
      ]),
      indices: new Uint32Array([
        0, 1, 3,
        1, 2, 3,
        0, 3, 4,
      ]),
    };

    const profile = extractPlanarFaceProfile(mesh, 1);
    expect(profile).not.toBeNull();
    expect(profile!.area).toBeCloseTo(100, 4);
    // Collinear midpoint (5, 0, 0) merged cleanly -> 4 outer edges
    expect(profile!.segments).toHaveLength(4);
  });

  it("returns null for out-of-range face index", () => {
    const mesh: TriangleMesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
    };
    expect(extractPlanarFaceProfile(mesh, -1)).toBeNull();
    expect(extractPlanarFaceProfile(mesh, 5)).toBeNull();
  });

  it("offsets an Extrude side wall in the 2D sketch and keeps adjacent lines closed", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 20, y: 10 });
    // +X face at x = 20, y in [0, 10], pull outward by +15 mm
    const updated = offsetExtrudeSideFaceSegments(
      segs,
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 20, y: 5, z: 2 },
      { x: 1, y: 0, z: 0 },
      15,
      [
        { x: 20, y: 0, z: 0 },
        { x: 20, y: 10, z: 0 },
        { x: 20, y: 10, z: 4 },
        { x: 20, y: 0, z: 4 },
      ],
    );

    expect(updated).not.toBeNull();
    expect(updated).toHaveLength(4);
    // Top-right corner moved from (20, 10) to (35, 10) and bottom-right from (20, 0) to (35, 0)
    expect(updated![0]).toEqual({ type: "Line", start: { x: 0, y: 0 }, end: { x: 35, y: 0 } });
    expect(updated![1]).toEqual({ type: "Line", start: { x: 35, y: 0 }, end: { x: 35, y: 10 } });
    expect(updated![2]).toEqual({ type: "Line", start: { x: 35, y: 10 }, end: { x: 0, y: 10 } });
    expect(updated![3]).toEqual({ type: "Line", start: { x: 0, y: 10 }, end: { x: 0, y: 0 } });
  });

  it("slides slanted adjacent edges cleanly when offsetting a trapezoid side face", () => {
    // Trapezoid: bottom (0,0)->(20,0), right (20,0)->(15,10), top (15,10)->(0,10), left (0,10)->(0,0)
    const segs: SketchSegment2D[] = [
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 20, y: 0 } },
      { type: "Line", start: { x: 20, y: 0 }, end: { x: 15, y: 10 } },
      { type: "Line", start: { x: 15, y: 10 }, end: { x: 0, y: 10 } },
      { type: "Line", start: { x: 0, y: 10 }, end: { x: 0, y: 0 } },
    ];
    // Push top face (+Y) at y=10 outward by +2 -> top becomes y=12, slanted edge meets y=12 at x=14
    const updated = offsetExtrudeSideFaceSegments(
      segs,
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 7.5, y: 10, z: 0 },
      { x: 0, y: 1, z: 0 },
      2,
    );
    expect(updated).not.toBeNull();
    expect(updated![1]!.end.x).toBeCloseTo(14, 5);
    expect(updated![1]!.end.y).toBeCloseTo(12, 5);
    expect(updated![2]!.start.x).toBeCloseTo(14, 5);
    expect(updated![2]!.start.y).toBeCloseTo(12, 5);
  });
});
