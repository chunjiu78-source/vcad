/**
 * Translation from editor-session sketch constraints (`SketchConstraint`,
 * segment-index based) into persisted document-level `DesignConstraint`s
 * anchored at a sketch node — so constraints survive save/reload, re-solve
 * on parameter change, and certify as receipt claims instead of dying with
 * the editing session.
 */

import type {
  Anchor,
  DesignConstraint,
  EntityRef,
  NodeId,
  SketchConstraint,
  SketchSegment2D,
} from "@vcad/ir";

function pointAnchor(node: NodeId, ref: EntityRef): Anchor | null {
  const seg = ref.index;
  switch (ref.type) {
    case "LineStart":
    case "ArcStart":
    case "Point": // free points don't exist in the app's segment model
      return { kind: "sketchPoint", node: Number(node), segment: seg, point: "start" };
    case "LineEnd":
    case "ArcEnd":
      return { kind: "sketchPoint", node: Number(node), segment: seg, point: "end" };
    case "Center":
      return { kind: "sketchPoint", node: Number(node), segment: seg, point: "center" };
    default:
      return null;
  }
}

function segmentAnchor(node: NodeId, segment: number): Anchor {
  return { kind: "sketchSegment", node: Number(node), segment };
}

/**
 * Translate one session constraint. Returns null for kinds the document
 * model doesn't carry (currently Radius — circles are render-only arcs).
 */
export function sketchConstraintToDesign(
  node: NodeId,
  c: SketchConstraint,
): DesignConstraint["kind"] | null {
  switch (c.type) {
    case "Coincident": {
      const a = pointAnchor(node, c.pointA);
      const b = pointAnchor(node, c.pointB);
      return a && b ? { type: "coincident", a, b } : null;
    }
    case "Horizontal":
      return {
        type: "horizontal",
        a: segmentAnchor(node, c.line),
        b: segmentAnchor(node, c.line),
      };
    case "Vertical":
      return {
        type: "vertical",
        a: segmentAnchor(node, c.line),
        b: segmentAnchor(node, c.line),
      };
    case "Parallel":
    case "LineLineDistance":
      return {
        type: "parallel",
        a: segmentAnchor(node, c.lineA),
        b: segmentAnchor(node, c.lineB),
      };
    case "Perpendicular":
      return {
        type: "perpendicular",
        a: segmentAnchor(node, c.lineA),
        b: segmentAnchor(node, c.lineB),
      };
    case "Fixed": {
      const a = pointAnchor(node, c.point);
      return a ? { type: "fixed", a } : null;
    }
    case "Distance": {
      const a = pointAnchor(node, c.pointA);
      const b = pointAnchor(node, c.pointB);
      return a && b ? { type: "distance", a, b, value: c.distance } : null;
    }
    case "Length":
      return { type: "length", a: segmentAnchor(node, c.line), value: c.length };
    case "EqualLength":
      return {
        type: "equalLength",
        a: segmentAnchor(node, c.lineA),
        b: segmentAnchor(node, c.lineB),
      };
    case "Angle":
      return {
        type: "angle",
        a: segmentAnchor(node, c.lineA),
        b: segmentAnchor(node, c.lineB),
        value: c.angleDeg,
      };
    case "PointOnLine": {
      const point = pointAnchor(node, c.point);
      return point
        ? { type: "pointOnEdge", point, edge: segmentAnchor(node, c.line) }
        : null;
    }
    case "Concentric":
      return {
        type: "concentric",
        a: segmentAnchor(node, c.circleA),
        b: segmentAnchor(node, c.circleB),
      };
    case "Symmetric": {
      const a = pointAnchor(node, c.pointA);
      const b = pointAnchor(node, c.pointB);
      return a && b
        ? { type: "symmetric", a, b, axis: segmentAnchor(node, c.axis) }
        : null;
    }
    case "HorizontalDistance": {
      if (c.pointB) return null;
      const a = pointAnchor(node, c.point);
      return a ? { type: "horizontalDistance", a, value: c.x } : null;
    }
    case "VerticalDistance": {
      if (c.pointB) return null;
      const a = pointAnchor(node, c.point);
      return a ? { type: "verticalDistance", a, value: c.y } : null;
    }
    case "Radius":
      return null; // no document-level radius kind yet; stored in sketchConstraintsByNode
    default:
      return null;
  }
}

/** Does this design constraint reference the given sketch node? */
export function referencesSketchNode(c: DesignConstraint, node: NodeId): boolean {
  return Object.values(c.kind as unknown as Record<string, unknown>).some((v) => {
    const a = v as { kind?: string; node?: number };
    return (
      a != null &&
      typeof a === "object" &&
      (a.kind === "sketchPoint" || a.kind === "sketchSegment") &&
      Number(a.node) === Number(node)
    );
  });
}

/**
 * Merge a sketch's session constraints into a document constraint set:
 * existing constraints for that sketch node are replaced; everything else
 * is preserved. Ids continue the document's "cN" sequence.
 */
