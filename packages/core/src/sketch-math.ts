/**
 * Kernel-backed sketch math utilities.
 *
 * This module wraps the pure-function helpers exported by
 * `vcad-kernel-wasm` (plane projection, snap, hit-test, shape builders)
 * so the web app can share the same code as the TUI and the WASM
 * `SketchSession`. Each function has a lightweight JS fallback that runs
 * when the WASM module isn't hydrated yet — that makes the utilities
 * safe to call from synchronous Zustand reducers and React render paths.
 *
 * Prefer using these helpers over re-deriving the math in components —
 * that's how the old `SketchPlane3D.tsx` and `sketch-store.ts` ended up
 * with three different copies of the same rectangle builder.
 */

import type { Vec2, Vec3, SketchSegment2D, SketchConstraint, EntityRef } from "@vcad/ir";
import type { SketchPlane } from "./types.js";
import { getKernelWasmSync } from "./wasm-singleton.js";

// ---------------------------------------------------------------------------
// WASM accessor
// ---------------------------------------------------------------------------

type SketchMathWasm = {
  sketchPlaneBasis?: (planeJson: string) => string;
  sketchWorldToSketch?: (planeJson: string, wx: number, wy: number, wz: number) => string;
  sketchToWorld?: (planeJson: string, sx: number, sy: number) => string;
  sketchPlaneIntersectRay?: (
    planeJson: string,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
  ) => string;
  sketchSnap?: (
    segmentsJson: string,
    x: number,
    y: number,
    gridEnabled: boolean,
    gridSize: number,
    pointEnabled: boolean,
    pointTolerance: number,
  ) => string;
  sketchHitTest?: (
    segmentsJson: string,
    x: number,
    y: number,
    tolerance: number,
  ) => number;
  sketchRectangleSegments?: (p1x: number, p1y: number, p2x: number, p2y: number) => string;
  sketchCircleSegments?: (
    cx: number,
    cy: number,
    radius: number,
    segments: number,
  ) => string;
};

function kernel(): SketchMathWasm | null {
  return getKernelWasmSync() as unknown as SketchMathWasm | null;
}

/**
 * Serialize a [`SketchPlane`] into the JSON shape accepted by the WASM
 * helpers. Axis-aligned planes become a string (`"XY"` / `"XZ"` / `"YZ"`);
 * face-derived planes become the `{origin, xDir, yDir}` object.
 */
function planeToJson(plane: SketchPlane): string {
  if (typeof plane === "string") {
    return JSON.stringify(plane);
  }
  return JSON.stringify({
    origin: [plane.origin.x, plane.origin.y, plane.origin.z],
    xDir: [plane.xDir.x, plane.xDir.y, plane.xDir.z],
    yDir: [plane.yDir.x, plane.yDir.y, plane.yDir.z],
  });
}

// ---------------------------------------------------------------------------
// Plane basis
// ---------------------------------------------------------------------------

export interface PlaneBasis {
  origin: Vec3;
  xDir: Vec3;
  yDir: Vec3;
  normal: Vec3;
}

/** Get a plane's origin + in-plane axes + normal as `Vec3`s. */
export function getPlaneBasis(plane: SketchPlane): PlaneBasis {
  const wasm = kernel();
  if (wasm?.sketchPlaneBasis) {
    const raw = wasm.sketchPlaneBasis(planeToJson(plane));
    const parsed = JSON.parse(raw) as {
      origin: [number, number, number];
      xDir: [number, number, number];
      yDir: [number, number, number];
      normal: [number, number, number];
    };
    return {
      origin: { x: parsed.origin[0], y: parsed.origin[1], z: parsed.origin[2] },
      xDir: { x: parsed.xDir[0], y: parsed.xDir[1], z: parsed.xDir[2] },
      yDir: { x: parsed.yDir[0], y: parsed.yDir[1], z: parsed.yDir[2] },
      normal: { x: parsed.normal[0], y: parsed.normal[1], z: parsed.normal[2] },
    };
  }
  return getPlaneBasisJs(plane);
}

