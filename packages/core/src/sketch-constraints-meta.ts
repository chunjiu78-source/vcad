import type { EntityRef, SketchConstraint, SketchSegment2D } from "@vcad/ir";
import type { ConstraintTool } from "./types.js";
import { resolveEntityRefPoint } from "./sketch-math.js";

export type ActiveConstraintTool = Exclude<ConstraintTool, "none">;
export type ConstraintCategory = "geometric" | "dimensional";

export interface ConstraintParamField {
  key: string;
  labelKey: string;
  unit: "mm" | "deg";
  min?: number;
}

export interface ConstraintToolSpec {
  tool: ActiveConstraintTool;
  category: ConstraintCategory;
  needPoints: number;
  needLines: number;
  needCircles: number;
  /** Tools that accept either 1 point (origin-relative) or 2 points (point-to-point delta). */
  allowTwoPoints?: boolean;
  paramFields: readonly ConstraintParamField[];
  labelKey: string;
  tipKey: string;
}

/**
 * Single source of truth for all 24 2D sketch constraints — ordering matches
 * the kernel's `Constraint` enum (16 geometric + 8 dimensional).
 */
export const CONSTRAINT_SPECS: Record<ActiveConstraintTool, ConstraintToolSpec> = {
  // ── 16 Geometric constraints ───────────────────────────────────────────
  coincident: {
    tool: "coincident",
    category: "geometric",
    needPoints: 2,
    needLines: 0,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.coincident",
    tipKey: "toolbar.tip.coincident",
  },
  pointOnLine: {
    tool: "pointOnLine",
    category: "geometric",
    needPoints: 1,
    needLines: 1,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.point_on_line",
    tipKey: "toolbar.tip.point_on_line",
  },
  parallel: {
    tool: "parallel",
    category: "geometric",
    needPoints: 0,
    needLines: 2,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.para",
    tipKey: "toolbar.tip.para",
  },
  perpendicular: {
    tool: "perpendicular",
    category: "geometric",
    needPoints: 0,
    needLines: 2,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.perp",
    tipKey: "toolbar.tip.perp",
  },
  horizontal: {
    tool: "horizontal",
    category: "geometric",
    needPoints: 0,
    needLines: 1,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.horiz",
    tipKey: "toolbar.tip.horiz",
  },
  vertical: {
    tool: "vertical",
    category: "geometric",
    needPoints: 0,
    needLines: 1,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.vert",
    tipKey: "toolbar.tip.vert",
  },
  tangent: {
    tool: "tangent",
    category: "geometric",
    needPoints: 0,
    needLines: 1,
    needCircles: 1,
    paramFields: [],
    labelKey: "toolbar.tool.tangent",
    tipKey: "toolbar.tip.tangent",
  },
  equal: {
    tool: "equal",
    category: "geometric",
    needPoints: 0,
    needLines: 2,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.equal",
    tipKey: "toolbar.tip.equal",
  },
  equalRadius: {
    tool: "equalRadius",
    category: "geometric",
    needPoints: 0,
    needLines: 0,
    needCircles: 2,
    paramFields: [],
    labelKey: "toolbar.tool.equal_radius",
    tipKey: "toolbar.tip.equal_radius",
  },
  concentric: {
    tool: "concentric",
    category: "geometric",
    needPoints: 0,
    needLines: 0,
    needCircles: 2,
    paramFields: [],
    labelKey: "toolbar.tool.concentric",
    tipKey: "toolbar.tip.concentric",
  },
  fixed: {
    tool: "fixed",
    category: "geometric",
    needPoints: 1,
    needLines: 0,
    needCircles: 0,
    paramFields: [
      { key: "x", labelKey: "sketch.param.x", unit: "mm" },
      { key: "y", labelKey: "sketch.param.y", unit: "mm" },
    ],
    labelKey: "toolbar.tool.fixed",
    tipKey: "toolbar.tip.fixed",
  },
  offsetCoincident: {
    tool: "offsetCoincident",
    category: "geometric",
    needPoints: 2,
    needLines: 0,
    needCircles: 0,
    paramFields: [
      { key: "dx", labelKey: "sketch.param.dx", unit: "mm" },
      { key: "dy", labelKey: "sketch.param.dy", unit: "mm" },
    ],
    labelKey: "toolbar.tool.offset_coincident",
    tipKey: "toolbar.tip.offset_coincident",
  },
  pointOnCircle: {
    tool: "pointOnCircle",
    category: "geometric",
    needPoints: 1,
    needLines: 0,
    needCircles: 1,
    paramFields: [],
    labelKey: "toolbar.tool.point_on_circle",
    tipKey: "toolbar.tip.point_on_circle",
  },
  lineThroughCenter: {
    tool: "lineThroughCenter",
    category: "geometric",
    needPoints: 0,
    needLines: 1,
    needCircles: 1,
    paramFields: [],
    labelKey: "toolbar.tool.line_through_center",
    tipKey: "toolbar.tip.line_through_center",
  },
  midpoint: {
    tool: "midpoint",
    category: "geometric",
    needPoints: 1,
    needLines: 1,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.midpoint",
    tipKey: "toolbar.tip.midpoint",
  },
  symmetric: {
    tool: "symmetric",
    category: "geometric",
    needPoints: 2,
    needLines: 1,
    needCircles: 0,
    paramFields: [],
    labelKey: "toolbar.tool.symmetric",
    tipKey: "toolbar.tip.symmetric",
  },

  // ── 8 Dimensional constraints ──────────────────────────────────────────
  distance: {
    tool: "distance",
    category: "dimensional",
    needPoints: 2,
    needLines: 0,
    needCircles: 0,
    paramFields: [{ key: "distance", labelKey: "sketch.param.distance", unit: "mm", min: 0.01 }],
    labelKey: "toolbar.tool.distance",
    tipKey: "toolbar.tip.distance",
  },
  pointLineDistance: {
    tool: "pointLineDistance",
    category: "dimensional",
    needPoints: 1,
    needLines: 1,
    needCircles: 0,
    paramFields: [{ key: "distance", labelKey: "sketch.param.distance", unit: "mm", min: 0 }],
    labelKey: "toolbar.tool.point_line_distance",
    tipKey: "toolbar.tip.point_line_distance",
  },
  lineLineDistance: {
    tool: "lineLineDistance",
    category: "dimensional",
    needPoints: 0,
    needLines: 2,
    needCircles: 0,
    paramFields: [{ key: "distance", labelKey: "sketch.param.distance", unit: "mm", min: 0 }],
    labelKey: "toolbar.tool.line_line_distance",
    tipKey: "toolbar.tip.line_line_distance",
  },
  angle: {
    tool: "angle",
    category: "dimensional",
    needPoints: 0,
    needLines: 2,
    needCircles: 0,
    paramFields: [{ key: "angleDeg", labelKey: "sketch.param.angle_deg", unit: "deg" }],
    labelKey: "toolbar.tool.angle",
    tipKey: "toolbar.tip.angle",
  },
  radius: {
    tool: "radius",
    category: "dimensional",
    needPoints: 0,
    needLines: 0,
    needCircles: 1,
    paramFields: [{ key: "radius", labelKey: "sketch.param.radius", unit: "mm", min: 0.05 }],
    labelKey: "toolbar.tool.radius",
    tipKey: "toolbar.tip.radius",
  },
  length: {
    tool: "length",
    category: "dimensional",
    needPoints: 0,
    needLines: 1,
    needCircles: 0,
    paramFields: [{ key: "length", labelKey: "sketch.param.length", unit: "mm", min: 0.05 }],
    labelKey: "toolbar.tool.length",
    tipKey: "toolbar.tip.length",
  },
  horizontalDistance: {
    tool: "horizontalDistance",
    category: "dimensional",
    needPoints: 1,
    needLines: 0,
    needCircles: 0,
    allowTwoPoints: true,
    paramFields: [{ key: "x", labelKey: "sketch.param.x", unit: "mm" }],
    labelKey: "toolbar.tool.horiz_distance",
    tipKey: "toolbar.tip.horiz_distance",
  },
  verticalDistance: {
    tool: "verticalDistance",
    category: "dimensional",
    needPoints: 1,
    needLines: 0,
    needCircles: 0,
    allowTwoPoints: true,
    paramFields: [{ key: "y", labelKey: "sketch.param.y", unit: "mm" }],
    labelKey: "toolbar.tool.vert_distance",
    tipKey: "toolbar.tip.vert_distance",
  },
  diameter: {
    tool: "diameter",
    category: "dimensional",
    needPoints: 0,
    needLines: 0,
    needCircles: 1,
    paramFields: [{ key: "diameter", labelKey: "sketch.param.diameter", unit: "mm", min: 0.1 }],
    labelKey: "toolbar.tool.diameter",
    tipKey: "toolbar.tip.diameter",
  },
};

