import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, act } from "@testing-library/react";
import { createElement } from "react";
import {
  buildRectangle,
  buildCircle,
  useSketchStore,
  useEngineStore,
} from "@vcad/core";
import type { SketchSegment2D } from "@vcad/ir";
import {
  buildClosedProfileFaceGeometry,
  computeRevolveAxisSegment,
} from "@/lib/sketch-closed-face";
import { useOperationPreview } from "@/hooks/useOperationPreview";

function PreviewHarness() {
  useOperationPreview();
  return null;
}

describe("sketch closed face & revolve axis indicators", () => {
  beforeEach(() => {
    useSketchStore.getState().exitSketchMode();
    useEngineStore.getState().setPreviewMesh(null);
  });

  it("returns null face geometry for open polylines", () => {
    const open: SketchSegment2D[] = [
      { type: "Line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
      { type: "Line", start: { x: 10, y: 0 }, end: { x: 10, y: 10 } },
    ];
    const geo = buildClosedProfileFaceGeometry(
      open,
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
    );
    expect(geo).toBeNull();
  });

  it("builds closed planar face geometry for rectangles, reversed segments, and circles", () => {
    const rect = buildRectangle({ x: 0, y: 0 }, { x: 20, y: 10 });
    const rectGeo = buildClosedProfileFaceGeometry(
      rect,
      { x: 0, y: 0, z: 5 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
    );
    expect(rectGeo).not.toBeNull();
    const pos = rectGeo!.getAttribute("position");
    expect(pos.count).toBeGreaterThanOrEqual(4);
    expect(pos.getZ(0)).toBeCloseTo(5.02, 4);
    rectGeo!.dispose();

    const circle = buildCircle({ x: 5, y: 5 }, 8);
    const circleGeo = buildClosedProfileFaceGeometry(
      circle,
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
    );
    expect(circleGeo).not.toBeNull();
    expect(circleGeo!.getAttribute("position").count).toBeGreaterThan(8);
    circleGeo!.dispose();
  });

  it("computes revolve axis direction respecting flip toggle", () => {
    const segs = buildRectangle({ x: 10, y: 5 }, { x: 30, y: 15 });
    const normalAxis = computeRevolveAxisSegment(
      segs,
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      false,
    );
    expect(normalAxis.axisDir).toEqual({ x: 1, y: 0, z: 0 });
    expect(normalAxis.arrowPos[0]).toBeGreaterThan(30);

    const flippedAxis = computeRevolveAxisSegment(
      segs,
      { x: 0, y: 0, z: 0 },
      { x: 1, y: 0, z: 0 },
      true,
    );
    expect(flippedAxis.axisDir).toEqual({ x: -1, y: 0, z: 0 });
    expect(flippedAxis.arrowPos[0]).toBeLessThan(0);
  });

  it("does not evaluate 3D preview mesh when extrude or revolve sketch closes", async () => {
    const evaluateExtrudePreview = vi.fn();
    const evaluateRevolvePreview = vi.fn();
    useEngineStore.setState({
      engine: {
        evaluateExtrudePreview,
        evaluateRevolvePreview,
      } as never,
    });

    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        cb(0);
        return 1;
      });
    const cancelSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});

    try {
      useSketchStore.getState().enterSketchMode("XY");
      useSketchStore.getState().addRectangle({ x: 0, y: 0 }, { x: 10, y: 10 });
      useSketchStore.getState().beginOperation({
        kind: "extrude",
        depth: 20,
        flip: false,
        twistDeg: 0,
        scaleEnd: 1,
      });

      const { rerender } = render(createElement(PreviewHarness));
      expect(evaluateExtrudePreview).not.toHaveBeenCalled();
      expect(useEngineStore.getState().previewMesh).toBeNull();

      act(() => {
        useSketchStore.getState().beginOperation({
          kind: "revolve",
          angleDeg: 360,
          flip: false,
        });
      });
      rerender(createElement(PreviewHarness));
      expect(evaluateRevolvePreview).not.toHaveBeenCalled();
      expect(useEngineStore.getState().previewMesh).toBeNull();
    } finally {
      rafSpy.mockRestore();
      cancelSpy.mockRestore();
      useEngineStore.setState({ engine: null, previewMesh: null });
    }
  });
});