function getPlaneBasisJs(plane: SketchPlane): PlaneBasis {
  if (typeof plane === "string") {
    switch (plane) {
      case "XY":
        return {
          origin: { x: 0, y: 0, z: 0 },
          xDir: { x: 1, y: 0, z: 0 },
          yDir: { x: 0, y: 1, z: 0 },
          normal: { x: 0, y: 0, z: 1 },
        };
      case "XZ":
        return {
          origin: { x: 0, y: 0, z: 0 },
          xDir: { x: 1, y: 0, z: 0 },
          yDir: { x: 0, y: 0, z: 1 },
          normal: { x: 0, y: -1, z: 0 },
        };
      case "YZ":
        return {
          origin: { x: 0, y: 0, z: 0 },
          xDir: { x: 0, y: 1, z: 0 },
          yDir: { x: 0, y: 0, z: 1 },
          normal: { x: 1, y: 0, z: 0 },
        };
    }
  }
  return {
    origin: plane.origin,
    xDir: plane.xDir,
    yDir: plane.yDir,
    normal: plane.normal,
  };
}

// ---------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------

/** Project a 3D world point onto a plane and return local 2D coordinates. */
export function worldToSketch(plane: SketchPlane, world: Vec3): Vec2 {
  const wasm = kernel();
  if (wasm?.sketchWorldToSketch) {
    const raw = wasm.sketchWorldToSketch(planeToJson(plane), world.x, world.y, world.z);
    const [x, y] = JSON.parse(raw) as [number, number];
    return { x, y };
  }
  const { origin, xDir, yDir } = getPlaneBasisJs(plane);
  const dx = world.x - origin.x;
  const dy = world.y - origin.y;
  const dz = world.z - origin.z;
  return {
    x: dx * xDir.x + dy * xDir.y + dz * xDir.z,
    y: dx * yDir.x + dy * yDir.y + dz * yDir.z,
  };
}

/** Convert 2D sketch coordinates to a 3D world point. */
export function sketchToWorld(plane: SketchPlane, pt: Vec2): Vec3 {
  const wasm = kernel();
  if (wasm?.sketchToWorld) {
    const raw = wasm.sketchToWorld(planeToJson(plane), pt.x, pt.y);
    const [x, y, z] = JSON.parse(raw) as [number, number, number];
    return { x, y, z };
  }
  const { origin, xDir, yDir } = getPlaneBasisJs(plane);
  return {
    x: origin.x + pt.x * xDir.x + pt.y * yDir.x,
    y: origin.y + pt.x * xDir.y + pt.y * yDir.y,
    z: origin.z + pt.x * xDir.z + pt.y * yDir.z,
  };
}

/**
 * Intersect a world-space ray with the sketch plane and return the hit
 * in 2D sketch coordinates. Returns `null` for rays parallel to the
 * plane.
 */
export function intersectRay(
  plane: SketchPlane,
  rayOrigin: Vec3,
  rayDir: Vec3,
): Vec2 | null {
  const wasm = kernel();
  if (wasm?.sketchPlaneIntersectRay) {
    const raw = wasm.sketchPlaneIntersectRay(
      planeToJson(plane),
      rayOrigin.x,
      rayOrigin.y,
      rayOrigin.z,
      rayDir.x,
      rayDir.y,
      rayDir.z,
    );
    if (raw === "null") return null;
    const [x, y] = JSON.parse(raw) as [number, number];
    return { x, y };
  }
  const { origin, normal } = getPlaneBasisJs(plane);
  const denom = rayDir.x * normal.x + rayDir.y * normal.y + rayDir.z * normal.z;
  if (Math.abs(denom) < 1e-12) return null;
  const diff = {
    x: origin.x - rayOrigin.x,
    y: origin.y - rayOrigin.y,
    z: origin.z - rayOrigin.z,
  };
  const t = (diff.x * normal.x + diff.y * normal.y + diff.z * normal.z) / denom;
  const hit = {
    x: rayOrigin.x + t * rayDir.x,
    y: rayOrigin.y + t * rayDir.y,
    z: rayOrigin.z + t * rayDir.z,
  };
  return worldToSketch(plane, hit);
}

// ---------------------------------------------------------------------------
// Snap & hit-test
// ---------------------------------------------------------------------------

export interface SnapOptions {
  gridEnabled: boolean;
  gridSize: number;
  pointEnabled: boolean;
  pointTolerance: number;
}

export interface SnapResult {
  /** Snapped position in sketch coordinates. */
  snapped: Vec2;
  /** The vertex the cursor snapped to, if any. */
  target: Vec2 | null;
}

/**
 * Snap a cursor position against a segment list. Vertex snaps take
 * precedence over grid snaps — same rules the TUI uses.
 */
