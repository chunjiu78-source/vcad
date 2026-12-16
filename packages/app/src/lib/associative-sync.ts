import {
  useDocumentStore,
  useParametersStore,
  isExtrudePart,
  isRevolvePart,
  isSweepPart,
  isPrimitivePart,
  getPartTransform,
  transformPointByPart,
  inverseTransformPointByPart,
  transformNormalByPart,
  inverseTransformNormalByPart,
  rotateVecByEulerXYZ,
  inverseRotateVecByEulerXYZ,
  sketchLocalToWorld,
  getSketchPlaneDirections,
  solveSketchSegmentsJS,
  withImplicitCornerCoincidences,
  partitionSketchSegmentsAndRemap,
  reconcileConstraintsWithSegments,
  type PartInfo,
  type PendingOperation,
  type ArbitraryPlane,
  type SketchPlane,
  type FaceInfo,
  type SketchFaceAttachment,
  type SketchExternalRef,
} from "@vcad/core";
import type { SketchConstraint, SketchSegment2D, Vec2, Vec3 } from "@vcad/ir";

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function vecLen(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

/** Extract `PendingOperation` metadata from an existing Extrude, Revolve, or Sweep part. */
export function extractFeaturePendingOp(
  document: ReturnType<typeof useDocumentStore.getState>["document"],
  part: PartInfo,
  xDir: Vec3,
  localNormal: Vec3,
  normalScale: number,
): PendingOperation | null {
  if (isExtrudePart(part)) {
    const extNode = document.nodes[String(part.extrudeNodeId)];
    if (extNode?.op.type === "Extrude") {
      const dir = extNode.op.direction;
      const depth = Math.max(0.1, Math.hypot(dir.x, dir.y, dir.z) * normalScale);
      const flip = dot3(dir, localNormal) < 0;
      return {
        kind: "extrude",
        depth,
        flip,
        twistDeg: ((extNode.op.twist_angle ?? 0) * 180) / Math.PI,
        scaleEnd: extNode.op.scale_end ?? 1,
      };
    }
  } else if (isRevolvePart(part)) {
    const revNode = document.nodes[String(part.revolveNodeId)];
    if (revNode?.op.type === "Revolve") {
      const flip = dot3(revNode.op.axis_dir, xDir) < 0;
      return {
        kind: "revolve",
        angleDeg: revNode.op.angle_deg,
        flip,
      };
    }
  } else if (isSweepPart(part)) {
    const sweepNode = document.nodes[String(part.sweepNodeId)];
    if (sweepNode?.op.type === "Sweep") {
      const path = sweepNode.op.path;
      if (path.type === "Line") {
        const height = Math.max(
          0.1,
          Math.hypot(
            path.end.x - path.start.x,
            path.end.y - path.start.y,
            path.end.z - path.start.z,
          ) * normalScale,
        );
        return {
          kind: "sweep",
          pathType: "line",
          height,
          radius: 10,
          turns: 2,
        };
      } else if (path.type === "Helix") {
        return {
          kind: "sweep",
          pathType: "helix",
          height: path.height,
          radius: path.radius,
          turns: path.turns,
        };
      } else {
        return {
          kind: "sweep",
          pathType: "line",
          height: 20,
          radius: path.radius,
          turns: 2,
        };
      }
    }
  }
  return null;
}

/**
 * Capture an associative face attachment describing a sketch plane relative to
 * `face.partId`'s local geometry (so cap height, cube size, and part transforms track).
 */
export function buildSketchFaceAttachment(
  face: FaceInfo,
  plane: ArbitraryPlane,
): SketchFaceAttachment | null {
  const docStore = useDocumentStore.getState();
  const targetPart = docStore.parts.find((p) => p.id === face.partId);
  if (!targetPart) return null;

  const t = getPartTransform(docStore.document, targetPart);
  const localOrigin = inverseTransformPointByPart(plane.origin, t);
  const localNormal = inverseTransformNormalByPart(plane.normal, t);
  const localXDir = normalize3(inverseRotateVecByEulerXYZ(plane.xDir, t.rotation));
  const localYDir = normalize3(inverseRotateVecByEulerXYZ(plane.yDir, t.rotation));

  let anchorMode: SketchFaceAttachment["anchorMode"] = "local-surface";
  let cubeAxis: "x" | "y" | "z" | undefined;
  let cubeSign: 1 | -1 | undefined;

  if (isExtrudePart(targetPart)) {
    const extNode = docStore.document.nodes[String(targetPart.extrudeNodeId)];
    const skNode = docStore.document.nodes[String(targetPart.sketchNodeId)];
    if (extNode?.op.type === "Extrude" && skNode?.op.type === "Sketch2D") {
      const extDir = extNode.op.direction;
      const extLen = vecLen(extDir);
      const extNorm = extLen > 1e-9 ? normalize3(extDir) : { x: 0, y: 0, z: 1 };
      const d = dot3(localNormal, extNorm);
      const deltaFromSkOrigin: Vec3 = {
        x: localOrigin.x - skNode.op.origin.x,
        y: localOrigin.y - skNode.op.origin.y,
        z: localOrigin.z - skNode.op.origin.z,
      };
      const proj = dot3(deltaFromSkOrigin, extNorm);
      if (d > 0.98 && Math.abs(proj - extLen) < 0.5) {
        anchorMode = "extrude-top-cap";
      } else if (d < -0.98 && Math.abs(proj) < 0.5) {
        anchorMode = "extrude-bottom-cap";
      }
    }
  } else if (isPrimitivePart(targetPart) && targetPart.kind === "cube") {
    if (Math.abs(localNormal.x) > 0.98) {
      anchorMode = "cube-face";
      cubeAxis = "x";
      cubeSign = localNormal.x > 0 ? 1 : -1;
    } else if (Math.abs(localNormal.y) > 0.98) {
      anchorMode = "cube-face";
      cubeAxis = "y";
      cubeSign = localNormal.y > 0 ? 1 : -1;
    } else if (Math.abs(localNormal.z) > 0.98) {
      anchorMode = "cube-face";
      cubeAxis = "z";
      cubeSign = localNormal.z > 0 ? 1 : -1;
    }
  } else if (isPrimitivePart(targetPart) && targetPart.kind === "cylinder") {
    if (Math.abs(localNormal.z) > 0.98) {
      anchorMode = "cylinder-cap";
      cubeSign = localNormal.z > 0 ? 1 : -1;
    }
  }

  return {
    targetPartId: targetPart.id,
    anchorMode,
    localOrigin,
    localXDir,
    localYDir,
    localNormal,
    ...(cubeAxis ? { cubeAxis } : {}),
    ...(cubeSign ? { cubeSign } : {}),
  };
}

/** Resolve the current world-space `ArbitraryPlane` for an attached sketch. */
export function resolveWorldAttachmentPlane(
  document: ReturnType<typeof useDocumentStore.getState>["document"],
  targetPart: PartInfo,
  attachment: SketchFaceAttachment,
): ArbitraryPlane {
  const localOrigin = { ...attachment.localOrigin };

  if (
    (attachment.anchorMode === "extrude-top-cap" ||
      attachment.anchorMode === "extrude-bottom-cap") &&
    isExtrudePart(targetPart)
  ) {
    const extNode = document.nodes[String(targetPart.extrudeNodeId)];
    const skNode = document.nodes[String(targetPart.sketchNodeId)];
    if (extNode?.op.type === "Extrude" && skNode?.op.type === "Sketch2D") {
      const extDir = extNode.op.direction;
      const extNorm = normalize3(extDir);
      const targetAnchor =
        attachment.anchorMode === "extrude-top-cap"
          ? {
              x: skNode.op.origin.x + extDir.x,
              y: skNode.op.origin.y + extDir.y,
              z: skNode.op.origin.z + extDir.z,
            }
          : skNode.op.origin;
      const diff: Vec3 = {
        x: targetAnchor.x - localOrigin.x,
        y: targetAnchor.y - localOrigin.y,
        z: targetAnchor.z - localOrigin.z,
      };
      const shift = dot3(diff, extNorm);
      localOrigin.x += extNorm.x * shift;
      localOrigin.y += extNorm.y * shift;
      localOrigin.z += extNorm.z * shift;
    }
  } else if (
    attachment.anchorMode === "cube-face" &&
    attachment.cubeAxis &&
    isPrimitivePart(targetPart) &&
    targetPart.kind === "cube"
  ) {
    const cubeNode = document.nodes[String(targetPart.primitiveNodeId)];
    if (cubeNode?.op.type === "Cube") {
      const size = cubeNode.op.size;
      localOrigin[attachment.cubeAxis] =
        attachment.cubeSign === 1 ? size[attachment.cubeAxis] : 0;
    }
  } else if (
    attachment.anchorMode === "cylinder-cap" &&
    isPrimitivePart(targetPart) &&
    targetPart.kind === "cylinder"
  ) {
    const cylNode = document.nodes[String(targetPart.primitiveNodeId)];
    if (cylNode?.op.type === "Cylinder") {
      localOrigin.z = attachment.cubeSign === 1 ? cylNode.op.height : 0;
    }
  }

  const t = getPartTransform(document, targetPart);
  const worldOrigin = transformPointByPart(localOrigin, t);
  const worldNormal = transformNormalByPart(attachment.localNormal, t);
  const wxRaw = rotateVecByEulerXYZ(
    {
      x: attachment.localXDir.x * t.scale.x,
      y: attachment.localXDir.y * t.scale.y,
      z: attachment.localXDir.z * t.scale.z,
    },
    t.rotation,
  );
  const worldXDir = normalize3(wxRaw);
  const worldYDir = normalize3(cross3(worldNormal, worldXDir));

  return {
    type: "face",
    origin: worldOrigin,
    xDir: worldXDir,
    yDir: worldYDir,
    normal: worldNormal,
  };
}

/** Build an external edge/vertex ref metadata record from world endpoints. */
export function buildSketchExternalRef(
  targetPartId: string,
  kind: "edge" | "vertex",
  worldStart: Vec3,
  worldEnd: Vec3,
): SketchExternalRef {
  const docStore = useDocumentStore.getState();
  const targetPart = docStore.parts.find((p) => p.id === targetPartId);
  if (!targetPart) {
    return { targetPartId, kind, localStart: worldStart, localEnd: worldEnd };
  }
  const t = getPartTransform(docStore.document, targetPart);
  const localStart = inverseTransformPointByPart(worldStart, t);
  const localEnd = inverseTransformPointByPart(worldEnd, t);

  if (isPrimitivePart(targetPart) && targetPart.kind === "cube") {
    const cubeNode = docStore.document.nodes[String(targetPart.primitiveNodeId)];
    if (cubeNode?.op.type === "Cube") {
      const s = cubeNode.op.size;
      const norm = (p: Vec3): Vec3 => ({
        x: Math.abs(s.x) > 1e-6 ? p.x / s.x : 0,
        y: Math.abs(s.y) > 1e-6 ? p.y / s.y : 0,
        z: Math.abs(s.z) > 1e-6 ? p.z / s.z : 0,
      });
      return {
        targetPartId,
        kind,
        localStart,
        localEnd,
        cubeNormStart: norm(localStart),
        cubeNormEnd: norm(localEnd),
      };
    }
  }
  return { targetPartId, kind, localStart, localEnd };
}

/** Project a world-space point onto `(origin, xDir, yDir)` 2D sketch coords. */
export function projectWorldPointToSketch2D(
  worldPt: Vec3,
  plane: SketchPlane,
  origin: Vec3,
): Vec2 {
  const { x_dir, y_dir } = getSketchPlaneDirections(plane);
  const dx = worldPt.x - origin.x;
  const dy = worldPt.y - origin.y;
  const dz = worldPt.z - origin.z;
  return {
    x: dx * x_dir.x + dy * x_dir.y + dz * x_dir.z,
    y: dx * y_dir.x + dy * y_dir.y + dz * y_dir.z,
  };
}

/**
 * Project a 3D planar face onto the active 2D sketch plane as a reference line:
 * - If the face is non-parallel to the sketch plane (e.g. a vertical wall on XY),
 *   computes the exact plane-plane intersection line clipped to the face's span.
 * - If the face is parallel to the sketch plane, picks the face boundary edge
 *   closest to `hitPoint`.
 */
export function projectFaceOntoSketchLine(
  faceOrigin: Vec3,
  faceNormal: Vec3,
  faceLoop3d: readonly Vec3[],
  hitPoint: Vec3,
  sketchPlane: SketchPlane,
  sketchOrigin: Vec3,
): { seg2d: SketchSegment2D; worldStart: Vec3; worldEnd: Vec3 } {
  const { x_dir, y_dir } = getSketchPlaneDirections(sketchPlane);
  const a = dot3(x_dir, faceNormal);
  const b = dot3(y_dir, faceNormal);
  const denom = Math.hypot(a, b);

  if (denom > 1e-3) {
    const c = dot3(
      {
        x: faceOrigin.x - sketchOrigin.x,
        y: faceOrigin.y - sketchOrigin.y,
        z: faceOrigin.z - sketchOrigin.z,
      },
      faceNormal,
    );
    const u0 = (a * c) / (denom * denom);
    const v0 = (b * c) / (denom * denom);
    const tx = -b / denom;
    const ty = a / denom;

    let tMin = Infinity;
    let tMax = -Infinity;
    for (const p3 of faceLoop3d) {
      const p2 = projectWorldPointToSketch2D(p3, sketchPlane, sketchOrigin);
      const t = (p2.x - u0) * tx + (p2.y - v0) * ty;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
    }
    if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax - tMin < 1e-3) {
      const hit2d = projectWorldPointToSketch2D(hitPoint, sketchPlane, sketchOrigin);
      const tHit = (hit2d.x - u0) * tx + (hit2d.y - v0) * ty;
      tMin = tHit - 15;
      tMax = tHit + 15;
    }

    const p2A = { x: u0 + tx * tMin, y: v0 + ty * tMin };
    const p2B = { x: u0 + tx * tMax, y: v0 + ty * tMax };
    const toWorld = (p: Vec2): Vec3 => ({
      x: sketchOrigin.x + p.x * x_dir.x + p.y * y_dir.x,
      y: sketchOrigin.y + p.x * x_dir.y + p.y * y_dir.y,
      z: sketchOrigin.z + p.x * x_dir.z + p.y * y_dir.z,
    });
    return {
      seg2d: { type: "Line", start: p2A, end: p2B },
      worldStart: toWorld(p2A),
      worldEnd: toWorld(p2B),
    };
  }

  // Parallel face: select boundary edge closest to hitPoint
  let bestA: Vec3 = faceOrigin;
  let bestB: Vec3 = {
    x: faceOrigin.x + x_dir.x * 10,
    y: faceOrigin.y + x_dir.y * 10,
    z: faceOrigin.z + x_dir.z * 10,
  };
  let bestDist = Infinity;
  const n = faceLoop3d.length;
  for (let i = 0; i < n; i++) {
    const pA = faceLoop3d[i]!;
    const pB = faceLoop3d[(i + 1) % n]!;
    const dx = pB.x - pA.x;
    const dy = pB.y - pA.y;
    const dz = pB.z - pA.z;
    const lenSq = dx * dx + dy * dy + dz * dz;
    if (lenSq < 1e-9) continue;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((hitPoint.x - pA.x) * dx +
          (hitPoint.y - pA.y) * dy +
          (hitPoint.z - pA.z) * dz) /
          lenSq,
      ),
    );
    const d = Math.hypot(
      hitPoint.x - (pA.x + t * dx),
      hitPoint.y - (pA.y + t * dy),
      hitPoint.z - (pA.z + t * dz),
    );
    if (d < bestDist) {
      bestDist = d;
      bestA = pA;
      bestB = pB;
    }
  }
  return {
    seg2d: {
      type: "Line",
      start: projectWorldPointToSketch2D(bestA, sketchPlane, sketchOrigin),
      end: projectWorldPointToSketch2D(bestB, sketchPlane, sketchOrigin),
    },
    worldStart: bestA,
    worldEnd: bestB,
  };
}

