import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildRectangle,
  useDocumentStore,
  useEngineStore,
  useParametersStore,
  useSketchStore,
} from "@vcad/core";
import type { TriangleMesh } from "@vcad/engine";

vi.mock("@vcad/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vcad/engine")>();
  return {
    ...actual,
    resolveParameters: (params: Record<string, { value: number | string }>) => {
      const out: Record<string, number> = {};
      for (const [k, p] of Object.entries(params ?? {})) {
        out[k] = typeof p.value === "number" ? p.value : Number(p.value);
      }
      return out;
    },
    evaluateExpression: (expr: string, env: Record<string, number>) => {
      const replaced = expr.replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g, (id) =>
        id in env ? String(env[id]) : id,
      );
      return Function(`"use strict"; return (${replaced});`)() as number;
    },
  };
});

import {
  buildSketchFaceAttachment,
  buildSketchExternalRef,
  projectFaceOntoSketchLine,
  syncDependentParts,
} from "@/lib/associative-sync";
import { pushPullFace } from "@/lib/face-push-pull";
import {
  inspectParallelFaces,
  applyParallelFacesDistance,
} from "@/lib/parallel-faces";
import { syncParameterBindingsNow } from "@/hooks/useParameterSync";

function makeBoxMesh(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): TriangleMesh {
  // 8 corners, 12 triangles (top face +Z at indices 0..1, bottom -Z at 2..3, +X side at 4..5)
  const positions = new Float32Array([
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, // 0..3 top +Z
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, // 4..7 bottom -Z
  ]);
  const indices = new Uint32Array([
    0, 1, 2, 0, 2, 3, // tri 0,1: +Z top
    4, 6, 5, 4, 7, 6, // tri 2,3: -Z bottom
    1, 5, 6, 1, 6, 2, // tri 4,5: +X right
    0, 3, 7, 0, 7, 4, // tri 6,7: -X left
    3, 2, 6, 3, 6, 7, // tri 8,9: +Y back
    0, 4, 5, 0, 5, 1, // tri 10,11: -Y front
  ]);
  return { positions, indices };
}