export function mergeSketchConstraints(
  existing: DesignConstraint[],
  node: NodeId,
  session: SketchConstraint[],
): DesignConstraint[] {
  const kept = existing.filter((c) => !referencesSketchNode(c, node));
  let max = 0;
  for (const c of kept) {
    const m = /^c(\d+)$/.exec(c.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  const translated: DesignConstraint[] = [];
  for (const sc of session) {
    const kind = sketchConstraintToDesign(node, sc);
    if (kind) {
      translated.push({ id: `c${++max}`, kind, driven: false });
    }
  }
  return [...kept, ...translated];
}

function anchorToEntityRef(
  anchor: Anchor,
  segments: SketchSegment2D[],
): EntityRef | null {
  if (anchor.kind !== "sketchPoint") return null;
  const seg = segments[anchor.segment];
  const isArc = seg?.type === "Arc";
  if (anchor.point === "center") {
    return { type: "Center", index: anchor.segment };
  }
  if (anchor.point === "start") {
    return { type: isArc ? "ArcStart" : "LineStart", index: anchor.segment };
  }
  if (anchor.point === "end") {
    return { type: isArc ? "ArcEnd" : "LineEnd", index: anchor.segment };
  }
  return null;
}

/**
 * Reconstruct session-level `SketchConstraint`s for `node` from persisted
 * document `DesignConstraint`s so re-editing a feature sketch keeps its constraints.
 */
export function designConstraintsToSketch(
  constraints: DesignConstraint[],
  node: NodeId,
  segments: SketchSegment2D[],
): SketchConstraint[] {
  const out: SketchConstraint[] = [];
  for (const c of constraints) {
    if (!referencesSketchNode(c, node)) continue;
    const k = c.kind;
    switch (k.type) {
      case "horizontal":
        if (k.a.kind === "sketchSegment") {
          out.push({ type: "Horizontal", line: k.a.segment });
        }
        break;
      case "vertical":
        if (k.a.kind === "sketchSegment") {
          out.push({ type: "Vertical", line: k.a.segment });
        }
        break;
      case "parallel":
        if (k.a.kind === "sketchSegment" && k.b.kind === "sketchSegment") {
          out.push({ type: "Parallel", lineA: k.a.segment, lineB: k.b.segment });
        }
        break;
      case "perpendicular":
        if (k.a.kind === "sketchSegment" && k.b.kind === "sketchSegment") {
          out.push({ type: "Perpendicular", lineA: k.a.segment, lineB: k.b.segment });
        }
        break;
      case "equalLength":
        if (k.a.kind === "sketchSegment" && k.b.kind === "sketchSegment") {
          out.push({ type: "EqualLength", lineA: k.a.segment, lineB: k.b.segment });
        }
        break;
      case "length": {
        const val = Number(k.value);
        if (k.a.kind === "sketchSegment" && Number.isFinite(val)) {
          out.push({ type: "Length", line: k.a.segment, length: val });
        }
        break;
      }
      case "angle": {
        const val = Number(k.value);
        if (k.a.kind === "sketchSegment" && k.b.kind === "sketchSegment" && Number.isFinite(val)) {
          out.push({ type: "Angle", lineA: k.a.segment, lineB: k.b.segment, angleDeg: val });
        }
        break;
      }
      case "fixed": {
        const point = anchorToEntityRef(k.a, segments);
        const seg = k.a.kind === "sketchPoint" ? segments[k.a.segment] : undefined;
        if (point && seg) {
          const pos =
            k.a.kind === "sketchPoint" && k.a.point === "end"
              ? seg.end
              : k.a.kind === "sketchPoint" && k.a.point === "center" && seg.type === "Arc"
                ? seg.center
                : seg.start;
          out.push({ type: "Fixed", point, x: pos.x, y: pos.y });
        }
        break;
      }
      case "coincident": {
        const pointA = anchorToEntityRef(k.a, segments);
        const pointB = anchorToEntityRef(k.b, segments);
        if (pointA && pointB) {
          out.push({ type: "Coincident", pointA, pointB });
        }
        break;
      }
      case "distance": {
        const pointA = anchorToEntityRef(k.a, segments);
        const pointB = anchorToEntityRef(k.b, segments);
        const val = Number(k.value);
        if (pointA && pointB && Number.isFinite(val)) {
          out.push({ type: "Distance", pointA, pointB, distance: val });
        }
        break;
      }
      case "pointOnEdge": {
        const point = anchorToEntityRef(k.point, segments);
        if (point && k.edge.kind === "sketchSegment") {
          out.push({ type: "PointOnLine", point, line: k.edge.segment });
        }
        break;
      }
      case "concentric":
        if (k.a.kind === "sketchSegment" && k.b.kind === "sketchSegment") {
          out.push({ type: "Concentric", circleA: k.a.segment, circleB: k.b.segment });
        }
        break;
      case "symmetric": {
        const pointA = anchorToEntityRef(k.a, segments);
        const pointB = anchorToEntityRef(k.b, segments);
        if (pointA && pointB && k.axis.kind === "sketchSegment") {
          out.push({ type: "Symmetric", pointA, pointB, axis: k.axis.segment });
        }
        break;
      }
      case "horizontalDistance": {
        const point = anchorToEntityRef(k.a, segments);
        const val = Number(k.value);
        if (point && Number.isFinite(val)) {
          out.push({ type: "HorizontalDistance", point, x: val });
        }
        break;
      }
      case "verticalDistance": {
        const point = anchorToEntityRef(k.a, segments);
        const val = Number(k.value);
        if (point && Number.isFinite(val)) {
          out.push({ type: "VerticalDistance", point, y: val });
        }
        break;
      }
    }
  }
  return out;
}
