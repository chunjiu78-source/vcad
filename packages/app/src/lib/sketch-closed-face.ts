import * as THREE from "three";
import { chainClosedProfileSegments } from "@vcad/core";
import type { SketchSegment2D, Vec3 } from "@vcad/ir";

export interface RevolveAxisGeometry {
  linePoints: [number, number, number][];
  arrowPos: [number, number, number];
  labelPos: [number, number, number];
  axisDir: Vec3;
  quaternion: THREE.Quaternion;
}

/**
 * Build a 2D `THREE.Shape` in sketch-local (U/V) coordinates when the
 * sketch segments form a valid closed loop, or return `null` when open.
 */
export function buildClosedProfileShape(
  segments: SketchSegment2D[],
): THREE.Shape | null {
  const chained = chainClosedProfileSegments(segments);
  if (!chained.closed || chained.segments.length === 0) return null;

  const ordered = chained.segments;
  const shape = new THREE.Shape();
  shape.moveTo(ordered[0]!.start.x, ordered[0]!.start.y);

  for (const seg of ordered) {
    if (seg.type === "Line") {
      shape.lineTo(seg.end.x, seg.end.y);
      continue;
    }

    const r = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
    if (r > 1e-6) {
      const a0 = Math.atan2(seg.start.y - seg.center.y, seg.start.x - seg.center.x);
      const a1 = Math.atan2(seg.end.y - seg.center.y, seg.end.x - seg.center.x);
      let da = a1 - a0;
      if (seg.ccw) {
        while (da <= 1e-9) da += Math.PI * 2;
      } else {
        while (da >= -1e-9) da -= Math.PI * 2;
      }
      const steps = Math.max(8, Math.ceil((Math.abs(da) / (Math.PI * 2)) * 48));
      for (let k = 1; k <= steps; k++) {
        const ang = a0 + (da * k) / steps;
        shape.lineTo(
          seg.center.x + r * Math.cos(ang),
          seg.center.y + r * Math.sin(ang),
        );
      }
    } else {
      shape.lineTo(seg.end.x, seg.end.y);
    }
  }

  shape.closePath();
  return shape;
}

/**
 * Build a world-space `THREE.BufferGeometry` for the closed 2D profile on the
 * sketch plane (slightly offset along `normal` to avoid Z-fighting). Returns
 * `null` if the profile is not closed.
 */
export function buildClosedProfileFaceGeometry(
  segments: SketchSegment2D[],
  origin: Vec3,
  xDir: Vec3,
  yDir: Vec3,
  normal: Vec3,
): THREE.BufferGeometry | null {
  const shape = buildClosedProfileShape(segments);
  if (!shape) return null;

  const geo = new THREE.ShapeGeometry(shape);
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(xDir.x, xDir.y, xDir.z),
    new THREE.Vector3(yDir.x, yDir.y, yDir.z),
    new THREE.Vector3(normal.x, normal.y, normal.z),
  );
  basis.setPosition(
    origin.x + normal.x * 0.02,
    origin.y + normal.y * 0.02,
    origin.z + normal.z * 0.02,
  );
  geo.applyMatrix4(basis);
  return geo;
}

/**
 * Compute world-space line endpoints, direction arrow pose, and label anchor
 * for the revolve axis (`origin` along `flip ? -xDir : xDir`) matching
 * `addRevolve`.
 */
export function computeRevolveAxisSegment(
  segments: SketchSegment2D[],
  origin: Vec3,
  xDir: Vec3,
  flip: boolean,
): RevolveAxisGeometry {
  let minU = 0;
  let maxU = 0;
  let hasBounds = false;

  for (const seg of segments) {
    for (const u of [seg.start.x, seg.end.x]) {
      if (!hasBounds) {
        minU = u;
        maxU = u;
        hasBounds = true;
      } else {
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
      }
    }
    if (seg.type === "Arc") {
      const r = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
      minU = Math.min(minU, seg.center.x - r);
      maxU = Math.max(maxU, seg.center.x + r);
    }
  }

  const uStart = Math.min(minU - 25, -40);
  const uEnd = Math.max(maxU + 25, 40);

  const pMin: [number, number, number] = [
    origin.x + xDir.x * uStart,
    origin.y + xDir.y * uStart,
    origin.z + xDir.z * uStart,
  ];
  const pMax: [number, number, number] = [
    origin.x + xDir.x * uEnd,
    origin.y + xDir.y * uEnd,
    origin.z + xDir.z * uEnd,
  ];

  const axisDir: Vec3 = flip
    ? {
        x: xDir.x === 0 ? 0 : -xDir.x,
        y: xDir.y === 0 ? 0 : -xDir.y,
        z: xDir.z === 0 ? 0 : -xDir.z,
      }
    : { x: xDir.x, y: xDir.y, z: xDir.z };

  const arrowPos = flip ? pMin : pMax;
  const labelPos: [number, number, number] = [
    arrowPos[0] + axisDir.x * 6,
    arrowPos[1] + axisDir.y * 6,
    arrowPos[2] + axisDir.z * 6,
  ];

  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(axisDir.x, axisDir.y, axisDir.z).normalize(),
  );

  return {
    linePoints: [pMin, pMax],
    arrowPos,
    labelPos,
    axisDir,
    quaternion,
  };
}
