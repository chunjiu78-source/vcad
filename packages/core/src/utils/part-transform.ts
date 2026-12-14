import type { Document, SketchSegment2D, Vec2, Vec3 } from "@vcad/ir";
import type { ArbitraryPlane, PartInfo, SketchPlane } from "../types.js";
import { getSketchPlaneDirections } from "../types.js";

export interface PartTransform {
  translation: Vec3;
  rotation: Vec3; // degrees, extrinsic X -> Y -> Z (Rz * Ry * Rx)
  scale: Vec3;
}

const DEG2RAD = Math.PI / 180;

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

/** Read a part's Translate / Rotate / Scale chain from the document. */
export function getPartTransform(document: Document, part: PartInfo): PartTransform {
  const tNode = document.nodes[String(part.translateNodeId)];
  const rNode = document.nodes[String(part.rotateNodeId)];
  const sNode = document.nodes[String(part.scaleNodeId)];

  const translation =
    tNode?.op.type === "Translate"
      ? { ...tNode.op.offset }
      : { x: 0, y: 0, z: 0 };
  const rotation =
    rNode?.op.type === "Rotate"
      ? { ...rNode.op.angles }
      : { x: 0, y: 0, z: 0 };
  const scale =
    sNode?.op.type === "Scale"
      ? { ...sNode.op.factor }
      : { x: 1, y: 1, z: 1 };

  return { translation, rotation, scale };
}

/** Rotate a vector by extrinsic X -> Y -> Z (matrix Rz * Ry * Rx). */
export function rotateVecByEulerXYZ(v: Vec3, anglesDeg: Vec3): Vec3 {
  const rx = anglesDeg.x * DEG2RAD;
  const ry = anglesDeg.y * DEG2RAD;
  const rz = anglesDeg.z * DEG2RAD;

  // Rx
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const x1 = v.x;
  const y1 = v.y * cx - v.z * sx;
  const z1 = v.y * sx + v.z * cx;

  // Ry
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;

  // Rz
  const cz = Math.cos(rz), sz = Math.sin(rz);
  return {
    x: x2 * cz - y2 * sz,
    y: x2 * sz + y2 * cz,
    z: z2,
  };
}

/** Inverse rotate a vector by (Rz * Ry * Rx)^T = Rx(-rx) * Ry(-ry) * Rz(-rz). */
export function inverseRotateVecByEulerXYZ(v: Vec3, anglesDeg: Vec3): Vec3 {
  const rx = -anglesDeg.x * DEG2RAD;
  const ry = -anglesDeg.y * DEG2RAD;
  const rz = -anglesDeg.z * DEG2RAD;

  // Rz(-rz)
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const x1 = v.x * cz - v.y * sz;
  const y1 = v.x * sz + v.y * cz;
  const z1 = v.z;

  // Ry(-ry)
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;

  // Rx(-rx)
  const cx = Math.cos(rx), sx = Math.sin(rx);
  return {
    x: x2,
    y: y2 * cx - z2 * sx,
    z: y2 * sx + z2 * cx,
  };
}

function safeScaleInv(s: number): number {
  return Math.abs(s) > 1e-9 ? 1 / s : 1;
}

/** Transform a local-space point into world-space via T * R * S. */
export function transformPointByPart(p: Vec3, t: PartTransform): Vec3 {
  const scaled: Vec3 = {
    x: p.x * t.scale.x,
    y: p.y * t.scale.y,
    z: p.z * t.scale.z,
  };
  const rotated = rotateVecByEulerXYZ(scaled, t.rotation);
  return {
    x: rotated.x + t.translation.x,
    y: rotated.y + t.translation.y,
    z: rotated.z + t.translation.z,
  };
}

/** Inverse-transform a world-space point into local-space via S^-1 * R^-1 * (p - T). */
export function inverseTransformPointByPart(p: Vec3, t: PartTransform): Vec3 {
  const shifted: Vec3 = {
    x: p.x - t.translation.x,
    y: p.y - t.translation.y,
    z: p.z - t.translation.z,
  };
  const unrotated = inverseRotateVecByEulerXYZ(shifted, t.rotation);
  return {
    x: unrotated.x * safeScaleInv(t.scale.x),
    y: unrotated.y * safeScaleInv(t.scale.y),
    z: unrotated.z * safeScaleInv(t.scale.z),
  };
}

/** Transform a unit normal from local to world (via cofactor / inverse-transpose). */
export function transformNormalByPart(n: Vec3, t: PartTransform): Vec3 {
  const invScaled: Vec3 = {
    x: n.x * safeScaleInv(t.scale.x),
    y: n.y * safeScaleInv(t.scale.y),
    z: n.z * safeScaleInv(t.scale.z),
  };
  return normalize3(rotateVecByEulerXYZ(invScaled, t.rotation));
}

/** Inverse-transform a world-space unit normal into local space. */
export function inverseTransformNormalByPart(n: Vec3, t: PartTransform): Vec3 {
  const unrotated = inverseRotateVecByEulerXYZ(n, t.rotation);
  return normalize3({
    x: unrotated.x * t.scale.x,
    y: unrotated.y * t.scale.y,
    z: unrotated.z * t.scale.z,
  });
}

function isUnitScale(s: Vec3): boolean {
  return (
    Math.abs(s.x - 1) < 1e-6 &&
    Math.abs(s.y - 1) < 1e-6 &&
    Math.abs(s.z - 1) < 1e-6
  );
}

