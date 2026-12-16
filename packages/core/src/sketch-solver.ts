import type { EntityRef, SketchConstraint, SketchSegment2D, Vec2 } from "@vcad/ir";

const WASM_SUPPORTED_TYPES = new Set<SketchConstraint["type"]>([
  "Coincident",
  "Horizontal",
  "Vertical",
  "Parallel",
  "Perpendicular",
  "Fixed",
  "Distance",
  "Length",
  "EqualLength",
  "Radius",
  "Angle",
]);

/** Whether a constraint can be serialized directly to the WASM `WireConstraint` enum. */
export function isWasmSupportedConstraint(c: SketchConstraint): boolean {
  if (c.type === "HorizontalDistance" || c.type === "VerticalDistance") {
    return false;
  }
  return WASM_SUPPORTED_TYPES.has(c.type);
}

interface CircleGroup {
  arcIndices: number[];
  cxIdx: number;
  cyIdx: number;
  rIdx: number;
  arcAngles: Map<number, { aStart: number; aEnd: number }>;
}

type SegmentBinding =
  | { kind: "line"; sx: number; sy: number; ex: number; ey: number }
  | { kind: "pinnedLine"; start: Vec2; end: Vec2 }
  | { kind: "arc"; sx: number; sy: number; ex: number; ey: number; cx: number; cy: number }
  | { kind: "circleArc"; group: CircleGroup; arcIdx: number };

function pointsClose(a: Vec2, b: Vec2, tol = 1e-3): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tol;
}

/**
 * Group multi-arc closed circles (e.g., created by `buildCircle`) into shared
 * `(cx, cy, r)` parameters so radius/diameter/concentric/tangent edits keep
 * every arc segment circular without tearing.
 */
function detectCircleGroups(segments: readonly SketchSegment2D[]): {
  groups: CircleGroup[];
  arcToGroup: Map<number, CircleGroup>;
} {
  const arcIndices: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (segments[i]?.type === "Arc") arcIndices.push(i);
  }

  const visited = new Set<number>();
  const groups: CircleGroup[] = [];
  const arcToGroup = new Map<number, CircleGroup>();

  for (const startIdx of arcIndices) {
    if (visited.has(startIdx)) continue;
    const seed = segments[startIdx]!;
    if (seed.type !== "Arc") continue;
    const seedR = Math.hypot(seed.start.x - seed.center.x, seed.start.y - seed.center.y);
    if (seedR < 1e-8) continue;

    // Collect connected arcs sharing the same center and radius.
    const comp: number[] = [startIdx];
    visited.add(startIdx);
    const queue = [startIdx];
    while (queue.length > 0) {
      const currIdx = queue.shift()!;
      const curr = segments[currIdx]!;
      if (curr.type !== "Arc") continue;
      for (const candIdx of arcIndices) {
        if (visited.has(candIdx)) continue;
        const cand = segments[candIdx]!;
        if (cand.type !== "Arc") continue;
        const candR = Math.hypot(cand.start.x - cand.center.x, cand.start.y - cand.center.y);
        if (!pointsClose(cand.center, seed.center, 1e-3)) continue;
        if (Math.abs(candR - seedR) > 1e-3) continue;
        if (
          pointsClose(curr.start, cand.start, 1e-3) ||
          pointsClose(curr.start, cand.end, 1e-3) ||
          pointsClose(curr.end, cand.start, 1e-3) ||
          pointsClose(curr.end, cand.end, 1e-3)
        ) {
          visited.add(candIdx);
          comp.push(candIdx);
          queue.push(candIdx);
        }
      }
    }

    // Check if the component forms a closed ring of >= 3 arcs.
    if (comp.length >= 3) {
      const first = segments[comp[0]!]!;
      const last = segments[comp[comp.length - 1]!]!;
      const hasLoop =
        comp.every((idx) => {
          const a = segments[idx]!;
          return comp.some(
            (otherIdx) =>
              otherIdx !== idx &&
              (pointsClose(a.end, segments[otherIdx]!.start, 1e-3) ||
                pointsClose(a.end, segments[otherIdx]!.end, 1e-3)),
          );
        }) && (first !== last);

      if (hasLoop) {
        const arcAngles = new Map<number, { aStart: number; aEnd: number }>();
        for (const idx of comp) {
          const seg = segments[idx]!;
          if (seg.type === "Arc") {
            arcAngles.set(idx, {
              aStart: Math.atan2(seg.start.y - seed.center.y, seg.start.x - seed.center.x),
              aEnd: Math.atan2(seg.end.y - seed.center.y, seg.end.x - seed.center.x),
            });
          }
        }
        const group: CircleGroup = {
          arcIndices: comp,
          cxIdx: -1,
          cyIdx: -1,
          rIdx: -1,
          arcAngles,
        };
        groups.push(group);
        for (const idx of comp) {
          arcToGroup.set(idx, group);
        }
      }
    }
  }

  return { groups, arcToGroup };
}