export const ALL_CONSTRAINT_TOOLS: readonly ActiveConstraintTool[] = Object.keys(
  CONSTRAINT_SPECS,
) as ActiveConstraintTool[];

export function splitSelectedSegmentsByKind(
  segments: readonly SketchSegment2D[],
  selectedSegments: readonly number[],
): { lines: number[]; circles: number[] } {
  const lines: number[] = [];
  const circles: number[] = [];
  for (const idx of selectedSegments) {
    const seg = segments[idx];
    if (!seg) continue;
    if (seg.type === "Line") lines.push(idx);
    else circles.push(idx);
  }
  return { lines, circles };
}

export function isConstraintSelectionReady(
  tool: ActiveConstraintTool,
  segments: readonly SketchSegment2D[],
  selectedPoints: readonly EntityRef[],
  selectedSegments: readonly number[],
): boolean {
  const spec = CONSTRAINT_SPECS[tool];
  const { lines, circles } = splitSelectedSegmentsByKind(segments, selectedSegments);
  const pointsOk = spec.allowTwoPoints
    ? selectedPoints.length === 1 || selectedPoints.length === 2
    : selectedPoints.length === spec.needPoints;
  return pointsOk && lines.length === spec.needLines && circles.length === spec.needCircles;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Measure current geometric values from the selected entities to pre-fill
 * dimensional/coordinate constraint inputs cleanly.
 */
export function computeDefaultConstraintParams(
  tool: ActiveConstraintTool,
  segments: readonly SketchSegment2D[],
  selectedPoints: readonly EntityRef[],
  selectedSegments: readonly number[],
): Record<string, number> {
  const { lines, circles } = splitSelectedSegmentsByKind(segments, selectedSegments);
  const pA = selectedPoints[0] ? resolveEntityRefPoint(segments, selectedPoints[0]) : null;
  const pB = selectedPoints[1] ? resolveEntityRefPoint(segments, selectedPoints[1]) : null;
  const lineA = lines[0] !== undefined ? segments[lines[0]] : undefined;
  const lineB = lines[1] !== undefined ? segments[lines[1]] : undefined;
  const arcA = circles[0] !== undefined ? segments[circles[0]] : undefined;

  switch (tool) {
    case "length": {
      if (lineA?.type === "Line") {
        return { length: round2(Math.hypot(lineA.end.x - lineA.start.x, lineA.end.y - lineA.start.y)) || 10 };
      }
      return { length: 10 };
    }
    case "distance": {
      if (pA && pB) {
        return { distance: round2(Math.hypot(pB.x - pA.x, pB.y - pA.y)) || 10 };
      }
      return { distance: 10 };
    }
    case "pointLineDistance": {
      if (pA && lineA?.type === "Line") {
        const dx = lineA.end.x - lineA.start.x;
        const dy = lineA.end.y - lineA.start.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const d = Math.abs((pA.x - lineA.start.x) * -dy + (pA.y - lineA.start.y) * dx) / len;
          return { distance: round2(d) };
        }
      }
      return { distance: 10 };
    }
    case "lineLineDistance": {
      if (lineA?.type === "Line" && lineB?.type === "Line") {
        const dx = lineA.end.x - lineA.start.x;
        const dy = lineA.end.y - lineA.start.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const mx = 0.5 * (lineB.start.x + lineB.end.x);
          const my = 0.5 * (lineB.start.y + lineB.end.y);
          const d = Math.abs((mx - lineA.start.x) * -dy + (my - lineA.start.y) * dx) / len;
          return { distance: round2(d) };
        }
      }
      return { distance: 10 };
    }
    case "angle": {
      if (lineA?.type === "Line" && lineB?.type === "Line") {
        const a1 = Math.atan2(lineA.end.y - lineA.start.y, lineA.end.x - lineA.start.x);
        const a2 = Math.atan2(lineB.end.y - lineB.start.y, lineB.end.x - lineB.start.x);
        let deg = ((a2 - a1) * 180) / Math.PI;
        while (deg <= -180) deg += 360;
        while (deg > 180) deg -= 360;
        return { angleDeg: round2(deg) };
      }
      return { angleDeg: 90 };
    }
    case "radius": {
      if (arcA?.type === "Arc") {
        const r = Math.hypot(arcA.start.x - arcA.center.x, arcA.start.y - arcA.center.y);
        return { radius: round2(r) || 5 };
      }
      return { radius: 5 };
    }
    case "diameter": {
      if (arcA?.type === "Arc") {
        const r = Math.hypot(arcA.start.x - arcA.center.x, arcA.start.y - arcA.center.y);
        return { diameter: round2(2 * r) || 10 };
      }
      return { diameter: 10 };
    }
    case "fixed": {
      return pA ? { x: round2(pA.x), y: round2(pA.y) } : { x: 0, y: 0 };
    }
    case "offsetCoincident": {
      return pA && pB
        ? { dx: round2(pB.x - pA.x), dy: round2(pB.y - pA.y) }
        : { dx: 0, dy: 0 };
    }
    case "horizontalDistance": {
      if (pA && pB) return { x: round2(Math.abs(pB.x - pA.x)) };
      return pA ? { x: round2(pA.x) } : { x: 0 };
    }
    case "verticalDistance": {
      if (pA && pB) return { y: round2(Math.abs(pB.y - pA.y)) };
      return pA ? { y: round2(pA.y) } : { y: 0 };
    }
    default:
      return {};
  }
}