/** Project a stored `SketchExternalRef` onto the current sketch plane as a 2D line segment. */
export function projectExternalRefToSketch2D(
  document: ReturnType<typeof useDocumentStore.getState>["document"],
  targetPart: PartInfo,
  ref: SketchExternalRef,
  sketchPlane: SketchPlane,
  sketchOrigin: Vec3,
): SketchSegment2D {
  let ls = { ...ref.localStart };
  let le = { ...ref.localEnd };
  if (
    ref.cubeNormStart &&
    ref.cubeNormEnd &&
    isPrimitivePart(targetPart) &&
    targetPart.kind === "cube"
  ) {
    const cubeNode = document.nodes[String(targetPart.primitiveNodeId)];
    if (cubeNode?.op.type === "Cube") {
      const s = cubeNode.op.size;
      ls = {
        x: ref.cubeNormStart.x * s.x,
        y: ref.cubeNormStart.y * s.y,
        z: ref.cubeNormStart.z * s.z,
      };
      le = {
        x: ref.cubeNormEnd.x * s.x,
        y: ref.cubeNormEnd.y * s.y,
        z: ref.cubeNormEnd.z * s.z,
      };
    }
  }

  const t = getPartTransform(document, targetPart);
  const wStart = transformPointByPart(ls, t);
  const wEnd = transformPointByPart(le, t);
  return {
    type: "Line",
    start: projectWorldPointToSketch2D(wStart, sketchPlane, sketchOrigin),
    end: projectWorldPointToSketch2D(wEnd, sketchPlane, sketchOrigin),
  };
}