export function snapPoint(
  segments: SketchSegment2D[],
  point: Vec2,
  opts: SnapOptions,
): SnapResult {
  const wasm = kernel();
  if (wasm?.sketchSnap) {
    const raw = wasm.sketchSnap(
      JSON.stringify(segments),
      point.x,
      point.y,
      opts.gridEnabled,
      opts.gridSize,
      opts.pointEnabled,
      opts.pointTolerance,
    );
    const parsed = JSON.parse(raw) as {
      x: number;
      y: number;
      snapTarget: [number, number] | null;
    };
    return {
      snapped: { x: parsed.x, y: parsed.y },
      target: parsed.snapTarget
        ? { x: parsed.snapTarget[0], y: parsed.snapTarget[1] }
        : null,
    };
  }
  return snapPointJs(segments, point, opts);
}

function snapPointJs(
  segments: SketchSegment2D[],
  point: Vec2,
  opts: SnapOptions,
): SnapResult {
  if (opts.pointEnabled) {
    const tol = opts.pointTolerance;
    const tol2 = tol * tol;
    for (const seg of segments) {
      for (const v of [seg.start, seg.end]) {
        const dx = point.x - v.x;
        const dy = point.y - v.y;
        if (dx * dx + dy * dy < tol2) {
          return { snapped: { x: v.x, y: v.y }, target: { x: v.x, y: v.y } };
        }
      }
    }
  }
  if (opts.gridEnabled && opts.gridSize > 0) {
    const g = opts.gridSize;
    return {
      snapped: {
        x: Math.round(point.x / g) * g,
        y: Math.round(point.y / g) * g,
      },
      target: null,
    };
  }
  return { snapped: point, target: null };
}

/**
 * Find the index of the segment closest to `(point.x, point.y)` within
 * `tolerance`, or `null` if nothing is close enough.
 */
export function hitTestSegments(
  segments: SketchSegment2D[],
  point: Vec2,
  tolerance: number,
): number | null {
  const wasm = kernel();
  if (wasm?.sketchHitTest) {
    const idx = wasm.sketchHitTest(
      JSON.stringify(segments),
      point.x,
      point.y,
      tolerance,
    );
    return idx < 0 ? null : idx;
  }
  return hitTestSegmentsJs(segments, point, tolerance);
}

function hitTestSegmentsJs(
  segments: SketchSegment2D[],
  point: Vec2,
  tolerance: number,
  filterType?: "Line" | "Arc",
): number | null {
  let best: { idx: number; dist: number } | null = null;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (filterType && seg.type !== filterType) continue;
    let d: number;
    if (seg.type === "Line") {
      d = pointToSegmentDistance(point, seg.start, seg.end);
    } else {
      const r = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
      d = Math.abs(Math.hypot(point.x - seg.center.x, point.y - seg.center.y) - r);
    }
    if (d < tolerance && (best === null || d < best.dist)) {
      best = { idx: i, dist: d };
    }
  }
  return best ? best.idx : null;
}

/**
 * Find the closest segment matching `filterType` ("Line" or "Arc") within
 * `tolerance`, or `null` if none matches.
 */
export function hitTestSegmentsByKind(
  segments: SketchSegment2D[],
  point: Vec2,
  tolerance: number,
  filterType?: "Line" | "Arc",
): number | null {
  if (!filterType) return hitTestSegments(segments, point, tolerance);
  return hitTestSegmentsJs(segments, point, tolerance, filterType);
}

/** Resolve an `EntityRef` (endpoint or arc center) to its 2D sketch position. */
export function resolveEntityRefPoint(
  segments: readonly SketchSegment2D[],
  ref: EntityRef,
): Vec2 | null {
  const seg = segments[ref.index];
  if (!seg) return null;
  switch (ref.type) {
    case "Point":
    case "LineStart":
    case "ArcStart":
      return seg.start;
    case "LineEnd":
    case "ArcEnd":
      return seg.end;
    case "Center":
      return seg.type === "Arc" ? seg.center : null;
  }
}

/** Compare two `EntityRef` values by type and segment index. */
export function entityRefEquals(a: EntityRef, b: EntityRef): boolean {
  return a.type === b.type && a.index === b.index;
}

/**
 * Find the closest pickable sketch vertex or arc center within `tolerance`.
 * Prefers centers/endpoints directly under the cursor.
 */
export function hitTestPoint(
  segments: readonly SketchSegment2D[],
  point: Vec2,
  tolerance: number,
): EntityRef | null {
  let bestRef: EntityRef | null = null;
  let bestDist = tolerance;
  const consider = (ref: EntityRef, pos: Vec2) => {
    const d = Math.hypot(point.x - pos.x, point.y - pos.y);
    if (d < bestDist) {
      bestDist = d;
      bestRef = ref;
    }
  };
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.type === "Line") {
      consider({ type: "LineStart", index: i }, seg.start);
      consider({ type: "LineEnd", index: i }, seg.end);
    } else {
      consider({ type: "Center", index: i }, seg.center);
      consider({ type: "ArcStart", index: i }, seg.start);
      consider({ type: "ArcEnd", index: i }, seg.end);
    }
  }
  return bestRef;
}

function pointToSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2),
  );
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// ---------------------------------------------------------------------------
// Shape builders
// ---------------------------------------------------------------------------

/** Build the four line segments of an axis-aligned rectangle. */
export function buildRectangle(p1: Vec2, p2: Vec2): SketchSegment2D[] {
  const wasm = kernel();
  if (wasm?.sketchRectangleSegments) {
    const raw = wasm.sketchRectangleSegments(p1.x, p1.y, p2.x, p2.y);
    return JSON.parse(raw) as SketchSegment2D[];
  }
  const minX = Math.min(p1.x, p2.x);
  const maxX = Math.max(p1.x, p2.x);
  const minY = Math.min(p1.y, p2.y);
  const maxY = Math.max(p1.y, p2.y);
  return [
    { type: "Line", start: { x: minX, y: minY }, end: { x: maxX, y: minY } },
    { type: "Line", start: { x: maxX, y: minY }, end: { x: maxX, y: maxY } },
    { type: "Line", start: { x: maxX, y: maxY }, end: { x: minX, y: maxY } },
    { type: "Line", start: { x: minX, y: maxY }, end: { x: minX, y: minY } },
  ];
}

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/** 2D axis-aligned bounds in sketch-local (U/V) coordinates. */
export interface SketchBounds2D {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

/**
 * Tight 2D bounds of a sketch in its plane-local coordinates. Line endpoints
 * are included as-is; arcs also contribute any of the cardinal extremes
 * (+/-U, +/-V relative to center) that the swept angle actually covers, so a
 * quarter-arc doesn't get bounded by the full enclosing circle.
 *
 * Returns `null` for an empty segment list — callers should fall back to a
 * default extent rather than fitting to nothing.
 */
export function computeSketchBounds(
  segments: SketchSegment2D[],
): SketchBounds2D | null {
  if (segments.length === 0) return null;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  const expand = (x: number, y: number) => {
    if (x < minU) minU = x;
    if (x > maxU) maxU = x;
    if (y < minV) minV = y;
    if (y > maxV) maxV = y;
  };

  for (const seg of segments) {
    expand(seg.start.x, seg.start.y);
    expand(seg.end.x, seg.end.y);

    if (seg.type === "Arc") {
      const r = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
      const a0 = Math.atan2(seg.start.y - seg.center.y, seg.start.x - seg.center.x);
      const a1 = Math.atan2(seg.end.y - seg.center.y, seg.end.x - seg.center.x);

      // Resolve signed sweep for the direction flag, then check which of the
      // four cardinal angles (0, π/2, π, -π/2) fall inside it.
      let sweep = a1 - a0;
      if (seg.ccw && sweep < 0) sweep += 2 * Math.PI;
      if (!seg.ccw && sweep > 0) sweep -= 2 * Math.PI;

      const cardinals = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
      for (const c of cardinals) {
        // Distance from the start angle to this cardinal, in sweep direction.
        let d = c - a0;
        if (seg.ccw) {
          while (d < 0) d += 2 * Math.PI;
          while (d > 2 * Math.PI) d -= 2 * Math.PI;
          if (d <= sweep) {
            expand(
              seg.center.x + r * Math.cos(c),
              seg.center.y + r * Math.sin(c),
            );
          }
        } else {
          while (d > 0) d -= 2 * Math.PI;
          while (d < -2 * Math.PI) d += 2 * Math.PI;
          if (d >= sweep) {
            expand(
              seg.center.x + r * Math.cos(c),
              seg.center.y + r * Math.sin(c),
            );
          }
        }
      }
    }
  }

  if (!isFinite(minU) || !isFinite(maxU) || !isFinite(minV) || !isFinite(maxV)) {
    return null;
  }
  return { minU, maxU, minV, maxV };
}

export interface CircleSegmentOptions {
  /** Maximum chord sagitta (radial) error in mm. Default: 0.08 mm. */
  tolerance?: number;
  /** Minimum segment count (rounded up to multiple of 4). Default: 8. */
  min?: number;
  /** Maximum segment count. Default: 32. */
  max?: number;
}

/**
 * Compute an adaptive segment count for a circle/arc from its radius and a
 * chord-error (sagitta) tolerance: N >= pi / acos(1 - tol / r), rounded up to
 * a multiple of 4 so cardinal axis points stay aligned.
 */
export function computeCircleSegments(
  radius: number,
  options: CircleSegmentOptions = {},
): number {
  const tolerance = options.tolerance ?? 0.08;
  const min = options.min ?? 8;
  const max = options.max ?? 32;
  if (!Number.isFinite(radius) || radius <= 0) return min;

  const clampedRatio = Math.min(0.5, Math.max(1e-6, tolerance / radius));
  const raw = Math.ceil(Math.PI / Math.acos(1 - clampedRatio));
  const aligned = Math.ceil(raw / 4) * 4;
  return Math.max(min, Math.min(max, aligned));
}

/** Build an N-sided polygonal approximation of a circle as arc segments.
 *  When `segments` is omitted, chooses an adaptive count from `radius`. */
export function buildCircle(
  center: Vec2,
  radius: number,
  segments?: number,
): SketchSegment2D[] {
  const count = segments ?? computeCircleSegments(radius);
  const wasm = kernel();
  if (wasm?.sketchCircleSegments) {
    const raw = wasm.sketchCircleSegments(center.x, center.y, radius, count);
    return JSON.parse(raw) as SketchSegment2D[];
  }
  const n = Math.max(3, count);
  const out: SketchSegment2D[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n;
    const a1 = (2 * Math.PI * (i + 1)) / n;
    out.push({
      type: "Arc",
      start: {
        x: center.x + radius * Math.cos(a0),
        y: center.y + radius * Math.sin(a0),
      },
      end: {
        x: center.x + radius * Math.cos(a1),
        y: center.y + radius * Math.sin(a1),
      },
      center,
      ccw: true,
    });
  }
  return out;
}

export interface ChainedSegmentMapping {
  index: number;
  reversed: boolean;
}

export interface ChainedProfileResult {
  segments: SketchSegment2D[];
  closed: boolean;
  maxGap: number;
  /** Maps original segment index -> chained segment index and endpoint reversal flag. */
  mapping?: Map<number, ChainedSegmentMapping>;
}

function cloneSegmentWithEndpoints(
  seg: SketchSegment2D,
  start: Vec2,
  end: Vec2,
  reversed: boolean,
): SketchSegment2D {
  if (seg.type === "Arc") {
    return {
      type: "Arc",
      start: { x: start.x, y: start.y },
      end: { x: end.x, y: end.y },
      center: { x: seg.center.x, y: seg.center.y },
      ccw: reversed ? !seg.ccw : seg.ccw,
    };
  }
  return {
    type: "Line",
    start: { x: start.x, y: start.y },
    end: { x: end.x, y: end.y },
  };
}

/**
 * Reorder and reverse segments drawn in arbitrary order/direction into a
 * head-to-tail closed loop compatible with `SketchProfile::new`.
 */
export function chainClosedProfileSegments(
  segments: SketchSegment2D[],
  tol = 1e-2,
): ChainedProfileResult {
  const validEntries: { origIdx: number; seg: SketchSegment2D }[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if (Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) > 1e-9) {
      validEntries.push({ origIdx: i, seg: s });
    }
  }
  if (validEntries.length === 0) {
    return { segments, closed: false, maxGap: Infinity };
  }
  if (validEntries.length === 1) {
    const only = validEntries[0]!.seg;
    const gap = Math.hypot(only.end.x - only.start.x, only.end.y - only.start.y);
    return { segments: [only], closed: false, maxGap: gap };
  }