const CONSTRAINT_TYPE_TO_TOOL: Record<SketchConstraint["type"], ActiveConstraintTool> = {
  Coincident: "coincident",
  PointOnLine: "pointOnLine",
  Parallel: "parallel",
  Perpendicular: "perpendicular",
  Horizontal: "horizontal",
  Vertical: "vertical",
  Tangent: "tangent",
  EqualLength: "equal",
  EqualRadius: "equalRadius",
  Concentric: "concentric",
  Fixed: "fixed",
  OffsetCoincident: "offsetCoincident",
  PointOnCircle: "pointOnCircle",
  LineThroughCenter: "lineThroughCenter",
  Midpoint: "midpoint",
  Symmetric: "symmetric",
  Distance: "distance",
  PointLineDistance: "pointLineDistance",
  LineLineDistance: "lineLineDistance",
  Angle: "angle",
  Radius: "radius",
  Length: "length",
  HorizontalDistance: "horizontalDistance",
  VerticalDistance: "verticalDistance",
  Diameter: "diameter",
};

/** Return the i18n label key for any persisted/session `SketchConstraint`. */
export function getConstraintLabelKey(c: SketchConstraint): string {
  return CONSTRAINT_SPECS[CONSTRAINT_TYPE_TO_TOOL[c.type]].labelKey;
}

