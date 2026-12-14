import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { buildCircle, buildRectangle } from "@vcad/core";
import {
  segmentIntersectsScreenRect,
  selectSketchSegmentsInScreenBox,
} from "../lib/sketch-box-select";

describe("sketch box selection", () => {
  it("detects 2D segment intersections against screen rectangle", () => {
    const box = { minX: 100, minY: 100, maxX: 200, maxY: 200 };

    // Fully inside
    expect(segmentIntersectsScreenRect({ x: 120, y: 120 }, { x: 180, y: 180 }, box)).toBe(true);
    // Crossing horizontally through box without endpoints inside
    expect(segmentIntersectsScreenRect({ x: 50, y: 150 }, { x: 250, y: 150 }, box)).toBe(true);
    // Completely outside
    expect(segmentIntersectsScreenRect({ x: 10, y: 10 }, { x: 90, y: 90 }, box)).toBe(false);
    expect(segmentIntersectsScreenRect({ x: 210, y: 50 }, { x: 250, y: 250 }, box)).toBe(false);
  });

  it("selects sketch rectangle and circle segments projected into an orthographic viewport box", () => {
    // Ortho camera looking down -Y at the Three-world XZ plane (which corresponds to XY sketch plane)
    const width = 800;
    const height = 600;
    const camera = new THREE.OrthographicCamera(-40, 40, 30, -30, 0.1, 1000);
    camera.position.set(0, 100, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();

    // Rect at (0..10, 0..10) and distant Circle at (-25, 0) radius 3
    const rect = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 10 }); // indices 0..3
    const circle = buildCircle({ x: -25, y: 0 }, 3, 8); // indices 4..11
    const segments = [...rect, ...circle];

    // Right-half box covers screen X [400, 700] -> sketch X >= 0 (selects rectangle, excludes circle)
    const rectSelected = selectSketchSegmentsInScreenBox(
      segments,
      "XY",
      { x: 0, y: 0, z: 0 },
      camera,
      { width, height },
      { minX: 395, minY: 100, maxX: 700, maxY: 500 },
    );
    expect(rectSelected).toEqual([0, 1, 2, 3]);

    // Full-screen box selects both shapes
    const allSelected = selectSketchSegmentsInScreenBox(
      segments,
      "XY",
      { x: 0, y: 0, z: 0 },
      camera,
      { width, height },
      { minX: 0, minY: 0, maxX: width, maxY: height },
    );
    expect(allSelected).toHaveLength(12);
  });
});