  const used = new Array<boolean>(validEntries.length).fill(false);
  const firstEntry = validEntries[0]!;
  const ordered: SketchSegment2D[] = [
    cloneSegmentWithEndpoints(firstEntry.seg, firstEntry.seg.start, firstEntry.seg.end, false),
  ];
  const mapping = new Map<number, ChainedSegmentMapping>([
    [firstEntry.origIdx, { index: 0, reversed: false }],
  ]);
  used[0] = true;
  let maxGap = 0;

  for (let step = 1; step < validEntries.length; step++) {
    const tail = ordered[ordered.length - 1]!.end;
    let bestIdx = -1;
    let bestRev = false;
    let bestDist = Infinity;

    for (let j = 0; j < validEntries.length; j++) {
      if (used[j]) continue;
      const cand = validEntries[j]!.seg;
      const dStart = Math.hypot(cand.start.x - tail.x, cand.start.y - tail.y);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = j;
        bestRev = false;
      }
      const dEnd = Math.hypot(cand.end.x - tail.x, cand.end.y - tail.y);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        bestIdx = j;
        bestRev = true;
      }
    }

    if (bestIdx === -1 || bestDist > tol) {
      return { segments, closed: false, maxGap: bestIdx === -1 ? Infinity : bestDist };
    }

    used[bestIdx] = true;
    maxGap = Math.max(maxGap, bestDist);
    const chosenEntry = validEntries[bestIdx]!;
    const chosen = chosenEntry.seg;
    const nextEnd = bestRev ? chosen.start : chosen.end;
    mapping.set(chosenEntry.origIdx, { index: ordered.length, reversed: bestRev });
    ordered.push(cloneSegmentWithEndpoints(chosen, tail, nextEnd, bestRev));
  }

  const head = ordered[0]!.start;
  const last = ordered[ordered.length - 1]!;
  const closeGap = Math.hypot(last.end.x - head.x, last.end.y - head.y);
  const hasEnoughSegments =
    ordered.length >= 3 || ordered.some((s) => s.type === "Arc");
  if (!hasEnoughSegments || closeGap > tol) {
    return { segments, closed: false, maxGap: closeGap };
  }

  ordered[ordered.length - 1] = cloneSegmentWithEndpoints(
    last,
    last.start,
    head,
    false,
  );
  return {
    segments: ordered,
    closed: true,
    maxGap: Math.max(maxGap, closeGap),
    mapping,
  };
}