/** Return editable numeric parameter fields for an existing `SketchConstraint`. */
export function getConstraintParamFields(
  c: SketchConstraint,
): readonly ConstraintParamField[] {
  return CONSTRAINT_SPECS[CONSTRAINT_TYPE_TO_TOOL[c.type]].paramFields;
}

/** Extract current numeric parameter values from a `SketchConstraint`. */
export function getConstraintParamValues(
  c: SketchConstraint,
): Record<string, number> {
  switch (c.type) {
    case "Distance":
    case "PointLineDistance":
    case "LineLineDistance":
      return { distance: c.distance };
    case "Length":
      return { length: c.length };
    case "Angle":
      return { angleDeg: c.angleDeg };
    case "Radius":
      return { radius: c.radius };
    case "Diameter":
      return { diameter: c.diameter };
    case "HorizontalDistance":
      return { x: c.x };
    case "VerticalDistance":
      return { y: c.y };
    case "Fixed":
      return { x: c.x, y: c.y };
    case "OffsetCoincident":
      return { dx: c.dx, dy: c.dy };
    default:
      return {};
  }
}

/** Return an updated `SketchConstraint` with patched numeric parameter values. */
export function withUpdatedConstraintParams(
  c: SketchConstraint,
  values: Record<string, number>,
): SketchConstraint {
  switch (c.type) {
    case "Distance":
    case "PointLineDistance":
    case "LineLineDistance":
      return { ...c, distance: values.distance ?? c.distance };
    case "Length":
      return { ...c, length: values.length ?? c.length };
    case "Angle":
      return { ...c, angleDeg: values.angleDeg ?? c.angleDeg };
    case "Radius":
      return { ...c, radius: values.radius ?? c.radius };
    case "Diameter":
      return { ...c, diameter: values.diameter ?? c.diameter };
    case "HorizontalDistance":
      return { ...c, x: values.x ?? c.x };
    case "VerticalDistance":
      return { ...c, y: values.y ?? c.y };
    case "Fixed":
      return { ...c, x: values.x ?? c.x, y: values.y ?? c.y };
    case "OffsetCoincident":
      return { ...c, dx: values.dx ?? c.dx, dy: values.dy ?? c.dy };
    default:
      return c;
  }
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/**
 * Recompute dimensional constraint values from updated `segments` (e.g., after
 * direct push/pull of an extruded solid's side face), returning both the
 * reconciled constraint list and the indices that changed.
 */
export function reconcileConstraintsWithDiff(
  segments: readonly SketchSegment2D[],
  constraints: readonly SketchConstraint[],
): { constraints: SketchConstraint[]; changedIndices: number[] } {
  const changedIndices: number[] = [];
  const out = constraints.map((c, idx) => {
    let patch: Record<string, number> | null = null;
    switch (c.type) {
      case "Length": {
        const seg = segments[c.line];
        if (seg) {
          const val = round4(Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y));
          if (Math.abs(val - c.length) > 1e-4) patch = { length: val };
        }
        break;
      }
      case "Distance": {
        const a = resolveEntityRefPoint(segments, c.pointA);
        const b = resolveEntityRefPoint(segments, c.pointB);
        if (a && b) {
          const val = round4(Math.hypot(b.x - a.x, b.y - a.y));
          if (Math.abs(val - c.distance) > 1e-4) patch = { distance: val };
        }
        break;
      }
      case "PointLineDistance": {
        const p = resolveEntityRefPoint(segments, c.point);
        const l = segments[c.line];
        if (p && l) {
          const dx = l.end.x - l.start.x;
          const dy = l.end.y - l.start.y;
          const len = Math.hypot(dx, dy);
          if (len > 1e-9) {
            const val = round4(Math.abs((p.x - l.start.x) * -dy + (p.y - l.start.y) * dx) / len);
            if (Math.abs(val - c.distance) > 1e-4) patch = { distance: val };
          }
        }
        break;
      }
      case "LineLineDistance": {
        const lA = segments[c.lineA];
        const lB = segments[c.lineB];
        if (lA && lB) {
          const dx = lA.end.x - lA.start.x;
          const dy = lA.end.y - lA.start.y;
          const len = Math.hypot(dx, dy);
          if (len > 1e-9) {
            const mx = 0.5 * (lB.start.x + lB.end.x);
            const my = 0.5 * (lB.start.y + lB.end.y);
            const val = round4(Math.abs((mx - lA.start.x) * -dy + (my - lA.start.y) * dx) / len);
            if (Math.abs(val - c.distance) > 1e-4) patch = { distance: val };
          }
        }
        break;
      }
      case "HorizontalDistance": {
        const pA = resolveEntityRefPoint(segments, c.point);
        if (pA) {
          const pB = c.pointB ? resolveEntityRefPoint(segments, c.pointB) : null;
          const val = round4(pB ? Math.abs(pB.x - pA.x) : pA.x);
          if (Math.abs(val - c.x) > 1e-4) patch = { x: val };
        }
        break;
      }
      case "VerticalDistance": {
        const pA = resolveEntityRefPoint(segments, c.point);
        if (pA) {
          const pB = c.pointB ? resolveEntityRefPoint(segments, c.pointB) : null;
          const val = round4(pB ? Math.abs(pB.y - pA.y) : pA.y);
          if (Math.abs(val - c.y) > 1e-4) patch = { y: val };
        }
        break;
      }
      case "Radius": {
        const arc = segments[c.circle];
        if (arc?.type === "Arc") {
          const val = round4(Math.hypot(arc.start.x - arc.center.x, arc.start.y - arc.center.y));
          if (Math.abs(val - c.radius) > 1e-4) patch = { radius: val };
        }
        break;
      }
      case "Diameter": {
        const arc = segments[c.circle];
        if (arc?.type === "Arc") {
          const val = round4(2 * Math.hypot(arc.start.x - arc.center.x, arc.start.y - arc.center.y));
          if (Math.abs(val - c.diameter) > 1e-4) patch = { diameter: val };
        }
        break;
      }
      case "Angle": {
        const lA = segments[c.lineA];
        const lB = segments[c.lineB];
        if (lA && lB) {
          const a1 = Math.atan2(lA.end.y - lA.start.y, lA.end.x - lA.start.x);
          const a2 = Math.atan2(lB.end.y - lB.start.y, lB.end.x - lB.start.x);
          let deg = ((a2 - a1) * 180) / Math.PI;
          while (deg <= -180) deg += 360;
          while (deg > 180) deg -= 360;
          const val = round4(deg);
          if (Math.abs(val - c.angleDeg) > 1e-4) patch = { angleDeg: val };
        }
        break;
      }
      case "Fixed": {
        const p = resolveEntityRefPoint(segments, c.point);
        if (p) {
          const nx = round4(p.x);
          const ny = round4(p.y);
          if (Math.abs(nx - c.x) > 1e-4 || Math.abs(ny - c.y) > 1e-4) {
            patch = { x: nx, y: ny };
          }
        }
        break;
      }
      case "OffsetCoincident": {
        const a = resolveEntityRefPoint(segments, c.pointA);
        const b = resolveEntityRefPoint(segments, c.pointB);
        if (a && b) {
          const dx = round4(b.x - a.x);
          const dy = round4(b.y - a.y);
          if (Math.abs(dx - c.dx) > 1e-4 || Math.abs(dy - c.dy) > 1e-4) {
            patch = { dx, dy };
          }
        }
        break;
      }
    }
    if (patch) {
      changedIndices.push(idx);
      return withUpdatedConstraintParams(c, patch);
    }
    return c;
  });

  return { constraints: out, changedIndices };
}

/** Convenience wrapper returning only the reconciled constraints. */
export function reconcileConstraintsWithSegments(
  segments: readonly SketchSegment2D[],
  constraints: readonly SketchConstraint[],
): SketchConstraint[] {
  return reconcileConstraintsWithDiff(segments, constraints).constraints;
}
