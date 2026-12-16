import { useEffect, useRef } from "react";
import {
  useDocumentStore,
  useParametersStore,
  useSketchStore,
  useEngineStore,
  getSketchPlaneDirections,
  getPartTransform,
  sketchLocalToWorld,
  withUpdatedConstraintParams,
  f64,
  type PartInfo,
} from "@vcad/core";
import { evaluateExpression, resolveParameters } from "@vcad/engine";
import {
  extractFeaturePendingOp,
  projectExternalRefToSketch2D,
  solveSketchWithExternalRefs,
  syncDependentParts,
  syncParentsFromMovedChild,
} from "@/lib/associative-sync";
import type { Document, SketchSegment2D } from "@vcad/ir";

function getChildNodeIdsFromOp(op: Document["nodes"][string]["op"]): number[] {
  const rec = op as Record<string, unknown>;
  const ids: number[] = [];
  if (typeof rec.child === "number") ids.push(rec.child);
  if (typeof rec.left === "number") ids.push(rec.left);
  if (typeof rec.right === "number") ids.push(rec.right);
  if (typeof rec.sketch === "number") ids.push(rec.sketch);
  if (Array.isArray(rec.sketches)) {
    for (const s of rec.sketches) {
      if (typeof s === "number") ids.push(s);
    }
  }
  return ids;
}

function didPartTransformChange(
  nextDoc: Document,
  prevDoc: Document,
  part: PartInfo,
): boolean {
  const transformNodeIds = [part.translateNodeId, part.rotateNodeId, part.scaleNodeId];
  for (const nid of transformNodeIds) {
    if (typeof nid !== "number") continue;
    const key = String(nid);
    const nextNode = nextDoc.nodes[key];
    const prevNode = prevDoc.nodes[key];
    if (nextNode !== prevNode) {
      if (
        !nextNode ||
        !prevNode ||
        JSON.stringify(nextNode) !== JSON.stringify(prevNode)
      ) {
        return true;
      }
    }
  }
  return false;
}

function didPartSubtreeChange(
  nextDoc: Document,
  prevDoc: Document,
  part: PartInfo,
): boolean {
  const visited = new Set<number>();
  const queue: number[] = [part.translateNodeId];
  while (queue.length > 0) {
    const nid = queue.pop()!;
    if (visited.has(nid)) continue;
    visited.add(nid);
    const key = String(nid);
    const nextNode = nextDoc.nodes[key];
    const prevNode = prevDoc.nodes[key];
    // `applyCommand` re-materializes the entire Document from WASM CRDT on every
    // mutation, so untouched parent nodes receive new object references; compare
    // structurally so moving a constrained child never falsely triggers parent sync.
    if (nextNode !== prevNode) {
      if (
        !nextNode ||
        !prevNode ||
        JSON.stringify(nextNode) !== JSON.stringify(prevNode)
      ) {
        return true;
      }
    }
    if (nextNode) {
      for (const childId of getChildNodeIdsFromOp(nextNode.op)) {
        if (!visited.has(childId)) queue.push(childId);
      }
    }
  }
  return false;
}