function remapChainedEntityRef(
  ref: EntityRef,
  mapping: Map<number, ChainedSegmentMapping>,
): EntityRef | null {
  if (ref.type === "Point") return ref;
  const entry = mapping.get(ref.index);
  if (!entry) return null;
  if (!entry.reversed) return { ...ref, index: entry.index };
  switch (ref.type) {
    case "LineStart":
      return { type: "LineEnd", index: entry.index };
    case "LineEnd":
      return { type: "LineStart", index: entry.index };
    case "ArcStart":
      return { type: "ArcEnd", index: entry.index };
    case "ArcEnd":
      return { type: "ArcStart", index: entry.index };
    case "Center":
      return { type: "Center", index: entry.index };
  }
}

/**
 * Remap session sketch constraints onto the segment indices/orientations
 * produced by `chainClosedProfileSegments`.
 */
export function remapConstraintsForChainedSegments(
  constraints: readonly SketchConstraint[],
  mapping: Map<number, ChainedSegmentMapping> | undefined,
): SketchConstraint[] {
  if (!mapping) return [...constraints];
  const out: SketchConstraint[] = [];
  for (const c of constraints) {
    switch (c.type) {
      case "Horizontal":
      case "Vertical":
      case "Length": {
        const line = mapping.get(c.line)?.index;
        if (line !== undefined) out.push({ ...c, line });
        break;
      }
      case "Parallel":
      case "Perpendicular":
      case "EqualLength":
      case "LineLineDistance":
      case "Angle": {
        const lineA = mapping.get(c.lineA)?.index;
        const lineB = mapping.get(c.lineB)?.index;
        if (lineA !== undefined && lineB !== undefined) out.push({ ...c, lineA, lineB });
        break;
      }
      case "Radius":
      case "Diameter": {
        const circle = mapping.get(c.circle)?.index;
        if (circle !== undefined) out.push({ ...c, circle });
        break;
      }
      case "EqualRadius":
      case "Concentric": {
        const circleA = mapping.get(c.circleA)?.index;
        const circleB = mapping.get(c.circleB)?.index;
        if (circleA !== undefined && circleB !== undefined) {
          out.push({ ...c, circleA, circleB });
        }
        break;
      }
      case "Tangent": {
        const line = mapping.get(c.line)?.index;
        const curve = mapping.get(c.curve)?.index;
        const atPoint = c.atPoint ? remapChainedEntityRef(c.atPoint, mapping) ?? undefined : undefined;
        if (line !== undefined && curve !== undefined) {
          out.push({ ...c, line, curve, ...(atPoint ? { atPoint } : {}) });
        }
        break;
      }
      case "LineThroughCenter": {
        const line = mapping.get(c.line)?.index;
        const circle = mapping.get(c.circle)?.index;
        if (line !== undefined && circle !== undefined) out.push({ ...c, line, circle });
        break;
      }
      case "Coincident":
      case "OffsetCoincident":
      case "Distance": {
        const pointA = remapChainedEntityRef(c.pointA, mapping);
        const pointB = remapChainedEntityRef(c.pointB, mapping);
        if (pointA && pointB) out.push({ ...c, pointA, pointB });
        break;
      }
      case "Symmetric": {
        const pointA = remapChainedEntityRef(c.pointA, mapping);
        const pointB = remapChainedEntityRef(c.pointB, mapping);
        const axis = mapping.get(c.axis)?.index;
        if (pointA && pointB && axis !== undefined) out.push({ ...c, pointA, pointB, axis });
        break;
      }
      case "PointOnLine":
      case "Midpoint":
      case "PointLineDistance": {
        const point = remapChainedEntityRef(c.point, mapping);
        const line = mapping.get(c.line)?.index;
        if (point && line !== undefined) out.push({ ...c, point, line });
        break;
      }
      case "PointOnCircle": {
        const point = remapChainedEntityRef(c.point, mapping);
        const circle = mapping.get(c.circle)?.index;
        if (point && circle !== undefined) out.push({ ...c, point, circle });
        break;
      }
      case "HorizontalDistance":
      case "VerticalDistance": {
        const point = remapChainedEntityRef(c.point, mapping);
        const pointB = c.pointB ? remapChainedEntityRef(c.pointB, mapping) : undefined;
        if (point && (!c.pointB || pointB)) {
          out.push({ ...c, point, ...(pointB ? { pointB } : {}) });
        }
        break;
      }
      case "Fixed": {
        const point = remapChainedEntityRef(c.point, mapping);
        if (point) out.push({ ...c, point });
        break;
      }
    }
  }
  return out;
}