/**
 * Transform a part-local Sketch2D into world-space plane + 2D segments so that
 * re-editing an already-moved/rotated/scaled solid lines up cleanly in the viewport.
 */
export function sketchLocalToWorld(
  origin: Vec3,
  xDir: Vec3,
  yDir: Vec3,
  segments: SketchSegment2D[],
  t: PartTransform,
): { plane: ArbitraryPlane; origin: Vec3; segments: SketchSegment2D[] } {
  const worldOrigin = transformPointByPart(origin, t);
  const wxRaw = rotateVecByEulerXYZ(
    { x: xDir.x * t.scale.x, y: xDir.y * t.scale.y, z: xDir.z * t.scale.z },
    t.rotation,
  );
  const worldXDir = normalize3(wxRaw);
  const wyRaw = rotateVecByEulerXYZ(
    { x: yDir.x * t.scale.x, y: yDir.y * t.scale.y, z: yDir.z * t.scale.z },
    t.rotation,
  );
  const worldNormal = normalize3(cross3(wxRaw, wyRaw));
  const worldYDir = normalize3(cross3(worldNormal, worldXDir));

  const plane: ArbitraryPlane = {
    type: "face",
    origin: worldOrigin,
    xDir: worldXDir,
    yDir: worldYDir,
    normal: worldNormal,
  };

  if (isUnitScale(t.scale)) {
    return { plane, origin: worldOrigin, segments };
  }

  const mapPt = (pt: Vec2): Vec2 => {
    const local3: Vec3 = {
      x: origin.x + pt.x * xDir.x + pt.y * yDir.x,
      y: origin.y + pt.x * xDir.y + pt.y * yDir.y,
      z: origin.z + pt.x * xDir.z + pt.y * yDir.z,
    };
    const w3 = transformPointByPart(local3, t);
    const rel: Vec3 = {
      x: w3.x - worldOrigin.x,
      y: w3.y - worldOrigin.y,
      z: w3.z - worldOrigin.z,
    };
    return { x: dot3(rel, worldXDir), y: dot3(rel, worldYDir) };
  };

  const mappedSegments: SketchSegment2D[] = segments.map((seg) =>
    seg.type === "Line"
      ? { type: "Line", start: mapPt(seg.start), end: mapPt(seg.end) }
      : {
          type: "Arc",
          start: mapPt(seg.start),
          end: mapPt(seg.end),
          center: mapPt(seg.center),
          ccw: seg.ccw,
        },
  );
  return { plane, origin: worldOrigin, segments: mappedSegments };
}

/**
 * Inverse-transform a world-space sketch back into part-local space before calling
 * `update_feature`, keeping the part's Translate/Rotate/Scale nodes intact.
 */
export function sketchWorldToLocal(
  worldPlane: SketchPlane,
  worldOrigin: Vec3,
  worldSegments: SketchSegment2D[],
  t: PartTransform,
): { plane: ArbitraryPlane; origin: Vec3; segments: SketchSegment2D[] } {
  const { x_dir: wx, y_dir: wy } = getSketchPlaneDirections(worldPlane);
  const localOrigin = inverseTransformPointByPart(worldOrigin, t);

  const lxRaw = inverseRotateVecByEulerXYZ(wx, t.rotation);
  const localXDir = normalize3({
    x: lxRaw.x * safeScaleInv(t.scale.x),
    y: lxRaw.y * safeScaleInv(t.scale.y),
    z: lxRaw.z * safeScaleInv(t.scale.z),
  });
  const lyRaw = inverseRotateVecByEulerXYZ(wy, t.rotation);
  const lyScaled: Vec3 = {
    x: lyRaw.x * safeScaleInv(t.scale.x),
    y: lyRaw.y * safeScaleInv(t.scale.y),
    z: lyRaw.z * safeScaleInv(t.scale.z),
  };
  const localNormal = normalize3(cross3(localXDir, lyScaled));
  const localYDir = normalize3(cross3(localNormal, localXDir));

  const plane: ArbitraryPlane = {
    type: "face",
    origin: localOrigin,
    xDir: localXDir,
    yDir: localYDir,
    normal: localNormal,
  };

  if (isUnitScale(t.scale)) {
    return { plane, origin: localOrigin, segments: worldSegments };
  }

  const mapPt = (pt: Vec2): Vec2 => {
    const w3: Vec3 = {
      x: worldOrigin.x + pt.x * wx.x + pt.y * wy.x,
      y: worldOrigin.y + pt.x * wx.y + pt.y * wy.y,
      z: worldOrigin.z + pt.x * wx.z + pt.y * wy.z,
    };
    const l3 = inverseTransformPointByPart(w3, t);
    const rel: Vec3 = {
      x: l3.x - localOrigin.x,
      y: l3.y - localOrigin.y,
      z: l3.z - localOrigin.z,
    };
    return { x: dot3(rel, localXDir), y: dot3(rel, localYDir) };
  };

  const mappedSegments: SketchSegment2D[] = worldSegments.map((seg) =>
    seg.type === "Line"
      ? { type: "Line", start: mapPt(seg.start), end: mapPt(seg.end) }
      : {
          type: "Arc",
          start: mapPt(seg.start),
          end: mapPt(seg.end),
          center: mapPt(seg.center),
          ccw: seg.ccw,
        },
  );
  return { plane, origin: localOrigin, segments: mappedSegments };
}