function cross3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize3(v: { x: number; y: number; z: number }) {
  const len = Math.hypot(v.x, v.y, v.z);
  return len < 1e-12 ? { x: 0, y: 0, z: 1 } : { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Synchronizes TS-managed parameter bindings whenever `useParametersStore`
 * updates:
 *  - Sketch constraint bindings (`{sketchNodeId}:constraint.{idx}.{field}`)
 *  - Feature dimension bindings (`{featureNodeId}:feature.depth` / `feature.twist_deg` / `feature.height`)
 *  - Draft sketch constraint bindings (`draft:constraint.{idx}.{field}`)
 * And propagates associative changes to dependent face-attached sketches / refs.
 */
export function syncParameterBindingsNow(): void {
  const { parameters, bindings } = useParametersStore.getState();
  const bindingEntries = Object.entries(bindings);
  if (bindingEntries.length === 0) return;

  let env: Record<string, number>;
  try {
    env = resolveParameters(parameters);
  } catch {
    return;
  }

  const evalExpr = (expr: string | number): number | null => {
    if (typeof expr === "number") return Number.isFinite(expr) ? expr : null;
    try {
      const val = evaluateExpression(expr, env);
      return Number.isFinite(val) ? val : null;
    } catch {
      return null;
    }
  };

  // 1. Draft sketch mode constraint bindings
  const sketch = useSketchStore.getState();
  if (sketch.active) {
    for (const [key, expr] of bindingEntries) {
      if (!key.startsWith("draft:constraint.")) continue;
      const match = /^draft:constraint\.(\d+)\.(.+)$/.exec(key);
      if (!match) continue;
      const idx = Number(match[1]);
      const fieldKey = match[2]!;
      const val = evalExpr(expr);
      if (val !== null) {
        const current = sketch.constraints[idx];
        if (current) {
          useSketchStore.getState().updateConstraintParams(idx, { [fieldKey]: val });
        }
      }
    }
  }

  // 2. Document-level sketch constraint bindings (`{sketchNodeId}:constraint.{idx}.{field}`)
  const docStore = useDocumentStore.getState();
  const sketchUpdates = new Map<number, Map<number, Record<string, number>>>();
  const featureDepthUpdates: Array<{ nodeId: number; field: string; val: number }> = [];

  for (const [key, expr] of bindingEntries) {
    const colon = key.indexOf(":");
    if (colon < 0) continue;
    const nodeId = Number(key.slice(0, colon));
    const fieldPath = key.slice(colon + 1);
    if (!Number.isFinite(nodeId)) continue;

    const cMatch = /^constraint\.(\d+)\.(.+)$/.exec(fieldPath);
    if (cMatch) {
      const val = evalExpr(expr);
      if (val === null) continue;
      const idx = Number(cMatch[1]);
      const fieldKey = cMatch[2]!;
      let perSketch = sketchUpdates.get(nodeId);
      if (!perSketch) {
        perSketch = new Map();
        sketchUpdates.set(nodeId, perSketch);
      }
      const prev = perSketch.get(idx) ?? {};
      perSketch.set(idx, { ...prev, [fieldKey]: val });
      continue;
    }

    if (fieldPath.startsWith("feature.")) {
      const val = evalExpr(expr);
      if (val !== null) {
        featureDepthUpdates.push({
          nodeId,
          field: fieldPath.slice("feature.".length),
          val,
        });
      }
    }
  }

  const touchedParts: string[] = [];

  // Apply sketch constraint bindings to committed Extrude/Revolve/Sweep parts
  for (const [sketchNodeId, perIndex] of sketchUpdates.entries()) {
    const part = docStore.parts.find(
      (p) => (p as { sketchNodeId?: number }).sketchNodeId === sketchNodeId,
    );
    if (!part) continue;
    const skNode = docStore.document.nodes[String(sketchNodeId)];
    if (!skNode || skNode.op.type !== "Sketch2D") continue;
    const sk = skNode.op;
    const localNormal = normalize3(cross3(sk.x_dir, sk.y_dir));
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
    if (!pendingOp) continue;

    const currentConstraints = docStore.getSketchConstraintsForPart(part.id);
    if (currentConstraints.length === 0) continue;

    const nextConstraints = currentConstraints.map((c, idx) => {
      const patch = perIndex.get(idx);
      return patch ? withUpdatedConstraintParams(c, patch) : c;
    });

    const refs = docStore.getSketchExternalRefsForPart(part.id);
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

    const solidLen = worldSketch.segments.length;
    const solvedRes = solveSketchWithExternalRefs(
      worldSketch.segments,
      nextConstraints,
      refSegments,
      { preserveUnconstrainedShape: true },
    );

    const ok = docStore.updateFeatureSketch(
      part.id,
      worldSketch.plane,
      worldSketch.origin,
      solvedRes.orderedSolidSegments,
      pendingOp,
      { space: "world" },
    );
    if (ok) {
      docStore.persistSketchConstraints(part.id, solvedRes.remappedConstraints);
      if (refs.length > 0) {
        const orderedRefs = solvedRes.keptRefOrder
          .map((idx) => refs[idx - solidLen])
          .filter((r): r is NonNullable<typeof r> => r != null);
        docStore.setSketchExternalRefs(part.id, orderedRefs);
      }
      touchedParts.push(part.id);
    }
  }

  // Apply feature.* bindings (e.g. Extrude depth / Sweep height)
  for (const upd of featureDepthUpdates) {
    const fresh = useDocumentStore.getState();
    const part = fresh.parts.find(
      (p) =>
        (p as { extrudeNodeId?: number }).extrudeNodeId === upd.nodeId ||
        (p as { revolveNodeId?: number }).revolveNodeId === upd.nodeId ||
        (p as { sweepNodeId?: number }).sweepNodeId === upd.nodeId,
    );
    if (!part) continue;

    if (upd.field === "depth" && upd.val >= 0.01) {
      fresh.setFeatureParam(part.id, "depth", f64(upd.val));
      touchedParts.push(part.id);
    } else if (upd.field === "twist_deg") {
      fresh.setFeatureParam(part.id, "twist_angle", f64((upd.val * Math.PI) / 180));
      touchedParts.push(part.id);
    } else if (upd.field === "height" && upd.val >= 0.1) {
      const skNode = fresh.document.nodes[String((part as { sketchNodeId: number }).sketchNodeId)];
      if (skNode?.op.type === "Sketch2D") {
        const sk = skNode.op;
        const localNormal = normalize3(cross3(sk.x_dir, sk.y_dir));
        const op = extractFeaturePendingOp(fresh.document, part, sk.x_dir, localNormal, 1);
        if (op && op.kind === "sweep") {
          const { x_dir, y_dir } = getSketchPlaneDirections({
            type: "face",
            origin: sk.origin,
            xDir: sk.x_dir,
            yDir: sk.y_dir,
            normal: localNormal,
          });
          fresh.updateFeatureSketch(
            part.id,
            { type: "face", origin: sk.origin, xDir: x_dir, yDir: y_dir, normal: localNormal },
            sk.origin,
            sk.segments,
            { ...op, height: upd.val },
            { space: "local" },
          );
          touchedParts.push(part.id);
        }
      }
    }
  }

  for (const pid of new Set(touchedParts)) {
    syncDependentParts(pid);
  }
}

/**
 * Subscribe to document parameter changes (`useParametersStore`) and associative
 * part edits (`useDocumentStore`) so bound sketch constraints, features,
 * face-attached sketches, and parallel face links stay synchronized automatically.
 */
export function useParameterSync() {
  const syncingRef = useRef(false);
  const dragBaselineDocRef = useRef<ReturnType<typeof useDocumentStore.getState>["document"] | null>(null);

  useEffect(() => {
    const unsubParams = useParametersStore.subscribe((next, prev) => {
      if (next.parameters === prev.parameters && next.bindings === prev.bindings) return;
      if (syncingRef.current) return;
      syncingRef.current = true;
      try {
        syncParameterBindingsNow();
      } finally {
        syncingRef.current = false;
      }
    });

    const unsubDoc = useDocumentStore.subscribe((state, prevState) => {
      if (syncingRef.current) return;
      if (state.isTransientEval) return;
      if (!prevState) return;
      if (state.isParameterDragging) {
        if (!dragBaselineDocRef.current && prevState.document) {
          dragBaselineDocRef.current = prevState.document;
        }
        return;
      }

      const endedDrag = Boolean(prevState.isParameterDragging && !state.isParameterDragging);
      const baselineDoc = endedDrag ? (dragBaselineDocRef.current ?? prevState.document) : prevState.document;
      if (endedDrag) {
        dragBaselineDocRef.current = null;
      }

      if (!baselineDoc || state.document === baselineDoc) return;
      if (!useEngineStore.getState().engineReady && state.parts.length === 0) return;

      const hasLinks =
        Object.keys(state.sketchFaceAttachments).length > 0 ||
        Object.keys(state.sketchExternalRefs).length > 0 ||
        state.parallelFaceLinks.length > 0;
      if (!hasLinks) return;

      // Detect which referenced parent parts changed nodes compared to baselineDoc
      const candidateParents = new Set<string>();
      for (const att of Object.values(state.sketchFaceAttachments)) {
        candidateParents.add(att.targetPartId);
      }
      for (const list of Object.values(state.sketchExternalRefs)) {
        for (const r of list) candidateParents.add(r.targetPartId);
      }
      for (const link of state.parallelFaceLinks) {
        candidateParents.add(link.partIdA);
        candidateParents.add(link.partIdB);
      }

      const changedParents: string[] = [];
      for (const pid of candidateParents) {
        const part = state.parts.find((p) => p.id === pid);
        if (!part) continue;
        if (didPartSubtreeChange(state.document, baselineDoc, part)) {
          changedParents.push(pid);
        }
      }

      // Also detect dependent Sketch2D child parts whose own 3D transform changed
      // (while their referenced parent(s) did NOT change), so moving a constrained
      // child pulls its referenced parent(s) along the constrained direction.
      const changedParentSet = new Set(changedParents);
      const movedRefChildren: string[] = [];
      for (const part of state.parts) {
        const sk = (part as { sketchNodeId?: number }).sketchNodeId;
        if (sk == null) continue;
        const refs = state.sketchExternalRefs[Number(sk)];
        if (!refs || refs.length === 0) continue;
        if (refs.some((r) => changedParentSet.has(r.targetPartId))) continue;
        if (didPartTransformChange(state.document, baselineDoc, part)) {
          movedRefChildren.push(part.id);
        }
      }

      if (changedParents.length === 0 && movedRefChildren.length === 0) return;
      syncingRef.current = true;
      try {
        for (const pid of changedParents) {
          syncDependentParts(pid, { prevDoc: baselineDoc });
        }
        for (const cid of movedRefChildren) {
          syncParentsFromMovedChild(cid, baselineDoc);
        }
      } finally {
        syncingRef.current = false;
      }
    });

    return () => {
      unsubParams();
      unsubDoc();
    };
  }, []);
}