export interface HelixSweepNormalizeOptions {
  /** Maximum effective profile vertex count after Rust arc tessellation. Default: 32. */
  maxVertices?: number;
  /** Helix turn count; when provided, circle/arc profiles are bounded adaptively as line chords. */
  turns?: number;
}

/**
 * Reduce dense arc chains (such as 16–32 arc circles) before Helix sweep so
 * downstream `arc_segments = 8` tessellation stays within ~32 profile vertices
 * instead of exploding into 20k+ bilinear BRep faces.
 *
 * When `turns` is provided, circular/arc profiles are converted directly to
 * bounded `Line` chord segments (`8–16` sides depending on turns) so Rust does
 * not re-subdivide every arc by `arc_segments = 8` on top of `(turns * 48)` path steps.
 */
export function normalizeSegmentsForHelixSweep(
  segments: SketchSegment2D[],
  maxVerticesOrOptions: number | HelixSweepNormalizeOptions = 32,
): SketchSegment2D[] {
  const opts =
    typeof maxVerticesOrOptions === "number"
      ? { maxVertices: maxVerticesOrOptions }
      : maxVerticesOrOptions;
  const turns = opts.turns;
  const adaptiveCap =
    turns !== undefined && Number.isFinite(turns) && turns > 0
      ? Math.max(8, Math.min(16, Math.round(32 / Math.max(1, turns))))
      : undefined;
  const maxVertices = opts.maxVertices ?? adaptiveCap ?? 32;

  const arcCount = segments.filter((s) => s.type === "Arc").length;
  const lineCount = segments.length - arcCount;
  if (arcCount === 0) {
    return segments;
  }
  if (adaptiveCap === undefined && lineCount + arcCount * 8 <= maxVertices) {
    return segments;
  }

  // When turns is omitted (legacy callers/tests), collapse a full circle of many
  // small arcs into 4 quarter-arcs (4 * 8 = 32 sides). When turns is known,
  // convert to exact `adaptiveCap` chord Lines so Rust's `arc_segments=8` won't
  // multiply the triangle count by 4-8x.
  if (arcCount === segments.length && segments.length >= 4) {
    const first = segments[0]!;
    if (first.type === "Arc") {
      const r0 = Math.hypot(first.start.x - first.center.x, first.start.y - first.center.y);
      const isSingleCircle = segments.every((s) => {
        if (s.type !== "Arc") return false;
        const r = Math.hypot(s.start.x - s.center.x, s.start.y - s.center.y);
        return (
          Math.hypot(s.center.x - first.center.x, s.center.y - first.center.y) < 1e-4 &&
          Math.abs(r - r0) < 1e-3 &&
          s.ccw === first.ccw
        );
      });
      const last = segments[segments.length - 1]!;
      if (
        isSingleCircle &&
        Math.hypot(first.start.x - last.end.x, first.start.y - last.end.y) < 1e-3
      ) {
        if (adaptiveCap === undefined) {
          if (segments.length >= 8) {
            return buildCircle(first.center, r0, 4);
          }
          return segments;
        }
        const n = adaptiveCap;
        const baseAngle = Math.atan2(first.start.y - first.center.y, first.start.x - first.center.x);
        const dir = first.ccw ? 1 : -1;
        const circleLines: SketchSegment2D[] = [];
        for (let i = 0; i < n; i++) {
          const a0 = baseAngle + dir * ((2 * Math.PI * i) / n);
          const a1 = baseAngle + dir * ((2 * Math.PI * ((i + 1) % n)) / n);
          circleLines.push({
            type: "Line",
            start: {
              x: first.center.x + r0 * Math.cos(a0),
              y: first.center.y + r0 * Math.sin(a0),
            },
            end: {
              x: first.center.x + r0 * Math.cos(a1),
              y: first.center.y + r0 * Math.sin(a1),
            },
          });
        }
        return circleLines;
      }
    }
  }

  // Fallback for arbitrary shapes with arcs: convert arcs to chord lines within budget.
  const stepsPerArc = Math.max(
    1,
    Math.min(8, Math.floor(Math.max(1, maxVertices - lineCount) / arcCount)),
  );
  const out: SketchSegment2D[] = [];
  for (const seg of segments) {
    if (seg.type === "Line") {
      out.push(seg);
      continue;
    }
    const r = Math.hypot(seg.start.x - seg.center.x, seg.start.y - seg.center.y);
    const a0 = Math.atan2(seg.start.y - seg.center.y, seg.start.x - seg.center.x);
    const a1 = Math.atan2(seg.end.y - seg.center.y, seg.end.x - seg.center.x);
    let sweep = a1 - a0;
    if (seg.ccw && sweep < 0) sweep += 2 * Math.PI;
    if (!seg.ccw && sweep > 0) sweep -= 2 * Math.PI;
    let prev = seg.start;
    for (let k = 1; k <= stepsPerArc; k++) {
      const a = a0 + (sweep * k) / stepsPerArc;
      const next =
        k === stepsPerArc
          ? seg.end
          : { x: seg.center.x + r * Math.cos(a), y: seg.center.y + r * Math.sin(a) };
      out.push({ type: "Line", start: prev, end: next });
      prev = next;
    }
  }
  return out;
}

