import { beforeAll, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { getKernelWasm } from "@vcad/engine";
import {
  buildRectangle,
  buildVcadFileFromState,
  getPartTransform,
  parseVcadFile,
  partitionSketchSegmentsAndRemap,
  serializeDocument,
  useDocumentStore,
  useEngineStore,
  useSketchStore,
} from "@vcad/core";
import {
  openSketchEditorForPart,
  updatePartSketchConstraint,
} from "@/lib/edit-feature-sketch";
import {
  buildSketchExternalRef,
  projectExternalRefToSketch2D,
  syncDependentParts,
} from "@/lib/associative-sync";
import { useParameterSync } from "@/hooks/useParameterSync";

type CrdtEngineCtor = Parameters<
  ReturnType<typeof useDocumentStore.getState>["_initCrdt"]
>[0];
let Engine: CrdtEngineCtor | undefined;
beforeAll(async () => {
  const wasm = (await getKernelWasm()) as unknown as {
    WasmDocumentEngine?: CrdtEngineCtor;
  };
  Engine = wasm.WasmDocumentEngine;
});

describe("associative solid-sketch constraints with real WASM CRDT", () => {
  it("preserves external-ref constraints and rigid solid shape across 3D edit, secondary sketch edit, and parent move", () => {
    const docStore = useDocumentStore.getState();
    docStore._initCrdt(Engine!);

    // Part 1: pillar initially at [0,10]x[0,10], translated to world x=[30,40]
    const segs1 = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 10 });
    const p1 = docStore.addExtrude("XY", { x: 0, y: 0, z: 0 }, segs1, { x: 0, y: 0, z: 30 })!;
    useDocumentStore.getState().setTranslation(p1, { x: 30, y: 0, z: 0 });

    // Sketch for Part 2: 10x10 rectangle at [10,20]x[0,10], right edge (idx 1, x=20) constrained 10mm from p1 left edge (x=30)
    const sk = useSketchStore.getState();
    sk.enterSketchMode("XY");
    sk.addRectangle({ x: 10, y: 0 }, { x: 20, y: 10 });
    const ref = buildSketchExternalRef(p1, "edge", { x: 30, y: 0, z: 0 }, { x: 30, y: 10, z: 0 });
    const p1Part = useDocumentStore.getState().parts.find((p) => p.id === p1)!;
    const refSeg = projectExternalRefToSketch2D(
      useDocumentStore.getState().document,
      p1Part,
      ref,
      "XY",
      { x: 0, y: 0, z: 0 },
    );
    const refIdx = sk.addExternalReference(ref, refSeg);
    useSketchStore.setState({ constraintTool: "lineLineDistance" });
    useSketchStore.getState().selectSegments([1, refIdx]);
    expect(useSketchStore.getState().applyActiveConstraint({ distance: 10 })).toBe(true);

    const skCommitted = useSketchStore.getState();
    const partCommit = partitionSketchSegmentsAndRemap(
      skCommitted.segments,
      skCommitted.referenceSegmentIndices,
      skCommitted.constraints,
    );
    const commitSegs = partCommit.closed
      ? partCommit.orderedSolidSegments
      : partCommit.solidSegments;
    const p2 = useDocumentStore
      .getState()
      .addExtrude(skCommitted.plane, skCommitted.origin, commitSegs, { x: 0, y: 0, z: 20 })!;
    useDocumentStore.getState().persistSketchConstraints(p2, partCommit.remappedConstraints);
    const orderedRefs = partCommit.keptRefOrder
      .map((origIdx) => skCommitted.externalRefs[skCommitted.referenceSegmentIndices.indexOf(origIdx)])
      .filter((r): r is NonNullable<typeof r> => r != null);
    useDocumentStore.getState().setSketchExternalRefs(p2, orderedRefs);
    useSketchStore.getState().exitSketchMode();

    expect(useDocumentStore.getState().getSketchConstraintsForPart(p2)).toHaveLength(1);

    // 1. Edit distance on 3D solid from 10 -> 15 and check rigid shape preservation (width stays 10)
    expect(updatePartSketchConstraint(p2, 0, { distance: 15 })).toBe(true);
    expect(useDocumentStore.getState().getSketchConstraintsForPart(p2)[0]).toMatchObject({
      type: "LineLineDistance",
      distance: 15,
    });
    const skNodeId = (useDocumentStore.getState().parts.find((p) => p.id === p2) as { sketchNodeId: number }).sketchNodeId;
    const skAfterEdit = useDocumentStore.getState().document.nodes[String(skNodeId)]!.op;
    expect(skAfterEdit.type).toBe("Sketch2D");
    if (skAfterEdit.type === "Sketch2D") {
      // Right edge at x=15 (30 - 15), left edge at x=5 (10mm width preserved!)
      expect(skAfterEdit.segments[1]!.start.x).toBeCloseTo(15, 2);
      expect(skAfterEdit.segments[3]!.start.x).toBeCloseTo(5, 2);
    }

    // 2. Translate p2 along X (+5) and edit distance to 12 in world space -> world right edge moves to 18 (local 13)
    useDocumentStore.getState().setTranslation(p2, { x: 5, y: 0, z: 0 });
    expect(updatePartSketchConstraint(p2, 0, { distance: 12 })).toBe(true);
    const skAfterTranslateEdit = useDocumentStore.getState().document.nodes[String(skNodeId)]!.op;
    if (skAfterTranslateEdit.type === "Sketch2D") {
      expect(skAfterTranslateEdit.segments[1]!.start.x + 5).toBeCloseTo(18, 2);
      expect(skAfterTranslateEdit.segments[3]!.start.x + 5).toBeCloseTo(8, 2);
    }

    // 3. Secondary sketch edit preserves LineLineDistance & allows adding additional visible constraints
    expect(openSketchEditorForPart(useDocumentStore.getState().parts.find((p) => p.id === p2)!)).toBe(true);
    expect(useSketchStore.getState().constraints).toHaveLength(1);
    expect(useSketchStore.getState().externalRefs).toHaveLength(1);

    useSketchStore.getState().selectSegments([0]);
    useSketchStore.getState().applyLength(14);
    const skReedit = useSketchStore.getState();
    const recommit = partitionSketchSegmentsAndRemap(
      skReedit.segments,
      skReedit.referenceSegmentIndices,
      skReedit.constraints,
    );
    expect(
      useDocumentStore.getState().updateFeatureSketch(
        p2,
        skReedit.plane,
        skReedit.origin,
        recommit.closed ? recommit.orderedSolidSegments : recommit.solidSegments,
        skReedit.pendingOperation!,
      ),
    ).toBe(true);
    useDocumentStore.getState().persistSketchConstraints(p2, recommit.remappedConstraints);
    useSketchStore.getState().exitSketchMode();

    expect(useDocumentStore.getState().getSketchConstraintsForPart(p2)).toHaveLength(2);

    // 4. Move parent p1 by +15 along X (to world x=45) -> syncDependentParts moves p2 & keeps ALL constraints!
    useDocumentStore.getState().setTranslation(p1, { x: 45, y: 0, z: 0 });
    syncDependentParts(p1);

    const finalConstraints = useDocumentStore.getState().getSketchConstraintsForPart(p2);
    expect(finalConstraints).toHaveLength(2);
    expect(finalConstraints.some((c) => c.type === "LineLineDistance" && c.distance === 12)).toBe(true);
    expect(finalConstraints.some((c) => c.type === "Length" && c.length === 14)).toBe(true);

    const skAfterParentMove = useDocumentStore.getState().document.nodes[String(skNodeId)]!.op;
    if (skAfterParentMove.type === "Sketch2D") {
      // p1 left edge moved to world x=45 -> p2 right edge moves to world x=33 (45 - 12);
      // bottom edge preserves Length=14 (BL at 19), top edge preserves its 10mm width (TL at 23).
      expect(skAfterParentMove.segments[1]!.start.x + 5).toBeCloseTo(33, 2);
      expect(skAfterParentMove.segments[3]!.end.x + 5).toBeCloseTo(19, 2);
      expect(skAfterParentMove.segments[3]!.start.x + 5).toBeCloseTo(23, 2);
    }
  });

  it("automatically syncs dependent extrude when primitive cube parent moves via useParameterSync", () => {
    useEngineStore.setState({ engineReady: true });
    const { unmount } = renderHook(() => useParameterSync());
    try {
      const docStore = useDocumentStore.getState();
      docStore._initCrdt(Engine!);

      const cubeId = docStore.addPrimitive("cube");
      const cubePart = useDocumentStore.getState().parts.find((p) => p.id === cubeId)!;

      const sk = useSketchStore.getState();
      sk.enterSketchMode("XY");
      sk.addRectangle({ x: -20, y: 0 }, { x: -10, y: 20 });
      const ref = buildSketchExternalRef(
        cubeId,
        "edge",
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 20, z: 0 },
      );
      const refSeg = projectExternalRefToSketch2D(
        useDocumentStore.getState().document,
        cubePart,
        ref,
        "XY",
        { x: 0, y: 0, z: 0 },
      );
      const refIdx = sk.addExternalReference(ref, refSeg);
      useSketchStore.setState({ constraintTool: "lineLineDistance" });
      useSketchStore.getState().selectSegments([1, refIdx]);
      expect(useSketchStore.getState().applyActiveConstraint({ distance: 10 })).toBe(true);

      const skC = useSketchStore.getState();
      const partCommit = partitionSketchSegmentsAndRemap(
        skC.segments,
        skC.referenceSegmentIndices,
        skC.constraints,
      );
      const extId = useDocumentStore
        .getState()
        .addExtrude(
          skC.plane,
          skC.origin,
          partCommit.closed ? partCommit.orderedSolidSegments : partCommit.solidSegments,
          { x: 0, y: 0, z: 20 },
        )!;
      useDocumentStore.getState().persistSketchConstraints(extId, partCommit.remappedConstraints);
      const orderedRefs = partCommit.keptRefOrder
        .map((origIdx) => skC.externalRefs[skC.referenceSegmentIndices.indexOf(origIdx)])
        .filter((r): r is NonNullable<typeof r> => r != null);
      useDocumentStore.getState().setSketchExternalRefs(extId, orderedRefs);
      useSketchStore.getState().exitSketchMode();

      useDocumentStore.getState().setTranslation(cubeId, { x: 0, y: -20, z: 0 });
      useDocumentStore.getState().setTranslation(cubeId, { x: 30, y: -20, z: 0 });

      const extPart = useDocumentStore.getState().parts.find((p) => p.id === extId)!;
      const extSk = useDocumentStore.getState().document.nodes[
        String((extPart as { sketchNodeId: number }).sketchNodeId)
      ]!.op;
      expect(extSk.type).toBe("Sketch2D");
      if (extSk.type === "Sketch2D") {
        expect(extSk.segments[1]!.start.x).toBeCloseTo(20, 2);
      }
      expect(useDocumentStore.getState().getSketchConstraintsForPart(extId)).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it("allows moving a dependent extrude along the constrained axis with useParameterSync active", async () => {
    useEngineStore.setState({ engineReady: true });
    const wasm = (await getKernelWasm()) as unknown as {
      WasmDocumentEngine?: CrdtEngineCtor;
      IncrementalEvaluator?: new () => {
        evaluate: (
          docJson: string,
          skip: boolean,
        ) => { parts: Array<{ mesh: { positions: Float32Array | number[] } }> };
      };
    };
    const { unmount } = renderHook(() => useParameterSync());
    try {
      const docStore = useDocumentStore.getState();
      docStore._initCrdt(wasm.WasmDocumentEngine!);
      docStore.newDocument("test-move-constrained", "Move Constrained");

      // Part 1 on the left: [-30, 0] x [-20, 0], depth 20
      const p1 = docStore.addExtrude(
        "XY",
        { x: 0, y: 0, z: 0 },
        buildRectangle({ x: -30, y: -20 }, { x: 0, y: 0 }),
        { x: 0, y: 0, z: 20 },
      )!;
      const p1Part = useDocumentStore.getState().parts.find((p) => p.id === p1)!;

      // Part 2 on the right: [10, 40] x [-20, 0], right edge (idx 1) constrained 30mm from p1 right edge (x=0)
      const sk = useSketchStore.getState();
      sk.enterSketchMode("XY");
      sk.addRectangle({ x: 10, y: -20 }, { x: 40, y: 0 });
      const ref = buildSketchExternalRef(
        p1,
        "edge",
        { x: 0, y: -20, z: 0 },
        { x: 0, y: 0, z: 0 },
      );
      const refSeg = projectExternalRefToSketch2D(
        useDocumentStore.getState().document,
        p1Part,
        ref,
        "XY",
        { x: 0, y: 0, z: 0 },
      );
      const refIdx = sk.addExternalReference(ref, refSeg);
      useSketchStore.setState({ constraintTool: "lineLineDistance" });
      useSketchStore.getState().selectSegments([1, refIdx]);
      expect(useSketchStore.getState().applyActiveConstraint({ distance: 30 })).toBe(true);

      const skC = useSketchStore.getState();
      const partCommit = partitionSketchSegmentsAndRemap(
        skC.segments,
        skC.referenceSegmentIndices,
        skC.constraints,
      );
      const p2 = useDocumentStore
        .getState()
        .addExtrude(
          skC.plane,
          skC.origin,
          partCommit.closed ? partCommit.orderedSolidSegments : partCommit.solidSegments,
          { x: 0, y: 0, z: 20 },
        )!;
      useDocumentStore.getState().persistSketchConstraints(p2, partCommit.remappedConstraints);
      const orderedRefs = partCommit.keptRefOrder
        .map((origIdx) => skC.externalRefs[skC.referenceSegmentIndices.indexOf(origIdx)])
        .filter((r): r is NonNullable<typeof r> => r != null);
      useDocumentStore.getState().setSketchExternalRefs(p2, orderedRefs);
      useSketchStore.getState().exitSketchMode();

      const inc = new wasm.IncrementalEvaluator!();
      const readP2Bounds = () => {
        const state = useDocumentStore.getState();
        const p2Idx = state.parts.findIndex((p) => p.id === p2);
        const scene = inc.evaluate(JSON.stringify(state.document), true);
        const pos = scene.parts[p2Idx]!.mesh.positions;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (let i = 0; i < pos.length; i += 3) {
          minX = Math.min(minX, pos[i]!);
          maxX = Math.max(maxX, pos[i]!);
          minY = Math.min(minY, pos[i + 1]!);
          maxY = Math.max(maxY, pos[i + 1]!);
        }
        return { minX, maxX, minY, maxY };
      };

      const p2PartBefore = useDocumentStore.getState().parts.find((p) => p.id === p2)!;
      const p2SketchBefore = useDocumentStore.getState().document.nodes[
        String((p2PartBefore as { sketchNodeId: number }).sketchNodeId)
      ]!.op;
      expect(p2SketchBefore.type).toBe("Sketch2D");
      const beforeSeg1X =
        p2SketchBefore.type === "Sketch2D" ? p2SketchBefore.segments[1]!.start.x : 0;

      const before = readP2Bounds();
      expect(before.maxX).toBeGreaterThan(20);

      // Translate Part 2 along both the constrained X axis (+40) and unconstrained Y axis (+15)
      useDocumentStore.getState().setTranslation(p2, { x: 40, y: 15, z: 0 });

      const after = readP2Bounds();
      expect(after.minX - before.minX).toBeCloseTo(40, 2);
      expect(after.maxX - before.maxX).toBeCloseTo(40, 2);
      expect(after.minY - before.minY).toBeCloseTo(15, 2);
      expect(after.maxY - before.maxY).toBeCloseTo(15, 2);

      const p2Part = useDocumentStore.getState().parts.find((p) => p.id === p2)!;
      const p2Sketch = useDocumentStore.getState().document.nodes[
        String((p2Part as { sketchNodeId: number }).sketchNodeId)
      ]!.op;
      expect(p2Sketch.type).toBe("Sketch2D");
      if (p2Sketch.type === "Sketch2D") {
        // Local sketch geometry must not be inverted/cancelled out when moving p2
        expect(p2Sketch.segments[1]!.start.x).toBeCloseTo(beforeSeg1X, 4);
      }
      expect(useDocumentStore.getState().getSketchConstraintsForPart(p2)).toHaveLength(1);
      expect(useDocumentStore.getState().getSketchExternalRefsForPart(p2)).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it("keeps 10mm parallel distance bidirectionally when moving either part (external ref & parallel face link)", () => {
    const docStore = useDocumentStore.getState();
    docStore._initCrdt(Engine!);
    docStore.newDocument("test-4", "Bidirectional Test");
    useEngineStore.setState({ engineReady: true });

    const { unmount } = renderHook(() => useParameterSync());
    try {
      // p1 initially at x=[30,40], y=[0,10]
      const segs1 = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 10 });
      const p1 = docStore.addExtrude("XY", { x: 0, y: 0, z: 0 }, segs1, { x: 0, y: 0, z: 20 })!;
      useDocumentStore.getState().setTranslation(p1, { x: 30, y: 0, z: 0 });

      // p2 initially at x=[10,20], y=[0,10], right edge constrained 10mm from p1 left edge (x=30)
      const sk = useSketchStore.getState();
      sk.enterSketchMode("XY");
      sk.addRectangle({ x: 10, y: 0 }, { x: 20, y: 10 });
      const ref = buildSketchExternalRef(p1, "edge", { x: 30, y: 0, z: 0 }, { x: 30, y: 10, z: 0 });
      const p1Part = useDocumentStore.getState().parts.find((p) => p.id === p1)!;
      const refSeg = projectExternalRefToSketch2D(
        useDocumentStore.getState().document,
        p1Part,
        ref,
        "XY",
        { x: 0, y: 0, z: 0 },
      );
      const refIdx = sk.addExternalReference(ref, refSeg);
      useSketchStore.setState({ constraintTool: "lineLineDistance" });
      useSketchStore.getState().selectSegments([1, refIdx]);
      expect(useSketchStore.getState().applyActiveConstraint({ distance: 10 })).toBe(true);

      const skState = useSketchStore.getState();
      const partCommit = partitionSketchSegmentsAndRemap(
        skState.segments,
        skState.referenceSegmentIndices,
        skState.constraints,
      );
      const p2 = useDocumentStore
        .getState()
        .addExtrude(
          "XY",
          { x: 0, y: 0, z: 0 },
          partCommit.closed ? partCommit.orderedSolidSegments : partCommit.solidSegments,
          { x: 0, y: 0, z: 20 },
        )!;
      useDocumentStore.getState().persistSketchConstraints(p2, partCommit.remappedConstraints);
      const orderedRefs = partCommit.keptRefOrder
        .map((origIdx) => skState.externalRefs[skState.referenceSegmentIndices.indexOf(origIdx)])
        .filter((r): r is NonNullable<typeof r> => r != null);
      useDocumentStore.getState().setSketchExternalRefs(p2, orderedRefs);
      useSketchStore.getState().exitSketchMode();

      // Move p2 by (+25, +8, 0): p1 must follow by +25 in X (and 0 in Y) so parallel gap remains 10mm
      useDocumentStore.getState().setTranslation(p2, { x: 25, y: 8, z: 0 });

      const stAfterMoveB = useDocumentStore.getState();
      const p1AfterB = stAfterMoveB.parts.find((p) => p.id === p1)!;
      const tP1 = getPartTransform(stAfterMoveB.document, p1AfterB);
      expect(tP1.translation.x).toBeCloseTo(55, 2); // 30 + 25 -> p1 left edge at 55, p2 right edge at 45 => 10mm
      expect(tP1.translation.y).toBeCloseTo(0, 2);

      // Now move p1 back by -15 in X (55 -> 40): p2 must follow by -15 in X (25 -> 10)
      useDocumentStore.getState().setTranslation(p1, { x: 40, y: 0, z: 0 });
      const stAfterMoveA = useDocumentStore.getState();
      const p2AfterA = stAfterMoveA.parts.find((p) => p.id === p2)!;
      const p2Sk = stAfterMoveA.document.nodes[String((p2AfterA as { sketchNodeId: number }).sketchNodeId)]!.op;
      expect(p2Sk.type).toBe("Sketch2D");
      if (p2Sk.type === "Sketch2D") {
        const rightEdgeX =
          p2Sk.segments[1]!.start.x + getPartTransform(stAfterMoveA.document, p2AfterA).translation.x;
        expect(rightEdgeX).toBeCloseTo(30, 2); // p1 left edge 40 - 10 = 30
      }

      // Also verify bidirectional parallelFaceLinks when moving partB
      const cubeA = useDocumentStore.getState().addPrimitive("cube");
      const cubeB = useDocumentStore.getState().addPrimitive("cube");
      useDocumentStore.getState().setTranslation(cubeB, { x: 20, y: 0, z: 0 });
      useDocumentStore.getState().addParallelFaceLink({
        partIdA: cubeA,
        partIdB: cubeB,
        localNormalA: { x: 1, y: 0, z: 0 },
        localOriginA: { x: 10, y: 0, z: 0 },
        localOriginB: { x: 0, y: 0, z: 0 },
        distance: 10,
      });
      // Move cubeB to x=35 => cubeA must move to x=15 so (35 + 0) - (15 + 10) = 10mm
      useDocumentStore.getState().setTranslation(cubeB, { x: 35, y: 5, z: 0 });
      const stLink = useDocumentStore.getState();
      const tCubeA = getPartTransform(stLink.document, stLink.parts.find((p) => p.id === cubeA)!);
      expect(tCubeA.translation.x).toBeCloseTo(15, 3);
      expect(tCubeA.translation.y).toBeCloseTo(0, 3);
    } finally {
      unmount();
    }
  });

  it("persists sketch constraints (including LineLineDistance value), external refs, face attachments, and parallel links across CRDT save/reload", () => {
    const docStore = useDocumentStore.getState();
    docStore._initCrdt(Engine!);
    docStore.newDocument("test-5", "Persistence Test");

    const segs1 = buildRectangle({ x: 0, y: 0 }, { x: 10, y: 10 });
    const p1 = docStore.addExtrude("XY", { x: 0, y: 0, z: 0 }, segs1, { x: 0, y: 0, z: 20 })!;
    useDocumentStore.getState().setTranslation(p1, { x: 30, y: 0, z: 0 });

    const sk = useSketchStore.getState();
    sk.enterSketchMode("XY");
    sk.addRectangle({ x: 10, y: 0 }, { x: 20, y: 10 });
    const ref = buildSketchExternalRef(p1, "edge", { x: 30, y: 0, z: 0 }, { x: 30, y: 10, z: 0 });
    const p1Part = useDocumentStore.getState().parts.find((p) => p.id === p1)!;
    const refSeg = projectExternalRefToSketch2D(
      useDocumentStore.getState().document,
      p1Part,
      ref,
      "XY",
      { x: 0, y: 0, z: 0 },
    );
    const refIdx = sk.addExternalReference(ref, refSeg);
    useSketchStore.setState({ constraintTool: "lineLineDistance" });
    useSketchStore.getState().selectSegments([1, refIdx]);
    expect(useSketchStore.getState().applyActiveConstraint({ distance: 10 })).toBe(true);

    const skState = useSketchStore.getState();
    const partCommit = partitionSketchSegmentsAndRemap(
      skState.segments,
      skState.referenceSegmentIndices,
      skState.constraints,
    );
    const p2 = useDocumentStore
      .getState()
      .addExtrude(
        "XY",
        { x: 0, y: 0, z: 0 },
        partCommit.closed ? partCommit.orderedSolidSegments : partCommit.solidSegments,
        { x: 0, y: 0, z: 20 },
      )!;
    useDocumentStore.getState().persistSketchConstraints(p2, partCommit.remappedConstraints);
    const orderedRefs = partCommit.keptRefOrder
      .map((origIdx) => skState.externalRefs[skState.referenceSegmentIndices.indexOf(origIdx)])
      .filter((r): r is NonNullable<typeof r> => r != null);
    useDocumentStore.getState().setSketchExternalRefs(p2, orderedRefs);
    useDocumentStore.getState().setSketchFaceAttachment(p2, {
      targetPartId: p1,
      anchorMode: "extrude-top-cap",
      localOrigin: { x: 0, y: 0, z: 20 },
      localNormal: { x: 0, y: 0, z: 1 },
      localXDir: { x: 1, y: 0, z: 0 },
      localYDir: { x: 0, y: 1, z: 0 },
    });
    useDocumentStore.getState().addParallelFaceLink({
      partIdA: p1,
      partIdB: p2,
      localNormalA: { x: 1, y: 0, z: 0 },
      localOriginA: { x: 0, y: 0, z: 0 },
      localOriginB: { x: 20, y: 0, z: 0 },
      distance: 10,
    });
    useSketchStore.getState().exitSketchMode();

    // Round-trip through BOTH IndexedDB VcadFileCrdt snapshot AND text serializeDocument/parseVcadFile
    const vcadFile = buildVcadFileFromState(useDocumentStore.getState());
    expect(vcadFile).not.toBeNull();
    expect(vcadFile!.kind).toBe("crdt");
    const serializedText = serializeDocument(useDocumentStore.getState());
    const parsedFile = parseVcadFile(serializedText);
    expect(parsedFile.kind).toBe("crdt");

    // Simulate clean restart
    useDocumentStore.getState().newDocument("fresh-restart", "Fresh");
    expect(useDocumentStore.getState().parallelFaceLinks).toHaveLength(0);
    useDocumentStore.getState().loadDocument(parsedFile);

    const reloaded = useDocumentStore.getState();
    const restoredConstraints = reloaded.getSketchConstraintsForPart(p2);
    expect(restoredConstraints).toHaveLength(1);
    expect(restoredConstraints[0]).toMatchObject({
      type: "LineLineDistance",
      distance: 10,
    });
    expect(reloaded.getSketchExternalRefsForPart(p2)).toHaveLength(1);
    expect(reloaded.getSketchFaceAttachmentForPart(p2)).toMatchObject({
      targetPartId: p1,
      anchorMode: "extrude-top-cap",
    });
    expect(reloaded.parallelFaceLinks).toHaveLength(1);
    expect(reloaded.parallelFaceLinks[0]).toMatchObject({
      partIdA: p1,
      partIdB: p2,
      distance: 10,
    });

    // Updating constraint value after reload still works
    expect(updatePartSketchConstraint(p2, 0, { distance: 18 })).toBe(true);
    expect(useDocumentStore.getState().getSketchConstraintsForPart(p2)[0]).toMatchObject({
      type: "LineLineDistance",
      distance: 18,
    });
  });
});