function readPointFromParams(
  bindings: readonly SegmentBinding[],
  params: Float64Array,
  ref: EntityRef,
): Vec2 | null {
  const b = bindings[ref.index];
  if (!b) return null;
  if (b.kind === "pinnedLine") {
    if (ref.type === "LineEnd" || ref.type === "ArcEnd") {
      return b.end;
    }
    return b.start;
  }
  if (b.kind === "line") {
    if (ref.type === "LineEnd" || ref.type === "ArcEnd") {
      return { x: params[b.ex]!, y: params[b.ey]! };
    }
    return { x: params[b.sx]!, y: params[b.sy]! };
  }
  if (b.kind === "arc") {
    if (ref.type === "Center") return { x: params[b.cx]!, y: params[b.cy]! };
    if (ref.type === "ArcEnd" || ref.type === "LineEnd") {
      return { x: params[b.ex]!, y: params[b.ey]! };
    }
    return { x: params[b.sx]!, y: params[b.sy]! };
  }
  const cx = params[b.group.cxIdx]!;
  const cy = params[b.group.cyIdx]!;
  const r = Math.max(1e-6, params[b.group.rIdx]!);
  if (ref.type === "Center") return { x: cx, y: cy };
  const ang = b.group.arcAngles.get(b.arcIdx)!;
  const theta = ref.type === "ArcEnd" || ref.type === "LineEnd" ? ang.aEnd : ang.aStart;
  return { x: cx + r * Math.cos(theta), y: cy + r * Math.sin(theta) };
}

function readLineEndpoints(
  bindings: readonly SegmentBinding[],
  params: Float64Array,
  idx: number,
): { a: Vec2; b: Vec2 } | null {
  const binding = bindings[idx];
  if (!binding) return null;
  if (binding.kind === "pinnedLine") {
    return { a: binding.start, b: binding.end };
  }
  if (binding.kind !== "line") return null;
  return {
    a: { x: params[binding.sx]!, y: params[binding.sy]! },
    b: { x: params[binding.ex]!, y: params[binding.ey]! },
  };
}

function readCircleInfo(
  bindings: readonly SegmentBinding[],
  params: Float64Array,
  idx: number,
): { center: Vec2; radius: number } | null {
  const b = bindings[idx];
  if (!b || b.kind === "line" || b.kind === "pinnedLine") return null;
  if (b.kind === "circleArc") {
    return {
      center: { x: params[b.group.cxIdx]!, y: params[b.group.cyIdx]! },
      radius: Math.abs(params[b.group.rIdx]!),
    };
  }
  const cx = params[b.cx]!;
  const cy = params[b.cy]!;
  const sx = params[b.sx]!;
  const sy = params[b.sy]!;
  return { center: { x: cx, y: cy }, radius: Math.hypot(sx - cx, sy - cy) };
}

