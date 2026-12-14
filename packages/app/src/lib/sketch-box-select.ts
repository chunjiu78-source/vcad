import * as THREE from "three";
import { getPlaneBasis, type SketchPlane } from "@vcad/core";
import type { SketchSegment2D, Vec2, Vec3 } from "@vcad/ir";

export interface ScreenBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/**
 * Liang-Barsky 2D segment vs axis-aligned rectangle intersection test.
 * Returns true if any part of segment [a, b] lies inside or crosses `box`.
 */
export function segmentIntersectsScreenRect(
  a: ScreenPoint,
  b: ScreenPoint,
  box: ScreenBox,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;

  const checks: [number, number][] = [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }

  return t0 <= t1;
}

/**
 * Convert a 2D sketch point into Three.js display world coordinates (Y-up).
 * Matches `ViewportContent`'s `-90°X` group rotation: kernel `(x, y, z) -> (x, z, -y)`.
 */
export function sketchPointToDisplayWorld(
  pt: Vec2,
  origin: Vec3,
  xDir: Vec3,
  yDir: Vec3,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const kx = origin.x + pt.x * xDir.x + pt.y * yDir.x;
  const ky = origin.y + pt.x * xDir.y + pt.y * yDir.y;
  const kz = origin.z + pt.x * xDir.z + pt.y * yDir.z;
  return out.set(kx, kz, -ky);
}

function projectSketchPointToScreen(
  pt: Vec2,
  origin: Vec3,
  xDir: Vec3,
  yDir: Vec3,
  camera: THREE.Camera,
  width: number,
  height: number,
  tmpVec: THREE.Vector3,
): ScreenPoint {
  sketchPointToDisplayWorld(pt, origin, xDir, yDir, tmpVec);
  tmpVec.project(camera);
  return {
    x: ((tmpVec.x + 1) / 2) * width,
    y: ((1 - tmpVec.y) / 2) * height,
  };
}

/**
 * Return indices of all sketch segments whose projected geometry intersects `box`.
 */
export function selectSketchSegmentsInScreenBox(
  segments: SketchSegment2D[],
  plane: SketchPlane,
  origin: Vec3,
  camera: THREE.Camera,
  viewportSize: { width: number; height: number },
  box: ScreenBox,
): number[] {
  if (segments.length === 0) return [];
  const { xDir, yDir } = getPlaneBasis(plane);
  const tmpVec = new THREE.Vector3();
  const matched: number[] = [];
  const arcSteps = 12;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.type === "Line") {
      const a = projectSketchPointToScreen(
        seg.start,
        origin,
        xDir,
        yDir,
        camera,
        viewportSize.width,
        viewportSize.height,
        tmpVec,
      );
      const b = projectSketchPointToScreen(
        seg.end,
        origin,
        xDir,
        yDir,
        camera,
        viewportSize.width,
        viewportSize.height,
        tmpVec,
      );
      if (segmentIntersectsScreenRect(a, b, box)) {
        matched.push(i);
      }
      continue;
    }

    // Arc: approximate with polyline chords matching SketchGeometry3D.
    const radius = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
    const startAngle = Math.atan2(seg.start.y - seg.center.y, seg.start.x - seg.center.x);
    const endAngle = Math.atan2(seg.end.y - seg.center.y, seg.end.x - seg.center.x);
    let angleDiff = endAngle - startAngle;
    if (seg.ccw && angleDiff < 0) angleDiff += 2 * Math.PI;
    if (!seg.ccw && angleDiff > 0) angleDiff -= 2 * Math.PI;

    let prev = projectSketchPointToScreen(
      seg.start,
      origin,
      xDir,
      yDir,
      camera,
      viewportSize.width,
      viewportSize.height,
      tmpVec,
    );

    let hit = false;
    for (let step = 1; step <= arcSteps; step++) {
      const angle = startAngle + (angleDiff * step) / arcSteps;
      const pt2d: Vec2 = {
        x: seg.center.x + radius * Math.cos(angle),
        y: seg.center.y + radius * Math.sin(angle),
      };
      const curr = projectSketchPointToScreen(
        pt2d,
        origin,
        xDir,
        yDir,
        camera,
        viewportSize.width,
        viewportSize.height,
        tmpVec,
      );
      if (segmentIntersectsScreenRect(prev, curr, box)) {
        hit = true;
        break;
      }
      prev = curr;
    }

    if (hit) matched.push(i);
  }

  return matched;
}
