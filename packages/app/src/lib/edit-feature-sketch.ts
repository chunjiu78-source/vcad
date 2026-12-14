import {
  useDocumentStore,
  useSketchStore,
  useUiStore,
  isExtrudePart,
  isRevolvePart,
  isSweepPart,
  designConstraintsToSketch,
  getPartTransform,
  sketchLocalToWorld,
  type PartInfo,
  type PendingOperation,
} from "@vcad/core";
import type { Vec3 } from "@vcad/ir";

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

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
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

  const { document } = useDocumentStore.getState();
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

  let pendingOp: PendingOperation | null = null;
  if (isExtrudePart(part)) {
    const extNode = document.nodes[String(part.extrudeNodeId)];
    if (extNode?.op.type === "Extrude") {
      const dir = extNode.op.direction;
      const depth = Math.max(0.1, Math.hypot(dir.x, dir.y, dir.z) * normalScale);
      const flip = dot(dir, localNormal) < 0;
      pendingOp = {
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
      const flip = dot(revNode.op.axis_dir, sk.x_dir) < 0;
      pendingOp = {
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
        pendingOp = {
          kind: "sweep",
          pathType: "line",
          height,
          radius: 10,
          turns: 2,
        };
      } else if (path.type === "Helix") {
        pendingOp = {
          kind: "sweep",
          pathType: "helix",
          height: path.height,
          radius: path.radius,
          turns: path.turns,
        };
      } else {
        pendingOp = {
          kind: "sweep",
          pathType: "line",
          height: 20,
          radius: path.radius,
          turns: 2,
        };
      }
    }
  }

  if (!pendingOp) return false;

  const restoredConstraints = designConstraintsToSketch(
    document.constraints ?? [],
    sketchNodeId,
    sk.segments,
  );

  useUiStore.getState().clearSelection();
  useSketchStore
    .getState()
    .enterSketchEdit(
      part.id,
      worldSketch.plane,
      worldSketch.origin,
      worldSketch.segments,
      pendingOp,
      restoredConstraints,
    );
  return true;
}