let isSyncingDependents = false;

function constraintReferencesRef(
  c: SketchConstraint,
  solidLen: number,
  refIndices: readonly number[],
): boolean {
  const refSet = new Set(refIndices);
  const checkSeg = (idx: number) => idx >= solidLen || refSet.has(idx);
  switch (c.type) {
    case "Coincident":
    case "OffsetCoincident":
    case "Distance":
      return (
        ("index" in c.pointA && checkSeg(c.pointA.index)) ||
        ("index" in c.pointB && checkSeg(c.pointB.index))
      );
    case "Parallel":
    case "Perpendicular":
    case "EqualLength":
    case "LineLineDistance":
    case "Angle":
      return checkSeg(c.lineA) || checkSeg(c.lineB);
    case "PointOnLine":
    case "Midpoint":
    case "PointLineDistance":
      return ("index" in c.point && checkSeg(c.point.index)) || checkSeg(c.line);
    case "PointOnCircle":
      return ("index" in c.point && checkSeg(c.point.index)) || checkSeg(c.circle);
    case "Symmetric":
      return (
        ("index" in c.pointA && checkSeg(c.pointA.index)) ||
        ("index" in c.pointB && checkSeg(c.pointB.index)) ||
        checkSeg(c.axis)
      );
    case "Concentric":
    case "EqualRadius":
      return checkSeg(c.circleA) || checkSeg(c.circleB);
    case "Tangent":
      return checkSeg(c.line) || checkSeg(c.curve);
    case "LineThroughCenter":
      return checkSeg(c.line) || checkSeg(c.circle);
    case "HorizontalDistance":
    case "VerticalDistance":
      return (
        ("index" in c.point && checkSeg(c.point.index)) ||
        (c.pointB != null && "index" in c.pointB && checkSeg(c.pointB.index))
      );
    default:
      return false;
  }
}

