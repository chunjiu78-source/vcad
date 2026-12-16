import {
  useDocumentStore,
  useSketchStore,
  useUiStore,
  isExtrudePart,
  isRevolvePart,
  isSweepPart,
  getPartTransform,
  sketchLocalToWorld,
  withUpdatedConstraintParams,
  type PartInfo,
} from "@vcad/core";
import type { SketchSegment2D, Vec3 } from "@vcad/ir";
import {
  extractFeaturePendingOp,
  projectExternalRefToSketch2D,
  solveSketchWithExternalRefs,
  syncDependentParts,
} from "@/lib/associative-sync";

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/** Check whether a part has an editable underlying Sketch2D feature. */
export function isSketchEditablePart(part: PartInfo | null | undefined): boolean {
  if (!part) return false;
  return isExtrudePart(part) || isRevolvePart(part) || isSweepPart(part);
}

/**
 * Load an existing Extrude, Revolve, or Sweep part's Sketch2D back into the
 * interactive sketch editor (transformed into world space so it aligns with
 * any Translate/Rotate/Scale applied to the solid).
 */
export function openSketchEditorForPart(part: PartInfo): boolean {
  if (!isSketchEditablePart(part)) return false;

  const docStore = useDocumentStore.getState();
  const { document } = docStore;
  const sketchNodeId = (part as { sketchNodeId: number }).sketchNodeId;
  const sketchNode = document.nodes[String(sketchNodeId)];
  if (!sketchNode || sketchNode.op.type !== "Sketch2D") return false;

  const sk = sketchNode.op;
  const localNormal = normalize(cross(sk.x_dir, sk.y_dir));
  const partTransform = getPartTransform(document, part);
  const worldSketch = sketchLocalToWorld(
    sk.origin,
    sk.x_dir,
    sk.y_dir,
    sk.segments,
    partTransform,
  );
  const normalScale = Math.max(
    1e-4,
    Math.hypot(
      localNormal.x * partTransform.scale.x,
      localNormal.y * partTransform.scale.y,
      localNormal.z * partTransform.scale.z,
    ),
  );

  const pendingOp = extractFeaturePendingOp(
    document,
    part,
    sk.x_dir,
    localNormal,
    normalScale,
  );
  if (!pendingOp) return false;

  const restoredConstraints = docStore.getSketchConstraintsForPart(part.id);
  const externalRefs = docStore.getSketchExternalRefsForPart(part.id);
  const faceAttachment = docStore.getSketchFaceAttachmentForPart(part.id);

  const solidLen = worldSketch.segments.length;
  const refSegments: SketchSegment2D[] = externalRefs.map((ref) => {
    const refPart = docStore.parts.find((p) => p.id === ref.targetPartId);
    return refPart
      ? projectExternalRefToSketch2D(
          document,
          refPart,
          ref,
          worldSketch.plane,
          worldSketch.origin,
        )
      : { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 0 } };
  });
  const referenceSegmentIndices = refSegments.map((_, i) => solidLen + i);

  useUiStore.getState().clearSelection();
  useSketchStore
    .getState()
    .enterSketchEdit(
      part.id,
      worldSketch.plane,
      worldSketch.origin,
      [...worldSketch.segments, ...refSegments],
      pendingOp,
      restoredConstraints,
      {
        referenceSegmentIndices,
        externalRefs,
        faceAttachment,
      },
    );
  return true;
}

/**
 * Update a numeric parameter of a sketch constraint directly on an existing
 * 3D solid (Extrude, Revolve, or Sweep), re-solving the underlying 2D sketch
 * in local space and updating the solid geometry in place.
 */
export function updatePartSketchConstraint(
  partId: string,
  constraintIndex: number,
  values: Record<string, number>,
): boolean {
  const docStore = useDocumentStore.getState();
  const part = docStore.parts.find((p) => p.id === partId);
  if (!part || !isSketchEditablePart(part)) return false;

  const sketchNodeId = (part as { sketchNodeId: number }).sketchNodeId;
  const sketchNode = docStore.document.nodes[String(sketchNodeId)];
  if (!sketchNode || sketchNode.op.type !== "Sketch2D") return false;

  const sk = sketchNode.op;
  const localNormal = normalize(cross(sk.x_dir, sk.y_dir));
  const partTransform = getPartTransform(docStore.document, part);
  const worldSketch = sketchLocalToWorld(
    sk.origin,
    sk.x_dir,
    sk.y_dir,
    sk.segments,
    partTransform,
  );
  const normalScale = Math.max(
    1e-4,
    Math.hypot(
      localNormal.x * partTransform.scale.x,
      localNormal.y * partTransform.scale.y,
      localNormal.z * partTransform.scale.z,
    ),
  );
  const pendingOp = extractFeaturePendingOp(
    docStore.document,
    part,
    sk.x_dir,
    localNormal,
    normalScale,
  );
  if (!pendingOp) return false;

  const currentConstraints = docStore.getSketchConstraintsForPart(part.id);
  const target = currentConstraints[constraintIndex];
  if (!target) return false;

  const updated = withUpdatedConstraintParams(target, values);
  const nextConstraints = currentConstraints.map((c, i) =>
    i === constraintIndex ? updated : c,
  );

  const refs = docStore.getSketchExternalRefsForPart(part.id);
  const solidLen = worldSketch.segments.length;
  const refSegments: SketchSegment2D[] = refs.map((ref) => {
    const refPart = docStore.parts.find((p) => p.id === ref.targetPartId);
    return refPart
      ? projectExternalRefToSketch2D(
          docStore.document,
          refPart,
          ref,
          worldSketch.plane,
          worldSketch.origin,
        )
      : { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 0 } };
  });

  const solvedRes = solveSketchWithExternalRefs(
    worldSketch.segments,
    nextConstraints,
    refSegments,
    {
      preserveUnconstrainedShape: true,
      editedConstraintIndex: constraintIndex,
    },
  );

  const ok = docStore.updateFeatureSketch(
    part.id,
    worldSketch.plane,
    worldSketch.origin,
    solvedRes.orderedSolidSegments,
    pendingOp,
    { space: "world" },
  );
  if (!ok) return false;

  docStore.persistSketchConstraints(part.id, solvedRes.remappedConstraints);
  if (refs.length > 0) {
    const orderedRefs = solvedRes.keptRefOrder
      .map((idx) => refs[idx - solidLen])
      .filter((r): r is NonNullable<typeof r> => r != null);
    docStore.setSketchExternalRefs(part.id, orderedRefs);
  }
  syncDependentParts(part.id);
  return true;
}