function evaluateResiduals(
  constraints: readonly SketchConstraint[],
  bindings: readonly SegmentBinding[],
  params: Float64Array,
): number[] {
  const res: number[] = [];

  // Keep standalone single arcs circular: |start - center| == |end - center|
  for (const b of bindings) {
    if (b.kind === "arc") {
      const r1 = Math.hypot(params[b.sx]! - params[b.cx]!, params[b.sy]! - params[b.cy]!);
      const r2 = Math.hypot(params[b.ex]! - params[b.cx]!, params[b.ey]! - params[b.cy]!);
      res.push(r1 - r2);
    }
  }

  for (const c of constraints) {
    switch (c.type) {
      case "Coincident": {
        const pa = readPointFromParams(bindings, params, c.pointA);
        const pb = readPointFromParams(bindings, params, c.pointB);
        if (pa && pb) {
          res.push(pa.x - pb.x, pa.y - pb.y);
        }
        break;
      }
      case "OffsetCoincident": {
        const pa = readPointFromParams(bindings, params, c.pointA);
        const pb = readPointFromParams(bindings, params, c.pointB);
        if (pa && pb) {
          res.push(pb.x - pa.x - c.dx, pb.y - pa.y - c.dy);
        }
        break;
      }
      case "PointOnLine": {
        const p = readPointFromParams(bindings, params, c.point);
        const l = readLineEndpoints(bindings, params, c.line);
        if (p && l) {
          const dx = l.b.x - l.a.x;
          const dy = l.b.y - l.a.y;
          const len = Math.max(Math.hypot(dx, dy), 1e-9);
          res.push(((p.x - l.a.x) * -dy + (p.y - l.a.y) * dx) / len);
        }
        break;
      }
      case "Horizontal": {
        const l = readLineEndpoints(bindings, params, c.line);
        if (l) res.push(l.b.y - l.a.y);
        break;
      }
      case "Vertical": {
        const l = readLineEndpoints(bindings, params, c.line);
        if (l) res.push(l.b.x - l.a.x);
        break;
      }
      case "Parallel": {
        const lA = readLineEndpoints(bindings, params, c.lineA);
        const lB = readLineEndpoints(bindings, params, c.lineB);
        if (lA && lB) {
          const dax = lA.b.x - lA.a.x;
          const day = lA.b.y - lA.a.y;
          const dbx = lB.b.x - lB.a.x;
          const dby = lB.b.y - lB.a.y;
          const scale = Math.max(Math.hypot(dax, day), 1e-6);
          const denom = Math.max(Math.hypot(dax, day) * Math.hypot(dbx, dby), 1e-9);
          res.push(((dax * dby - day * dbx) / denom) * scale);
        }
        break;
      }
      case "Perpendicular": {
        const lA = readLineEndpoints(bindings, params, c.lineA);
        const lB = readLineEndpoints(bindings, params, c.lineB);
        if (lA && lB) {
          const dax = lA.b.x - lA.a.x;
          const day = lA.b.y - lA.a.y;
          const dbx = lB.b.x - lB.a.x;
          const dby = lB.b.y - lB.a.y;
          const scale = Math.max(Math.hypot(dax, day), 1e-6);
          const denom = Math.max(Math.hypot(dax, day) * Math.hypot(dbx, dby), 1e-9);
          res.push(((dax * dbx + day * dby) / denom) * scale);
        }
        break;
      }
      case "Tangent": {
        const l = readLineEndpoints(bindings, params, c.line);
        const circ = readCircleInfo(bindings, params, c.curve);
        if (l && circ) {
          const dx = l.b.x - l.a.x;
          const dy = l.b.y - l.a.y;
          const len = Math.max(Math.hypot(dx, dy), 1e-9);
          const dist = Math.abs((circ.center.x - l.a.x) * -dy + (circ.center.y - l.a.y) * dx) / len;
          res.push(dist - circ.radius);
        }
        break;
      }
      case "EqualLength": {
        const lA = readLineEndpoints(bindings, params, c.lineA);
        const lB = readLineEndpoints(bindings, params, c.lineB);
        if (lA && lB) {
          res.push(
            Math.hypot(lA.b.x - lA.a.x, lA.b.y - lA.a.y) -
              Math.hypot(lB.b.x - lB.a.x, lB.b.y - lB.a.y),
          );
        }
        break;
      }
      case "EqualRadius": {
        const cA = readCircleInfo(bindings, params, c.circleA);
        const cB = readCircleInfo(bindings, params, c.circleB);
        if (cA && cB) res.push(cA.radius - cB.radius);
        break;
      }
      case "Concentric": {
        const cA = readCircleInfo(bindings, params, c.circleA);
        const cB = readCircleInfo(bindings, params, c.circleB);
        if (cA && cB) {
          res.push(cA.center.x - cB.center.x, cA.center.y - cB.center.y);
        }
        break;
      }
      case "Fixed": {
        const p = readPointFromParams(bindings, params, c.point);
        if (p) res.push(p.x - c.x, p.y - c.y);
        break;
      }
      case "PointOnCircle": {
        const p = readPointFromParams(bindings, params, c.point);
        const circ = readCircleInfo(bindings, params, c.circle);
        if (p && circ) {
          res.push(Math.hypot(p.x - circ.center.x, p.y - circ.center.y) - circ.radius);
        }
        break;
      }
      case "LineThroughCenter": {
        const l = readLineEndpoints(bindings, params, c.line);
        const circ = readCircleInfo(bindings, params, c.circle);
        if (l && circ) {
          const dx = l.b.x - l.a.x;
          const dy = l.b.y - l.a.y;
          const len = Math.max(Math.hypot(dx, dy), 1e-9);
          res.push(((circ.center.x - l.a.x) * -dy + (circ.center.y - l.a.y) * dx) / len);
        }
        break;
      }
      case "Midpoint": {
        const p = readPointFromParams(bindings, params, c.point);
        const l = readLineEndpoints(bindings, params, c.line);
        if (p && l) {
          res.push(p.x - 0.5 * (l.a.x + l.b.x), p.y - 0.5 * (l.a.y + l.b.y));
        }
        break;
      }
      case "Symmetric": {
        const pa = readPointFromParams(bindings, params, c.pointA);
        const pb = readPointFromParams(bindings, params, c.pointB);
        const ax = readLineEndpoints(bindings, params, c.axis);
        if (pa && pb && ax) {
          const dx = ax.b.x - ax.a.x;
          const dy = ax.b.y - ax.a.y;
          const len = Math.max(Math.hypot(dx, dy), 1e-9);
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy;
          const ny = ux;
          const mx = 0.5 * (pa.x + pb.x);
          const my = 0.5 * (pa.y + pb.y);
          // Midpoint lies on axis AND (pb - pa) is perpendicular to axis
          res.push(
            (mx - ax.a.x) * nx + (my - ax.a.y) * ny,
            (pb.x - pa.x) * ux + (pb.y - pa.y) * uy,
          );
        }
        break;
      }
      case "Distance": {
        const pa = readPointFromParams(bindings, params, c.pointA);
        const pb = readPointFromParams(bindings, params, c.pointB);
        if (pa && pb) {
          res.push(Math.hypot(pb.x - pa.x, pb.y - pa.y) - c.distance);
        }
        break;
      }
      case "PointLineDistance": {
        const p = readPointFromParams(bindings, params, c.point);
        const l = readLineEndpoints(bindings, params, c.line);
        if (p && l) {
          const dx = l.b.x - l.a.x;
          const dy = l.b.y - l.a.y;
          const len = Math.max(Math.hypot(dx, dy), 1e-9);
          const dist = Math.abs((p.x - l.a.x) * -dy + (p.y - l.a.y) * dx) / len;
          res.push(dist - c.distance);
        }
        break;
      }
      case "LineLineDistance": {
        const lA = readLineEndpoints(bindings, params, c.lineA);
        const lB = readLineEndpoints(bindings, params, c.lineB);
        if (lA && lB) {
          const dax = lA.b.x - lA.a.x;
          const day = lA.b.y - lA.a.y;
          const dbx = lB.b.x - lB.a.x;
          const dby = lB.b.y - lB.a.y;
          const lenA = Math.max(Math.hypot(dax, day), 1e-9);
          const lenB = Math.max(Math.hypot(dbx, dby), 1e-9);
          const denom = Math.max(lenA * lenB, 1e-9);
          res.push(((dax * dby - day * dbx) / denom) * lenA);
          const mx = 0.5 * (lB.a.x + lB.b.x);
          const my = 0.5 * (lB.a.y + lB.b.y);
          const dist = Math.abs((mx - lA.a.x) * -day + (my - lA.a.y) * dax) / lenA;
          res.push(dist - c.distance);
        }
        break;
      }
      case "Angle": {
        const lA = readLineEndpoints(bindings, params, c.lineA);
        const lB = readLineEndpoints(bindings, params, c.lineB);
        if (lA && lB) {
          const a1 = Math.atan2(lA.b.y - lA.a.y, lA.b.x - lA.a.x);
          const a2 = Math.atan2(lB.b.y - lB.a.y, lB.b.x - lB.a.x);
          const target = (c.angleDeg * Math.PI) / 180;
          const diff = Math.atan2(Math.sin(a2 - a1 - target), Math.cos(a2 - a1 - target));
          res.push(diff * 10);
        }
        break;
      }
      case "Radius": {
        const circ = readCircleInfo(bindings, params, c.circle);
        if (circ) res.push(circ.radius - c.radius);
        break;
      }
      case "Length": {
        const l = readLineEndpoints(bindings, params, c.line);
        if (l) res.push(Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y) - c.length);
        break;
      }
      case "HorizontalDistance": {
        const pA = readPointFromParams(bindings, params, c.point);
        if (pA) {
          if (c.pointB) {
            const pB = readPointFromParams(bindings, params, c.pointB);
            if (pB) res.push(Math.abs(pB.x - pA.x) - c.x);
          } else {
            res.push(pA.x - c.x);
          }
        }
        break;
      }
      case "VerticalDistance": {
        const pA = readPointFromParams(bindings, params, c.point);
        if (pA) {
          if (c.pointB) {
            const pB = readPointFromParams(bindings, params, c.pointB);
            if (pB) res.push(Math.abs(pB.y - pA.y) - c.y);
          } else {
            res.push(pA.y - c.y);
          }
        }
        break;
      }
      case "Diameter": {
        const circ = readCircleInfo(bindings, params, c.circle);
        if (circ) res.push(2 * circ.radius - c.diameter);
        break;
      }
    }
  }

  return res;
}