function buildShapePreservationConstraints(
  solidSegments: readonly SketchSegment2D[],
  constraints: readonly SketchConstraint[],
  skipLineIndices: ReadonlySet<number>,
): {
  lengths: SketchConstraint[];
  angles: SketchConstraint[];
  orientations: SketchConstraint[];
} {
  const lengths: SketchConstraint[] = [];
  const angles: SketchConstraint[] = [];
  const orientations: SketchConstraint[] = [];

  const explicitLengthLines = new Set<number>(skipLineIndices);
  const explicitOrientLines = new Set<number>(skipLineIndices);
  const explicitPairKeys = new Set<string>();

  const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  for (const c of constraints) {
    if (c.type === "Length") explicitLengthLines.add(c.line);
    if (c.type === "Horizontal" || c.type === "Vertical") explicitOrientLines.add(c.line);
    if (c.type === "Angle" || c.type === "Parallel" || c.type === "Perpendicular") {
      explicitPairKeys.add(pairKey(c.lineA, c.lineB));
      if (c.type === "Angle") {
        explicitOrientLines.add(c.lineA);
        explicitOrientLines.add(c.lineB);
      }
    }
  }

  for (let i = 0; i < solidSegments.length; i++) {
    const seg = solidSegments[i]!;
    if (seg.type !== "Line") continue;
    const dx = seg.end.x - seg.start.x;
    const dy = seg.end.y - seg.start.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4 && !explicitLengthLines.has(i)) {
      lengths.push({ type: "Length", line: i, length: len });
    }
    if (len > 1e-4 && !explicitOrientLines.has(i)) {
      if (Math.abs(dy) <= 1e-4 * Math.max(1, len)) {
        orientations.push({ type: "Horizontal", line: i });
      } else if (Math.abs(dx) <= 1e-4 * Math.max(1, len)) {
        orientations.push({ type: "Vertical", line: i });
      }
    }
  }

  const closePt = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-3;
  for (let i = 0; i < solidSegments.length; i++) {
    const si = solidSegments[i]!;
    if (si.type !== "Line") continue;
    const dxi = si.end.x - si.start.x;
    const dyi = si.end.y - si.start.y;
    const li = Math.hypot(dxi, dyi);
    if (li <= 1e-4) continue;

    for (let j = i + 1; j < solidSegments.length; j++) {
      if (explicitPairKeys.has(pairKey(i, j))) continue;
      const sj = solidSegments[j]!;
      if (sj.type !== "Line") continue;
      const sharesCorner =
        closePt(si.start, sj.start) ||
        closePt(si.start, sj.end) ||
        closePt(si.end, sj.start) ||
        closePt(si.end, sj.end);
      if (!sharesCorner) continue;

      const dxj = sj.end.x - sj.start.x;
      const dyj = sj.end.y - sj.start.y;
      const lj = Math.hypot(dxj, dyj);
      if (lj <= 1e-4) continue;

      const cos = (dxi * dxj + dyi * dyj) / (li * lj);
      if (Math.abs(cos) < 1e-3) {
        angles.push({ type: "Perpendicular", lineA: i, lineB: j });
      } else {
        const a1 = Math.atan2(dyi, dxi);
        const a2 = Math.atan2(dyj, dxj);
        const deg = ((a2 - a1) * 180) / Math.PI;
        angles.push({ type: "Angle", lineA: i, lineB: j, angleDeg: deg });
      }
    }
  }

  return { lengths, angles, orientations };
}

/**
 * Solve a sketch together with pinned projected 3D external references and remap
 * constraints cleanly across closed-loop segment chaining so external references
 * are preserved on both parametric edits and parent part transforms.
 */
