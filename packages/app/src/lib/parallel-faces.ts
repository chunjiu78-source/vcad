import {
  useDocumentStore,
  useEngineStore,
  getPartTransform,
  inverseTransformPointByPart,
  inverseTransformNormalByPart,
  isExtrudePart,
  isPrimitivePart,
  f64,
} from "@vcad/core";
import type { Vec3 } from "@vcad/ir";
import { extractPlanarFaceProfile, pushPullFace } from "@/lib/face-push-pull";
import { syncDependentParts } from "@/lib/associative-sync";

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export interface ParallelFacesInspection {
  parallel: boolean;
  samePart: boolean;
  distance: number;
  normalA: Vec3;
  originA: Vec3;
  originB: Vec3;
  signedDistance: number;
  existingLinkId: string | null;
}

function getPartMesh(partId: string) {
  const scene = useEngineStore.getState().scene;
  const parts = useDocumentStore.getState().parts;
  if (!scene) return null;
  const idx = parts.findIndex((p) => p.id === partId);
  if (idx < 0) return null;
  return scene.parts[idx]?.mesh ?? null;
}

/**
 * Inspect two selected planar faces across the same part or two parts,
 * reporting whether they are parallel and their current perpendicular distance.
 */
export function inspectParallelFaces(
  partIdA: string,
  faceIndexA: number,
  partIdB: string,
  faceIndexB: number,
): ParallelFacesInspection | null {
  const meshA = getPartMesh(partIdA);
  const meshB = getPartMesh(partIdB);
  if (!meshA || !meshB) return null;

  const profA = extractPlanarFaceProfile(meshA, faceIndexA);
  const profB = extractPlanarFaceProfile(meshB, faceIndexB);
  if (!profA || !profB) return null;

  const parallel = Math.abs(dot3(profA.normal, profB.normal)) > 0.99;
  const diff: Vec3 = {
    x: profB.origin.x - profA.origin.x,
    y: profB.origin.y - profA.origin.y,
    z: profB.origin.z - profA.origin.z,
  };
  const signedDistance = dot3(diff, profA.normal);
  const distance = Math.abs(signedDistance);

  const links = useDocumentStore.getState().parallelFaceLinks;
  const existing = links.find(
    (l) =>
      (l.partIdA === partIdA && l.partIdB === partIdB) ||
      (l.partIdA === partIdB && l.partIdB === partIdA),
  );

  return {
    parallel,
    samePart: partIdA === partIdB,
    distance,
    normalA: profA.normal,
    originA: profA.origin,
    originB: profB.origin,
    signedDistance,
    existingLinkId: existing?.id ?? null,
  };
}

/**
 * Enforce a target perpendicular distance between two parallel planar faces:
 * - Same Extrude/Cube/Cylinder part: adjusts depth/size or push-pulls face B
 *   (syncing sketch constraints automatically).
 * - Two different parts: translates part B along face A's normal so perpendicular
 *   distance equals `targetDistance`, and optionally binds a persistent link.
 */
export function applyParallelFacesDistance(
  partIdA: string,
  faceIndexA: number,
  partIdB: string,
  faceIndexB: number,
  targetDistance: number,
  options?: { lockLink?: boolean },
): { ok: boolean; reason?: string } {
  if (!Number.isFinite(targetDistance) || targetDistance < 0) {
    return { ok: false, reason: "Distance must be non-negative" };
  }

  const info = inspectParallelFaces(partIdA, faceIndexA, partIdB, faceIndexB);
  if (!info || !info.parallel) {
    return { ok: false, reason: "Selected faces are not parallel" };
  }

  const docStore = useDocumentStore.getState();

  if (partIdA === partIdB) {
    const part = docStore.parts.find((p) => p.id === partIdA);
    if (!part) return { ok: false, reason: "Part not found" };

    // Pushing face B along face B's outward normal away from face A:
    const meshB = getPartMesh(partIdB);
    const profB = meshB ? extractPlanarFaceProfile(meshB, faceIndexB) : null;
    if (!profB) return { ok: false, reason: "Face B geometry not found" };

    // Determine whether moving along profB.normal increases or decreases |dist|
    const signAB = info.signedDistance >= 0 ? 1 : -1;
    const desiredSigned = signAB * targetDistance;
    const moveWorld = desiredSigned - info.signedDistance;
    const outwardDot = dot3(info.normalA, profB.normal);
    const pushDist = outwardDot >= 0 ? moveWorld : -moveWorld;

    if (Math.abs(pushDist) < 1e-4) return { ok: true };

    if (
      isPrimitivePart(part) &&
      part.kind === "cube" &&
      targetDistance >= 0.05
    ) {
      const t = getPartTransform(docStore.document, part);
      const localN = inverseTransformNormalByPart(profB.normal, t);
      const axis =
        Math.abs(localN.x) > 0.98
          ? "x"
          : Math.abs(localN.y) > 0.98
            ? "y"
            : Math.abs(localN.z) > 0.98
              ? "z"
              : null;
      if (axis && Math.abs(t.scale[axis] - 1) < 1e-4) {
        docStore.setFeatureParam(part.id, `size_${axis}`, f64(targetDistance));
        syncDependentParts(part.id);
        return { ok: true };
      }
    }

    if (isExtrudePart(part) || isPrimitivePart(part)) {
      const res = pushPullFace(partIdB, faceIndexB, pushDist);
      return res.ok ? { ok: true } : { ok: false, reason: res.reason };
    }
    return { ok: false, reason: "Unsupported part type for internal face distance" };
  }

  // Two distinct parts: translate part B so perpendicular gap matches targetDistance
  const partA = docStore.parts.find((p) => p.id === partIdA);
  const partB = docStore.parts.find((p) => p.id === partIdB);
  if (!partA || !partB) return { ok: false, reason: "Part not found" };

  const sign = info.signedDistance >= 0 ? 1 : -1;
  const delta = sign * targetDistance - info.signedDistance;
  const tB = getPartTransform(docStore.document, partB);

  if (Math.abs(delta) > 1e-4) {
    void docStore.setTranslation(partB.id, {
      x: tB.translation.x + info.normalA.x * delta,
      y: tB.translation.y + info.normalA.y * delta,
      z: tB.translation.z + info.normalA.z * delta,
    });
  }

  if (options?.lockLink) {
    const tA = getPartTransform(docStore.document, partA);
    const updatedTB = getPartTransform(useDocumentStore.getState().document, partB);
    const movedOriginB: Vec3 = {
      x: info.originB.x + info.normalA.x * delta,
      y: info.originB.y + info.normalA.y * delta,
      z: info.originB.z + info.normalA.z * delta,
    };
    docStore.addParallelFaceLink({
      partIdA: partA.id,
      partIdB: partB.id,
      localNormalA: inverseTransformNormalByPart(info.normalA, tA),
      localOriginA: inverseTransformPointByPart(info.originA, tA),
      localOriginB: inverseTransformPointByPart(movedOriginB, updatedTB),
      distance: targetDistance,
    });
  }

  syncDependentParts(partB.id);
  return { ok: true };
}