/** Solve `A x = b` in place via Gaussian elimination with partial pivoting. */
function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = new Float64Array(A);
  const rhs = new Float64Array(b);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(M[col * n + col]!);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row * n + col]!);
      if (val > pivotVal) {
        pivotVal = val;
        pivotRow = row;
      }
    }
    if (pivotVal < 1e-14) return null;
    if (pivotRow !== col) {
      for (let k = col; k < n; k++) {
        const tmp = M[col * n + k]!;
        M[col * n + k] = M[pivotRow * n + k]!;
        M[pivotRow * n + k] = tmp;
      }
      const tmpB = rhs[col]!;
      rhs[col] = rhs[pivotRow]!;
      rhs[pivotRow] = tmpB;
    }

    const diag = M[col * n + col]!;
    for (let row = col + 1; row < n; row++) {
      const factor = M[row * n + col]! / diag;
      if (factor === 0) continue;
      for (let k = col; k < n; k++) {
        M[row * n + k] = M[row * n + k]! - factor * M[col * n + k]!;
      }
      rhs[row] = rhs[row]! - factor * rhs[col]!;
    }
  }

  const x = new Float64Array(n);
  for (let row = n - 1; row >= 0; row--) {
    let sum = rhs[row]!;
    for (let k = row + 1; k < n; k++) {
      sum -= M[row * n + k]! * x[k]!;
    }
    x[row] = sum / M[row * n + row]!;
  }
  return x;
}