export function solveSketchWithExternalRefs(
  solidSegments: readonly SketchSegment2D[],
  constraints: readonly SketchConstraint[],
  projectedRefs: readonly SketchSegment2D[],
  opts?: {
    preserveUnconstrainedShape?: boolean;
    editedConstraintIndex?: number;
  },
): {
  orderedSolidSegments: SketchSegment2D[];
  remappedConstraints: SketchConstraint[];
  keptRefOrder: number[];
  converged: boolean;
} {
  const solidLen = solidSegments.length;
  const refIndices = projectedRefs.map((_, i) => solidLen + i);
  const combined = [...solidSegments, ...projectedRefs];
  const implicit = withImplicitCornerCoincidences(
    combined,
    [...constraints],
    1e-4,
    refIndices,
  );

  let preserveShape = opts?.preserveUnconstrainedShape ?? false;
  const skipLengthLines = new Set<number>();

  if (preserveShape) {
    const hasAbsoluteAnchor = constraints.some(
      (c) =>
        c.type === "Fixed" ||
        c.type === "HorizontalDistance" ||
        c.type === "VerticalDistance",
    );
    if (hasAbsoluteAnchor) {
      preserveShape = false;
    } else if (opts?.editedConstraintIndex != null) {
      const edited = constraints[opts.editedConstraintIndex];
      if (edited) {
        const touchesRef = constraintReferencesRef(edited, solidLen, refIndices);
        if (!touchesRef) {
          if (
            edited.type === "Length" ||
            edited.type === "Radius" ||
            edited.type === "Diameter" ||
            edited.type === "Angle" ||
            edited.type === "Distance" ||
            edited.type === "PointLineDistance"
          ) {
            preserveShape = false;
          } else if (edited.type === "LineLineDistance") {
            skipLengthLines.add(edited.lineA);
            skipLengthLines.add(edited.lineB);
          }
        }
      }
    }
  }

  let solved = null as ReturnType<typeof solveSketchSegmentsJS> | null;
  if (preserveShape && solidLen > 0) {
    const { lengths, angles, orientations } = buildShapePreservationConstraints(
      solidSegments,
      constraints,
      skipLengthLines,
    );
    if (lengths.length > 0 || angles.length > 0 || orientations.length > 0) {
      const tier1 = solveSketchSegmentsJS(
        combined,
        [...implicit, ...lengths, ...angles, ...orientations],
        { pinnedSegmentIndices: refIndices },
      );
      if (tier1.converged) {
        solved = tier1;
      } else {
        const tier2 = solveSketchSegmentsJS(
          combined,
          [...implicit, ...lengths, ...angles],
          { pinnedSegmentIndices: refIndices },
        );
        if (tier2.converged) {
          solved = tier2;
        }
      }
    }
  }

  if (!solved) {
    solved = solveSketchSegmentsJS(combined, implicit, {
      pinnedSegmentIndices: refIndices,
    });
  }

  const solvedSolid = solved.segments.slice(0, solidLen);
  const partitioned = partitionSketchSegmentsAndRemap(
    [...solvedSolid, ...projectedRefs],
    refIndices,
    [...constraints],
  );

  return {
    orderedSolidSegments: partitioned.closed
      ? partitioned.orderedSolidSegments
      : solvedSolid,
    remappedConstraints: partitioned.remappedConstraints,
    keptRefOrder: partitioned.keptRefOrder,
    converged: solved.converged,
  };
}

function computeSegmentsCentroid2D(segments: readonly SketchSegment2D[]): Vec2 | null {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const s of segments) {
    if (s.type === "Line") {
      sumX += s.start.x + s.end.x;
      sumY += s.start.y + s.end.y;
      count += 2;
    } else if (s.type === "Arc") {
      sumX += s.start.x + s.end.x + s.center.x;
      sumY += s.start.y + s.end.y + s.center.y;
      count += 3;
    }
  }
  return count > 0 ? { x: sumX / count, y: sumY / count } : null;
}