describe("associative sketch-solid bindings (A / B / C / Parallel Faces)", () => {
  beforeEach(() => {
    useSketchStore.getState().exitSketchMode();
    useParametersStore.getState().reset();
    useEngineStore.setState({ scene: null });
  });

  it("A: syncs sketch dimensional constraints when pushing/pulling an extrude side face", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 20, y: 10 });
    const updateFeatureSketch = vi.fn().mockImplementation((partId, _pl, _or, nextSegs) => {
      const s = useDocumentStore.getState();
      const p = s.parts.find((pt) => pt.id === partId) as { sketchNodeId: number };
      const node = s.document.nodes[String(p.sketchNodeId)]!;
      s.document.nodes[String(p.sketchNodeId)] = {
        ...node,
        op: { ...(node.op as any), segments: nextSegs },
      };
      return true;
    });

    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "1": {
            id: 1,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 0 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: segs,
            },
          },
          "2": {
            id: 2,
            name: "ext",
            op: {
              type: "Extrude",
              sketch: 1,
              direction: { x: 0, y: 0, z: 15 },
              twist_angle: 0,
              scale_end: 1,
            },
          },
          "3": { id: 3, name: null, op: { type: "Scale", child: 2, factor: { x: 1, y: 1, z: 1 } } },
          "4": { id: 4, name: null, op: { type: "Rotate", child: 3, angles: { x: 0, y: 0, z: 0 } } },
          "5": { id: 5, name: null, op: { type: "Translate", child: 4, offset: { x: 0, y: 0, z: 0 } } },
        },
        materials: {},
        part_materials: {},
        roots: [{ root: 5, material: "default" }],
        constraints: [],
      } as never,
      parts: [
        {
          id: "part-ext",
          name: "ext",
          kind: "extrude",
          sketchNodeId: 1,
          extrudeNodeId: 2,
          scaleNodeId: 3,
          rotateNodeId: 4,
          translateNodeId: 5,
        } as never,
      ],
      sketchConstraintsByNode: {
        1: [
          { type: "Length", line: 0, length: 20 },
          { type: "LineLineDistance", lineA: 1, lineB: 3, distance: 20 },
        ],
      },
      sketchFaceAttachments: {},
      sketchExternalRefs: {},
      parallelFaceLinks: [],
      _crdtEngine: null,
      updateFeatureSketch,
    } as never);

    useEngineStore.setState({
      scene: {
        parts: [{ mesh: makeBoxMesh(0, 0, 0, 20, 10, 15), material: "default" }],
      } as never,
    });

    // Push +X right side face (triangle index 4) outward by +5mm -> width becomes 25mm
    const res = pushPullFace("part-ext", 4, 5);
    expect(res.ok).toBe(true);
    const updatedConstraints = useDocumentStore.getState().getSketchConstraintsForPart("part-ext");
    expect(updatedConstraints[0]).toMatchObject({ type: "Length", length: 25 });
    expect(updatedConstraints[1]).toMatchObject({ type: "LineLineDistance", distance: 25 });
  });

  it("B: moves attached child face-sketch and re-solves external edge refs when parent moves/resizes", () => {
    const parentSegs = buildRectangle({ x: 0, y: 0 }, { x: 20, y: 20 });
    const childSegs = buildRectangle({ x: 2, y: 2 }, { x: 10, y: 10 });

    const updateFeatureSketch = vi.fn().mockImplementation((partId, plane, origin, nextSegs, op) => {
      const s = useDocumentStore.getState();
      const p = s.parts.find((pt) => pt.id === partId) as { sketchNodeId: number; extrudeNodeId: number };
      const skNode = s.document.nodes[String(p.sketchNodeId)]!;
      const xDir = typeof plane === "string" ? { x: 1, y: 0, z: 0 } : plane.xDir;
      const yDir = typeof plane === "string" ? { x: 0, y: 1, z: 0 } : plane.yDir;
      const normal = typeof plane === "string" ? { x: 0, y: 0, z: 1 } : plane.normal;
      s.document.nodes[String(p.sketchNodeId)] = {
        ...skNode,
        op: { type: "Sketch2D", origin, x_dir: xDir, y_dir: yDir, segments: nextSegs },
      } as never;
      const extNode = s.document.nodes[String(p.extrudeNodeId)]!;
      if (op?.kind === "extrude") {
        s.document.nodes[String(p.extrudeNodeId)] = {
          ...extNode,
          op: {
            ...(extNode.op as any),
            direction: {
              x: normal.x * op.depth,
              y: normal.y * op.depth,
              z: normal.z * op.depth,
            },
          },
        } as never;
      }
      return true;
    });

    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "1": {
            id: 1,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 0 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: parentSegs,
            },
          },
          "2": {
            id: 2,
            name: "parent",
            op: { type: "Extrude", sketch: 1, direction: { x: 0, y: 0, z: 20 }, twist_angle: 0, scale_end: 1 },
          },
          "3": { id: 3, name: null, op: { type: "Scale", child: 2, factor: { x: 1, y: 1, z: 1 } } },
          "4": { id: 4, name: null, op: { type: "Rotate", child: 3, angles: { x: 0, y: 0, z: 0 } } },
          "5": { id: 5, name: null, op: { type: "Translate", child: 4, offset: { x: 0, y: 0, z: 0 } } },
          "11": {
            id: 11,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 20 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: childSegs,
            },
          },
          "12": {
            id: 12,
            name: "child",
            op: { type: "Extrude", sketch: 11, direction: { x: 0, y: 0, z: 10 }, twist_angle: 0, scale_end: 1 },
          },
          "13": { id: 13, name: null, op: { type: "Scale", child: 12, factor: { x: 1, y: 1, z: 1 } } },
          "14": { id: 14, name: null, op: { type: "Rotate", child: 13, angles: { x: 0, y: 0, z: 0 } } },
          "15": { id: 15, name: null, op: { type: "Translate", child: 14, offset: { x: 0, y: 0, z: 0 } } },
        },
        materials: {},
        part_materials: {},
        roots: [{ root: 5, material: "default" }, { root: 15, material: "default" }],
        constraints: [],
      } as never,
      parts: [
        {
          id: "part-parent",
          name: "parent",
          kind: "extrude",
          sketchNodeId: 1,
          extrudeNodeId: 2,
          scaleNodeId: 3,
          rotateNodeId: 4,
          translateNodeId: 5,
        } as never,
        {
          id: "part-child",
          name: "child",
          kind: "extrude",
          sketchNodeId: 11,
          extrudeNodeId: 12,
          scaleNodeId: 13,
          rotateNodeId: 14,
          translateNodeId: 15,
        } as never,
      ],
      sketchConstraintsByNode: {},
      sketchFaceAttachments: {},
      sketchExternalRefs: {},
      parallelFaceLinks: [],
      _crdtEngine: null,
      updateFeatureSketch,
    } as never);

    const attachment = buildSketchFaceAttachment(
      {
        partId: "part-parent",
        faceIndex: 0,
        normal: { x: 0, y: 0, z: 1 },
        centroid: { x: 0, y: 0, z: 20 },
      },
      {
        type: "face",
        origin: { x: 0, y: 0, z: 20 },
        xDir: { x: 1, y: 0, z: 0 },
        yDir: { x: 0, y: 1, z: 0 },
        normal: { x: 0, y: 0, z: 1 },
      },
    );
    expect(attachment?.anchorMode).toBe("extrude-top-cap");
    useDocumentStore.getState().setSketchFaceAttachment("part-child", attachment);

    // Also attach an external reference on child segment 4 pointing to parent's x=0 edge
    const extRef = buildSketchExternalRef(
      "part-parent",
      "edge",
      { x: 0, y: 0, z: 20 },
      { x: 0, y: 20, z: 20 },
    );
    useDocumentStore.getState().setSketchExternalRefs("part-child", [extRef]);
    useDocumentStore.getState().persistSketchConstraints("part-child", [
      { type: "LineLineDistance", lineA: 4, lineB: 3, distance: 2 },
    ]);

    // Increase parent Extrude depth to 45 AND translate parent +10 in X
    const st = useDocumentStore.getState();
    st.document.nodes["2"] = {
      ...st.document.nodes["2"]!,
      op: { type: "Extrude", sketch: 1, direction: { x: 0, y: 0, z: 45 }, twist_angle: 0, scale_end: 1 },
    } as never;
    st.document.nodes["5"] = {
      ...st.document.nodes["5"]!,
      op: { type: "Translate", child: 4, offset: { x: 10, y: 0, z: 0 } },
    } as never;

    syncDependentParts("part-parent");

    const updatedChildSk = (useDocumentStore.getState().document.nodes["11"]!.op as any);
    expect(updatedChildSk.origin.z).toBeCloseTo(45, 4);
    expect(updatedChildSk.origin.x).toBeCloseTo(10, 4);
  });

  it("C: drives both sketch constraint length and extrude depth from a single parameter", () => {
    const segs = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 8 });
    const setFeatureParam = vi.fn();
    const updateFeatureSketch = vi.fn().mockImplementation((partId, _pl, _or, nextSegs) => {
      const s = useDocumentStore.getState();
      const p = s.parts.find((pt) => pt.id === partId) as { sketchNodeId: number };
      const node = s.document.nodes[String(p.sketchNodeId)]!;
      s.document.nodes[String(p.sketchNodeId)] = {
        ...node,
        op: { ...(node.op as any), segments: nextSegs },
      };
      return true;
    });

    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "1": {
            id: 1,
            name: null,
            op: {
              type: "Sketch2D",
              origin: { x: 0, y: 0, z: 0 },
              x_dir: { x: 1, y: 0, z: 0 },
              y_dir: { x: 0, y: 1, z: 0 },
              segments: segs,
            },
          },
          "2": {
            id: 2,
            name: "ext",
            op: { type: "Extrude", sketch: 1, direction: { x: 0, y: 0, z: 5 }, twist_angle: 0, scale_end: 1 },
          },
        },
        materials: {},
        part_materials: {},
        roots: [{ root: 2, material: "default" }],
        constraints: [],
      } as never,
      parts: [
        { id: "part-param", name: "ext", kind: "extrude", sketchNodeId: 1, extrudeNodeId: 2 } as never,
      ],
      sketchConstraintsByNode: {
        1: [{ type: "Length", line: 0, length: 10 }],
      },
      sketchFaceAttachments: {},
      sketchExternalRefs: {},
      parallelFaceLinks: [],
      _crdtEngine: null,
      updateFeatureSketch,
      setFeatureParam,
    } as never);

    useParametersStore.getState().setParameter("w", { value: 24 } as any);
    useParametersStore.getState().setBinding(1, "constraint.0.length", "w");
    useParametersStore.getState().setBinding(2, "feature.depth", "w * 0.5");

    syncParameterBindingsNow();

    expect(useDocumentStore.getState().getSketchConstraintsForPart("part-param")[0]).toMatchObject({
      type: "Length",
      length: 24,
    });
    const sk = useDocumentStore.getState().document.nodes["1"]!.op as any;
    const len0 = Math.hypot(
      sk.segments[0].end.x - sk.segments[0].start.x,
      sk.segments[0].end.y - sk.segments[0].start.y,
    );
    expect(len0).toBeCloseTo(24, 3);
    expect(setFeatureParam).toHaveBeenCalledWith("part-param", "depth", { F64: 12 });
  });

  it("D: measures and binds parallel 3D face distance across two parts", () => {
    const setTranslation = vi.fn().mockImplementation((partId, offset) => {
      const s = useDocumentStore.getState();
      const p = s.parts.find((pt) => pt.id === partId)!;
      s.document.nodes[String(p.translateNodeId)] = {
        id: p.translateNodeId,
        name: null,
        op: { type: "Translate", child: p.rotateNodeId, offset },
      } as never;
    });

    useDocumentStore.setState({
      document: {
        version: "0.1",
        nodes: {
          "3": { id: 3, name: null, op: { type: "Scale", child: 1, factor: { x: 1, y: 1, z: 1 } } },
          "4": { id: 4, name: null, op: { type: "Rotate", child: 3, angles: { x: 0, y: 0, z: 0 } } },
          "5": { id: 5, name: null, op: { type: "Translate", child: 4, offset: { x: 0, y: 0, z: 0 } } },
          "13": { id: 13, name: null, op: { type: "Scale", child: 11, factor: { x: 1, y: 1, z: 1 } } },
          "14": { id: 14, name: null, op: { type: "Rotate", child: 13, angles: { x: 0, y: 0, z: 0 } } },
          "15": { id: 15, name: null, op: { type: "Translate", child: 14, offset: { x: 0, y: 0, z: 0 } } },
        },
        materials: {},
        part_materials: {},
        roots: [],
        constraints: [],
      } as never,
      parts: [
        { id: "box-a", name: "A", kind: "cube", primitiveNodeId: 1, scaleNodeId: 3, rotateNodeId: 4, translateNodeId: 5 } as never,
        { id: "box-b", name: "B", kind: "cube", primitiveNodeId: 11, scaleNodeId: 13, rotateNodeId: 14, translateNodeId: 15 } as never,
      ],
      sketchConstraintsByNode: {},
      sketchFaceAttachments: {},
      sketchExternalRefs: {},
      parallelFaceLinks: [],
      _crdtEngine: null,
      setTranslation,
    } as never);

    useEngineStore.setState({
      scene: {
        parts: [
          { mesh: makeBoxMesh(0, 0, 0, 10, 10, 10), material: "default" },
          { mesh: makeBoxMesh(0, 0, 20, 10, 10, 30), material: "default" },
        ],
      } as never,
    });

    // Face 0 on box-a is top (+Z=10), Face 2 on box-b is bottom (-Z=20) -> 10mm gap
    const info = inspectParallelFaces("box-a", 0, "box-b", 2);
    expect(info?.parallel).toBe(true);
    expect(info?.distance).toBeCloseTo(10, 4);

    // Set gap to 25mm and lock link -> box-b shifts +15mm along +Z
    const applied = applyParallelFacesDistance("box-a", 0, "box-b", 2, 25, { lockLink: true });
    expect(applied.ok).toBe(true);
    expect(setTranslation).toHaveBeenCalledWith("box-b", { x: 0, y: 0, z: 15 });
    expect(useDocumentStore.getState().parallelFaceLinks).toHaveLength(1);

    // Move box-a by +5mm in Z -> syncDependentParts shifts box-b by +5mm to z=20
    const st = useDocumentStore.getState();
    st.document.nodes["5"] = {
      id: 5,
      name: null,
      op: { type: "Translate", child: 4, offset: { x: 0, y: 0, z: 5 } },
    } as never;
    syncDependentParts("box-a");
    expect(setTranslation).toHaveBeenLastCalledWith("box-b", { x: 0, y: 0, z: 20 });
  });

  it("projects vertical 3D solid face directly onto sketch plane for constraint picking without Fixed anchors", () => {
    const proj = projectFaceOntoSketchLine(
      { x: -10, y: 0, z: 25 },
      { x: 1, y: 0, z: 0 },
      [
        { x: -10, y: -10, z: 0 },
        { x: -10, y: 10, z: 0 },
        { x: -10, y: 10, z: 50 },
        { x: -10, y: -10, z: 50 },
      ],
      { x: -10, y: 2, z: 12 },
      "XY",
      { x: 0, y: 0, z: 0 },
    );
    expect(proj.seg2d.start.x).toBeCloseTo(-10, 4);
    expect(proj.seg2d.end.x).toBeCloseTo(-10, 4);
    expect(Math.min(proj.seg2d.start.y, proj.seg2d.end.y)).toBeCloseTo(-10, 4);
    expect(Math.max(proj.seg2d.start.y, proj.seg2d.end.y)).toBeCloseTo(10, 4);

    useSketchStore.getState().enterSketchMode("XY");
    useSketchStore.getState().addRectangle({ x: 10, y: -5 }, { x: 20, y: 5 });
    useSketchStore.getState().setConstraintTool("lineLineDistance");
    const refIdx = useSketchStore.getState().addExternalReference(
      buildSketchExternalRef("pillar", "edge", proj.worldStart, proj.worldEnd),
      proj.seg2d,
      { keepTool: true, selectAs: "line" },
    );
    expect(useSketchStore.getState().constraints).toEqual([]);
    useSketchStore.getState().toggleSegmentSelection(3);
    const ok = useSketchStore.getState().applyActiveConstraint({ distance: 30 });
    expect(ok).toBe(true);
    const segs = useSketchStore.getState().segments;
    expect(useSketchStore.getState().constraints).toHaveLength(1);
    expect(segs[refIdx]!.start.x).toBeCloseTo(-10, 4);
    expect(segs[3]!.start.x).toBeCloseTo(20, 2);
  });
});