export interface JsSolveResult {
  segments: SketchSegment2D[];
  converged: boolean;
  residualNorm: number;
}

/**
 * Pure TypeScript Levenberg-Marquardt solver supporting all 24 2D sketch
 * constraint kinds, circle group coupling, and implicit corner coincidences.
 */
export function solveSketchSegmentsJS(
  segments: readonly SketchSegment2D[],
  constraints: readonly SketchConstraint[],
  opts?: { pinnedSegmentIndices?: readonly number[] },
): JsSolveResult {
  if (segments.length === 0 || constraints.length === 0) {
    return {
      segments: segments.map((s) =>
        s.type === "Line"
          ? { type: "Line", start: { ...s.start }, end: { ...s.end } }
          : { type: "Arc", start: { ...s.start }, end: { ...s.end }, center: { ...s.center }, ccw: s.ccw },
      ),
      converged: true,
      residualNorm: 0,
    };
  }

  const pinnedSet = new Set(opts?.pinnedSegmentIndices ?? []);
  const { groups, arcToGroup } = detectCircleGroups(segments);
  const rawParams: number[] = [];
  const bindings: SegmentBinding[] = [];

  for (const g of groups) {
    if (g.arcIndices.some((idx) => pinnedSet.has(idx))) continue;
    const seed = segments[g.arcIndices[0]!]!;
    if (seed.type !== "Arc") continue;
    g.cxIdx = rawParams.length;
    rawParams.push(seed.center.x);
    g.cyIdx = rawParams.length;
    rawParams.push(seed.center.y);
    g.rIdx = rawParams.length;
    rawParams.push(Math.hypot(seed.start.x - seed.center.x, seed.start.y - seed.center.y));
  }

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (pinnedSet.has(i)) {
      bindings.push({
        kind: "pinnedLine",
        start: { ...seg.start },
        end: { ...seg.end },
      });
      continue;
    }
    if (seg.type === "Line") {
      const sx = rawParams.length;
      rawParams.push(seg.start.x, seg.start.y, seg.end.x, seg.end.y);
      bindings.push({ kind: "line", sx, sy: sx + 1, ex: sx + 2, ey: sx + 3 });
    } else {
      const group = arcToGroup.get(i);
      if (group) {
        bindings.push({ kind: "circleArc", group, arcIdx: i });
      } else {
        const sx = rawParams.length;
        rawParams.push(
          seg.start.x,
          seg.start.y,
          seg.end.x,
          seg.end.y,
          seg.center.x,
          seg.center.y,
        );
        bindings.push({
          kind: "arc",
          sx,
          sy: sx + 1,
          ex: sx + 2,
          ey: sx + 3,
          cx: sx + 4,
          cy: sx + 5,
        });
      }
    }
  }

  const n = rawParams.length;
  const params = Float64Array.from(rawParams);
  let r = evaluateResiduals(constraints, bindings, params);
  const m = r.length;
  if (m === 0 || n === 0) {
    return {
      segments: [...segments],
      converged: true,
      residualNorm: 0,
    };
  }

  const normSq = (vec: readonly number[]) => {
    let s = 0;
    for (let i = 0; i < vec.length; i++) s += vec[i]! * vec[i]!;
    return s;
  };

  let errSq = normSq(r);
  let lambda = 1e-3;
  const maxIter = 120;
  const J = new Float64Array(m * n);
  const A = new Float64Array(n * n);
  const gVec = new Float64Array(n);
  const trial = new Float64Array(n);

  for (let iter = 0; iter < maxIter; iter++) {
    if (Math.sqrt(errSq) < 1e-6) break;

    // Central finite-difference Jacobian
    for (let j = 0; j < n; j++) {
      const orig = params[j]!;
      const eps = 1e-6 * Math.max(1, Math.abs(orig));
      params[j] = orig + eps;
      const rPlus = evaluateResiduals(constraints, bindings, params);
      params[j] = orig - eps;
      const rMinus = evaluateResiduals(constraints, bindings, params);
      params[j] = orig;
      const inv2Eps = 0.5 / eps;
      for (let i = 0; i < m; i++) {
        J[i * n + j] = (rPlus[i]! - rMinus[i]!) * inv2Eps;
      }
    }

    // Build A = J^T J and g = -J^T r
    A.fill(0);
    gVec.fill(0);
    for (let i = 0; i < m; i++) {
      const ri = r[i]!;
      const rowOff = i * n;
      for (let j = 0; j < n; j++) {
        const Jij = J[rowOff + j]!;
        if (Jij === 0) continue;
        gVec[j] = gVec[j]! - Jij * ri;
        for (let k = j; k < n; k++) {
          A[j * n + k] = A[j * n + k]! + Jij * J[rowOff + k]!;
        }
      }
    }
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < j; k++) {
        A[j * n + k] = A[k * n + j]!;
      }
      // Keep positive definite on under-constrained systems (minimum-norm move)
      const diag = A[j * n + j]!;
      A[j * n + j] = diag + lambda * Math.max(diag, 1.0);
    }

    const delta = solveLinearSystem(A, gVec, n);
    if (!delta) {
      lambda *= 10;
      if (lambda > 1e12) break;
      continue;
    }

    let stepSq = 0;
    for (let j = 0; j < n; j++) {
      trial[j] = params[j]! + delta[j]!;
      stepSq += delta[j]! * delta[j]!;
    }

    const rTrial = evaluateResiduals(constraints, bindings, trial);
    const trialErrSq = normSq(rTrial);

    if (trialErrSq < errSq) {
      params.set(trial);
      r = rTrial;
      errSq = trialErrSq;
      lambda = Math.max(lambda * 0.3, 1e-12);
      if (Math.sqrt(stepSq) < 1e-8 && Math.sqrt(errSq) < 1e-4) break;
    } else {
      lambda *= 5;
      if (lambda > 1e12) break;
    }
  }

  const residualNorm = Math.sqrt(errSq);
  const converged = residualNorm < 1e-3;

  const out: SketchSegment2D[] = [];
  for (let i = 0; i < segments.length; i++) {
    const orig = segments[i]!;
    const b = bindings[i]!;
    if (b.kind === "line") {
      out.push({
        type: "Line",
        start: { x: params[b.sx]!, y: params[b.sy]! },
        end: { x: params[b.ex]!, y: params[b.ey]! },
      });
    } else if (b.kind === "arc" && orig.type === "Arc") {
      out.push({
        type: "Arc",
        start: { x: params[b.sx]!, y: params[b.sy]! },
        end: { x: params[b.ex]!, y: params[b.ey]! },
        center: { x: params[b.cx]!, y: params[b.cy]! },
        ccw: orig.ccw,
      });
    } else if (b.kind === "circleArc" && orig.type === "Arc") {
      const start = readPointFromParams(bindings, params, { type: "ArcStart", index: i })!;
      const end = readPointFromParams(bindings, params, { type: "ArcEnd", index: i })!;
      const center = readPointFromParams(bindings, params, { type: "Center", index: i })!;
      out.push({
        type: "Arc",
        start,
        end,
        center,
        ccw: orig.ccw,
      });
    } else {
      out.push(orig);
    }
  }

  return { segments: out, converged, residualNorm };
}