function syncDependentPartsInternal(
  rootPartId: string,
  skipPartIds?: ReadonlySet<string>,
  prevDoc?: ReturnType<typeof useDocumentStore.getState>["document"],
): void {
  const queue: string[] = [rootPartId];
  const visited = new Set<string>(skipPartIds);
  visited.delete(rootPartId);
  const maxSteps = 24;
  let steps = 0;

  while (queue.length > 0 && steps < maxSteps) {
    const changedId = queue.shift()!;
    if (visited.has(changedId)) continue;
    visited.add(changedId);
    steps++;

    const docStore = useDocumentStore.getState();
    const changedPart = docStore.parts.find((p) => p.id === changedId);
    if (!changedPart) continue;

    // 1. Propagate parallel face distance links (bidirectional: anchor can be A or B)
    for (const link of docStore.parallelFaceLinks) {
      if (link.partIdA !== changedId && link.partIdB !== changedId) continue;
      const anchorId = link.partIdA === changedId ? link.partIdA : link.partIdB;
      const followerId = link.partIdA === changedId ? link.partIdB : link.partIdA;
      if (visited.has(followerId)) continue;

      const anchorPart = docStore.parts.find((p) => p.id === anchorId);
      const followerPart = docStore.parts.find((p) => p.id === followerId);
      if (!anchorPart || !followerPart) continue;

      const tA = getPartTransform(docStore.document, anchorPart);
      const tB = getPartTransform(docStore.document, followerPart);
      const tPartA = link.partIdA === anchorId ? tA : tB;
      const wNormal = transformNormalByPart(link.localNormalA, tPartA);
      const originAnchor = link.partIdA === anchorId ? link.localOriginA : link.localOriginB;
      const originFollower = link.partIdA === anchorId ? link.localOriginB : link.localOriginA;
      const wPointA = transformPointByPart(originAnchor, tA);
      const wPointB = transformPointByPart(originFollower, tB);

      const signed = dot3(
        { x: wPointB.x - wPointA.x, y: wPointB.y - wPointA.y, z: wPointB.z - wPointA.z },
        wNormal,
      );
      let side = signed >= 0 ? 1 : -1;
      if (changedId === rootPartId && prevDoc) {
        const prevTA = getPartTransform(prevDoc, anchorPart);
        const prevTB = getPartTransform(prevDoc, followerPart);
        const prevTPartA = link.partIdA === anchorId ? prevTA : prevTB;
        const prevNormal = transformNormalByPart(link.localNormalA, prevTPartA);
        const prevPtA = transformPointByPart(originAnchor, prevTA);
        const prevPtB = transformPointByPart(originFollower, prevTB);
        const prevSigned = dot3(
          { x: prevPtB.x - prevPtA.x, y: prevPtB.y - prevPtA.y, z: prevPtB.z - prevPtA.z },
          prevNormal,
        );
        if (Math.abs(prevSigned) > 1e-4) {
          side = prevSigned >= 0 ? 1 : -1;
        }
      }
      const delta = side * link.distance - signed;
      if (Math.abs(delta) > 1e-4) {
        void docStore.setTranslation(followerId, {
          x: tB.translation.x + wNormal.x * delta,
          y: tB.translation.y + wNormal.y * delta,
          z: tB.translation.z + wNormal.z * delta,
        });
        queue.push(followerId);
      }
    }

    // 2. Propagate face attachments and external sketch references on child Sketch2D parts
    for (const part of docStore.parts) {
      if (part.id === changedId || visited.has(part.id)) continue;
      const sketchNodeId = (part as { sketchNodeId?: number }).sketchNodeId;
      if (sketchNodeId == null) continue;

      const attachment = docStore.getSketchFaceAttachmentForPart(part.id);
      const refs = docStore.getSketchExternalRefsForPart(part.id);
      const attachedToChanged = attachment?.targetPartId === changedId;
      const refsChanged = refs.some((r) => r.targetPartId === changedId);
      if (!attachedToChanged && !refsChanged) continue;

      const freshStore = useDocumentStore.getState();
      const skNode = freshStore.document.nodes[String(sketchNodeId)];
      if (!skNode || skNode.op.type !== "Sketch2D") continue;
      const sk = skNode.op;
      const partTransform = getPartTransform(freshStore.document, part);
      const worldSketch = sketchLocalToWorld(
        sk.origin,
        sk.x_dir,
        sk.y_dir,
        sk.segments,
        partTransform,
      );

      const localNormal = normalize3(cross3(sk.x_dir, sk.y_dir));
      const normalScale = Math.max(
        1e-4,
        Math.hypot(
          localNormal.x * partTransform.scale.x,
          localNormal.y * partTransform.scale.y,
          localNormal.z * partTransform.scale.z,
        ),
      );
      const pendingOp = extractFeaturePendingOp(
        freshStore.document,
        part,
        sk.x_dir,
        localNormal,
        normalScale,
      );
      if (!pendingOp) continue;

      const targetPlane = attachedToChanged
        ? resolveWorldAttachmentPlane(freshStore.document, changedPart, attachment!)
        : worldSketch.plane;

      let nextSolidSegments = worldSketch.segments;
      let nextConstraints = freshStore.getSketchConstraintsForPart(part.id);
      let nextOrderedRefs = refs;

      if (refs.length > 0) {
        const projectedRefs: SketchSegment2D[] = refs.map((ref) => {
          const refPart = freshStore.parts.find((p) => p.id === ref.targetPartId);
          return refPart
            ? projectExternalRefToSketch2D(
                freshStore.document,
                refPart,
                ref,
                targetPlane,
                targetPlane.origin,
              )
            : { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 0 } };
        });

        let solvedRes = null as ReturnType<typeof solveSketchWithExternalRefs> | null;
        if (changedId === rootPartId && prevDoc) {
          const prevRefs = refs.map((ref) => {
            const refPart = freshStore.parts.find((p) => p.id === ref.targetPartId);
            return refPart
              ? projectExternalRefToSketch2D(
                  prevDoc,
                  refPart,
                  ref,
                  targetPlane,
                  targetPlane.origin,
                )
              : null;
          });
          // Estimate max displacement among refs pointing to `changedId` so large
          // jumps (> constraint distance) interpolate smoothly without flipping side.
          let maxRefJump = 0;
          for (let i = 0; i < refs.length; i++) {
            const pr = prevRefs[i];
            if (refs[i]!.targetPartId !== changedId || !pr) continue;
            const cNext = computeSegmentsCentroid2D([projectedRefs[i]!]);
            const cPrev = computeSegmentsCentroid2D([pr]);
            if (cNext && cPrev) {
              maxRefJump = Math.max(maxRefJump, Math.hypot(cNext.x - cPrev.x, cNext.y - cPrev.y));
            }
          }
          const minPosDist = minPositiveConstraintDistance(nextConstraints);
          const maxStep = Math.max(0.5, minPosDist * 0.4);
          if (Number.isFinite(minPosDist) && maxRefJump > maxStep) {
            const numSteps = Math.min(50, Math.max(1, Math.ceil(maxRefJump / maxStep)));
            let curSegments = worldSketch.segments;
            let curConstraints = nextConstraints;
            for (let step = 1; step <= numSteps; step++) {
              const frac = step / numSteps;
              const interpRefs = projectedRefs.map((curR, idx) => {
                const pr = prevRefs[idx];
                if (!pr || refs[idx]!.targetPartId !== changedId || curR.type !== "Line" || pr.type !== "Line") {
                  return curR;
                }
                return {
                  type: "Line" as const,
                  start: {
                    x: pr.start.x + (curR.start.x - pr.start.x) * frac,
                    y: pr.start.y + (curR.start.y - pr.start.y) * frac,
                  },
                  end: {
                    x: pr.end.x + (curR.end.x - pr.end.x) * frac,
                    y: pr.end.y + (curR.end.y - pr.end.y) * frac,
                  },
                };
              });
              solvedRes = solveSketchWithExternalRefs(
                curSegments,
                curConstraints,
                interpRefs,
                { preserveUnconstrainedShape: true },
              );
              curSegments = solvedRes.orderedSolidSegments;
              curConstraints = solvedRes.remappedConstraints;
            }
          }
        }

        if (!solvedRes) {
          solvedRes = solveSketchWithExternalRefs(
            worldSketch.segments,
            nextConstraints,
            projectedRefs,
            { preserveUnconstrainedShape: true },
          );
        }
        nextSolidSegments = solvedRes.orderedSolidSegments;
        nextConstraints = solvedRes.remappedConstraints;
        const solidLen = worldSketch.segments.length;
        nextOrderedRefs = solvedRes.keptRefOrder
          .map((idx) => refs[idx - solidLen])
          .filter((r): r is NonNullable<typeof r> => r != null);
      }

      const ok = freshStore.updateFeatureSketch(
        part.id,
        targetPlane,
        targetPlane.origin,
        nextSolidSegments,
        pendingOp,
        { space: "world" },
      );
      if (ok) {
        if (refs.length > 0) {
          freshStore.persistSketchConstraints(part.id, nextConstraints);
          freshStore.setSketchExternalRefs(part.id, nextOrderedRefs);
        }
        queue.push(part.id);
      }
    }
  }
}