/**
 * Partition sketch `segments` into solid-profile segments (non-reference) and
 * external reference segments, chain the solid segments into a closed loop if
 * possible, and remap `constraints` so solid segments occupy `0 .. solidLen-1`
 * and reference segments occupy `solidLen .. solidLen+refLen-1`.
 */
export function partitionSketchSegmentsAndRemap(
  segments: readonly SketchSegment2D[],
  referenceSegmentIndices: readonly number[],
  constraints: readonly SketchConstraint[],
): {
  solidSegments: SketchSegment2D[];
  orderedSolidSegments: SketchSegment2D[];
  closed: boolean;
  maxGap: number;
  remappedConstraints: SketchConstraint[];
  keptRefOrder: number[];
} {
  const refSet = new Set(referenceSegmentIndices);
  const solidSegments: SketchSegment2D[] = [];
  const solidOrigIndices: number[] = [];
  const refOrigIndices: number[] = [];

  for (let i = 0; i < segments.length; i++) {
    if (refSet.has(i)) {
      refOrigIndices.push(i);
    } else {
      solidSegments.push(segments[i]!);
      solidOrigIndices.push(i);
    }
  }

  const chained = chainClosedProfileSegments(solidSegments);
  const orderedSolidSegments = chained.closed ? chained.segments : solidSegments;
  const solidLen = orderedSolidSegments.length;

  const fullMapping = new Map<number, ChainedSegmentMapping>();
  for (let sIdx = 0; sIdx < solidOrigIndices.length; sIdx++) {
    const origIdx = solidOrigIndices[sIdx]!;
    const mapped = chained.mapping?.get(sIdx);
    fullMapping.set(origIdx, mapped ?? { index: sIdx, reversed: false });
  }
  for (let rPos = 0; rPos < refOrigIndices.length; rPos++) {
    fullMapping.set(refOrigIndices[rPos]!, { index: solidLen + rPos, reversed: false });
  }

  const remappedConstraints = remapConstraintsForChainedSegments(constraints, fullMapping);
  return {
    solidSegments,
    orderedSolidSegments,
    closed: chained.closed,
    maxGap: chained.maxGap,
    remappedConstraints,
    keptRefOrder: refOrigIndices,
  };
}