/**
 * Propagate changes from `rootPartId` to any downstream parts bound via:
 *  1. Associative face-attached sketches (`sketchFaceAttachments`)
 *  2. External 3D edge/vertex references (`sketchExternalRefs`)
 *  3. Cross-part parallel face distance links (`parallelFaceLinks`)
 */
export function syncDependentParts(
  rootPartId: string,
  opts?: {
    skipPartIds?: ReadonlySet<string>;
    prevDoc?: ReturnType<typeof useDocumentStore.getState>["document"];
  },
): void {
  if (isSyncingDependents) return;
  isSyncingDependents = true;

  try {
    syncDependentPartsInternal(rootPartId, opts?.skipPartIds, opts?.prevDoc);
  } finally {
    isSyncingDependents = false;
  }
}

function shiftSegments2D(
  segments: readonly SketchSegment2D[],
  dx: number,
  dy: number,
): SketchSegment2D[] {
  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return [...segments];
  return segments.map((s) =>
    s.type === "Line"
      ? {
          type: "Line",
          start: { x: s.start.x + dx, y: s.start.y + dy },
          end: { x: s.end.x + dx, y: s.end.y + dy },
        }
      : {
          type: "Arc",
          start: { x: s.start.x + dx, y: s.start.y + dy },
          end: { x: s.end.x + dx, y: s.end.y + dy },
          center: { x: s.center.x + dx, y: s.center.y + dy },
          ccw: s.ccw,
        },
  );
}

function minPositiveConstraintDistance(constraints: readonly SketchConstraint[]): number {
  let minD = Infinity;
  for (const c of constraints) {
    if (c.type === "LineLineDistance" || c.type === "Distance" || c.type === "PointLineDistance") {
      if (c.distance > 1e-3 && c.distance < minD) minD = c.distance;
    } else if (c.type === "HorizontalDistance") {
      const ad = Math.abs(c.x);
      if (ad > 1e-3 && ad < minD) minD = ad;
    } else if (c.type === "VerticalDistance") {
      const ad = Math.abs(c.y);
      if (ad > 1e-3 && ad < minD) minD = ad;
    }
  }
  return Number.isFinite(minD) ? minD : Infinity;
}

/**
 * Reverse associative propagation when a dependent Sketch2D part moves in 3D:
 * translates any parent parts referenced by `sketchExternalRefs` along only the
 * constrained direction(s) so dimensional/geometric constraints (e.g.
 * `LineLineDistance = 10mm`) stay satisfied without pulling the moved part back.
 */
export function syncParentsFromMovedChild(
  rootChildPartId: string,
  prevDoc?: ReturnType<typeof useDocumentStore.getState>["document"],
): void {
  if (isSyncingDependents) return;
  isSyncingDependents = true;

  try {
    const reverseQueue: string[] = [rootChildPartId];
    const reverseVisited = new Set<string>([rootChildPartId]);
    const movedParts = new Set<string>([rootChildPartId]);
    const maxSteps = 24;
    let steps = 0;

    while (reverseQueue.length > 0 && steps < maxSteps) {
      const childId = reverseQueue.shift()!;
      steps++;

      const docStore = useDocumentStore.getState();
      const childPart = docStore.parts.find((p) => p.id === childId);
      if (!childPart) continue;
      const sketchNodeId = (childPart as { sketchNodeId?: number }).sketchNodeId;
      if (sketchNodeId == null) continue;

      const refs = docStore.getSketchExternalRefsForPart(childId);
      if (refs.length === 0) continue;
      const constraints = docStore.getSketchConstraintsForPart(childId);
      if (constraints.length === 0) continue;

      const skNode = docStore.document.nodes[String(sketchNodeId)];
      if (!skNode || skNode.op.type !== "Sketch2D") continue;
      const sk = skNode.op;
      const childTransform = getPartTransform(docStore.document, childPart);
      const worldSketch = sketchLocalToWorld(
        sk.origin,
        sk.x_dir,
        sk.y_dir,
        sk.segments,
        childTransform,
      );
      const cBefore = computeSegmentsCentroid2D(worldSketch.segments);
      if (!cBefore) continue;

      // Measure child's 2D displacement from `prevDoc` so large moves (> constraint distance)
      // never flip to the opposite side of an unsigned distance constraint.
      let move2D: Vec2 = { x: 0, y: 0 };
      if (childId === rootChildPartId && prevDoc) {
        const prevSkNode = prevDoc.nodes[String(sketchNodeId)];
        if (prevSkNode?.op.type === "Sketch2D") {
          const prevT = getPartTransform(prevDoc, childPart);
          const prevWorld = sketchLocalToWorld(
            prevSkNode.op.origin,
            prevSkNode.op.x_dir,
            prevSkNode.op.y_dir,
            prevSkNode.op.segments,
            prevT,
          );
          const cPrev = computeSegmentsCentroid2D(prevWorld.segments);
          const originDelta = {
            x: worldSketch.plane.origin.x - prevWorld.plane.origin.x,
            y: worldSketch.plane.origin.y - prevWorld.plane.origin.y,
            z: worldSketch.plane.origin.z - prevWorld.plane.origin.z,
          };
          move2D = {
            x: dot3(originDelta, worldSketch.plane.xDir) + (cPrev ? cBefore.x - cPrev.x : 0),
            y: dot3(originDelta, worldSketch.plane.yDir) + (cPrev ? cBefore.y - cPrev.y : 0),
          };
        }
      }

      const solidLen = worldSketch.segments.length;
      const projectedRefs: SketchSegment2D[] = refs.map((ref) => {
        const refPart = docStore.parts.find((p) => p.id === ref.targetPartId);
        return refPart
          ? projectExternalRefToSketch2D(
              docStore.document,
              refPart,
              ref,
              worldSketch.plane,
              worldSketch.plane.origin,
            )
          : { type: "Line", start: { x: 0, y: 0 }, end: { x: 0, y: 0 } };
      });

      const targetIds = Array.from(new Set(refs.map((r) => r.targetPartId)));
      for (const targetPartId of targetIds) {
        if (reverseVisited.has(targetPartId)) continue;
        const freshStore = useDocumentStore.getState();
        const targetPart = freshStore.parts.find((p) => p.id === targetPartId);
        if (!targetPart) continue;

        const otherRefIndices: number[] = [];
        for (let i = 0; i < refs.length; i++) {
          if (refs[i]!.targetPartId !== targetPartId) {
            otherRefIndices.push(solidLen + i);
          }
        }
        const scopedConstraints =
          otherRefIndices.length > 0
            ? constraints.filter((c) => !constraintReferencesRef(c, solidLen, otherRefIndices))
            : constraints;
        const targetRefIndices: number[] = [];
        for (let i = 0; i < refs.length; i++) {
          if (refs[i]!.targetPartId === targetPartId) {
            targetRefIndices.push(solidLen + i);
          }
        }
        if (!scopedConstraints.some((c) => constraintReferencesRef(c, solidLen, targetRefIndices))) {
          continue;
        }

        const moveLen = Math.hypot(move2D.x, move2D.y);
        const minPosDist = minPositiveConstraintDistance(scopedConstraints);
        const maxStep = Math.max(0.5, minPosDist * 0.4);
        const numSteps =
          Number.isFinite(minPosDist) && moveLen > maxStep
            ? Math.min(50, Math.max(1, Math.ceil(moveLen / maxStep)))
            : 1;

        const startSegments =
          numSteps > 1
            ? shiftSegments2D(worldSketch.segments, -move2D.x, -move2D.y)
            : worldSketch.segments;
        const accPull: Vec2 = { x: 0, y: 0 };

        for (let step = 1; step <= numSteps; step++) {
          const frac = step / numSteps;
          const stepSegments =
            numSteps > 1 && step < numSteps
              ? shiftSegments2D(startSegments, frac * move2D.x, frac * move2D.y)
              : numSteps > 1 && step === numSteps
                ? worldSketch.segments
                : startSegments;
          const stepRefs = shiftSegments2D(projectedRefs, accPull.x, accPull.y);
          const solvedRes = solveSketchWithExternalRefs(
            stepSegments,
            scopedConstraints,
            stepRefs,
            { preserveUnconstrainedShape: true },
          );
          const cStep = computeSegmentsCentroid2D(stepSegments);
          const cAfter = computeSegmentsCentroid2D(solvedRes.orderedSolidSegments);
          if (!cStep || !cAfter) break;
          accPull.x += cStep.x - cAfter.x;
          accPull.y += cStep.y - cAfter.y;
        }

        const delta3 = {
          x: worldSketch.plane.xDir.x * accPull.x + worldSketch.plane.yDir.x * accPull.y,
          y: worldSketch.plane.xDir.y * accPull.x + worldSketch.plane.yDir.y * accPull.y,
          z: worldSketch.plane.xDir.z * accPull.x + worldSketch.plane.yDir.z * accPull.y,
        };
        if (Math.hypot(delta3.x, delta3.y, delta3.z) <= 1e-4) continue;

        const tTarget = getPartTransform(freshStore.document, targetPart);
        void freshStore.setTranslation(targetPartId, {
          x: tTarget.translation.x + delta3.x,
          y: tTarget.translation.y + delta3.y,
          z: tTarget.translation.z + delta3.z,
        });
        reverseVisited.add(targetPartId);
        movedParts.add(targetPartId);
        reverseQueue.push(targetPartId);
      }
    }

    // Propagate downstream from any parent/child we moved (e.g. sibling parts or
    // parallelFaceLinks) while skipping parts already positioned in `movedParts`.
    for (const pid of movedParts) {
      syncDependentPartsInternal(pid, movedParts);
    }
  } finally {
    isSyncingDependents = false;
  }
}

/** Helper to sync sketch constraint values when clearing expression bindings after manual override. */
export function clearOverriddenSketchBindings(
  sketchNodeId: number,
  changedConstraintIndices: readonly number[],
  constraints: readonly SketchConstraint[],
): void {
  if (changedConstraintIndices.length === 0) return;
  const paramStore = useParametersStore.getState();
  for (const idx of changedConstraintIndices) {
    const c = constraints[idx];
    if (!c) continue;
    const prefix = `constraint.${idx}.`;
    for (const key of Object.keys(paramStore.bindings)) {
      if (key.startsWith(`${sketchNodeId}:${prefix}`)) {
        paramStore.removeBinding(sketchNodeId, key.slice(`${sketchNodeId}:`.length));
      }
    }
  }
}

export { reconcileConstraintsWithSegments };
