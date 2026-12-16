import * as THREE from "three";
import {
  useDocumentStore,
  useEngineStore,
  useUiStore,
  isExtrudePart,
  isPrimitivePart,
  getPartTransform,
  inverseTransformPointByPart,
  inverseTransformNormalByPart,
  inverseRotateVecByEulerXYZ,
  partitionSketchSegmentsAndRemap,
  reconcileConstraintsWithDiff,
  f64,
  type ArbitraryPlane,
} from "@vcad/core";
import type { TriangleMesh } from "@vcad/engine";
import type { SketchSegment2D, Vec2, Vec3 } from "@vcad/ir";
import { findCoplanarTriangles } from "@/lib/sub-feature-geometry";
import {
  clearOverriddenSketchBindings,
  syncDependentParts,
} from "@/lib/associative-sync";

export interface PlanarFaceProfile {
  plane: ArbitraryPlane;
  origin: Vec3;
  normal: Vec3;
  segments: SketchSegment2D[];
  loop3d: Vec3[];
  area: number;
}

const QUANT = 1e4;
const COPLANAR_COLLINEAR_TOL = 1e-4;
const PUSH_PULL_OVERLAP_EPS = 0.05;

function vKey(x: number, y: number, z: number): string {
  return `${Math.round(x * QUANT)},${Math.round(y * QUANT)},${Math.round(z * QUANT)}`;
}

function v2Key(p: Vec2): string {
  return `${Math.round(p.x * QUANT)},${Math.round(p.y * QUANT)}`;
}

function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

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

function dot2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function normalize2(v: Vec2): Vec2 | null {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9) return null;
  return { x: v.x / len, y: v.y / len };
}

function simplifyCollinearLoop(pts: Vec3[]): Vec3[] {
  if (pts.length <= 3) return pts;
  const out: Vec3[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const d1 = normalize3({
      x: curr.x - prev.x,
      y: curr.y - prev.y,
      z: curr.z - prev.z,
    });
    const d2 = normalize3({
      x: next.x - curr.x,
      y: next.y - curr.y,
      z: next.z - curr.z,
    });
    const c = cross3(d1, d2);
    const crossLen = Math.hypot(c.x, c.y, c.z);
    if (crossLen > COPLANAR_COLLINEAR_TOL || dot3(d1, d2) < 0) {
      out.push(curr);
    }
  }
  return out.length >= 3 ? out : pts;
}

function signedArea2D(pts: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

/**
 * Extract the outer 2D sketch boundary profile for a planar face on a TriangleMesh.
 * Returns null if the hit triangles are degenerate or have no valid closed boundary.
 */
export function extractPlanarFaceProfile(
  mesh: TriangleMesh,
  faceIndex: number,
): PlanarFaceProfile | null {
  const triCount = mesh.indices.length / 3;
  if (faceIndex < 0 || faceIndex >= triCount) return null;

  const tris = findCoplanarTriangles(mesh, faceIndex);
  if (tris.length === 0) return null;

  const ri0 = mesh.indices[faceIndex * 3]!;
  const ri1 = mesh.indices[faceIndex * 3 + 1]!;
  const ri2 = mesh.indices[faceIndex * 3 + 2]!;
  const p0 = new THREE.Vector3(
    mesh.positions[ri0 * 3]!,
    mesh.positions[ri0 * 3 + 1]!,
    mesh.positions[ri0 * 3 + 2]!,
  );
  const p1 = new THREE.Vector3(
    mesh.positions[ri1 * 3]!,
    mesh.positions[ri1 * 3 + 1]!,
    mesh.positions[ri1 * 3 + 2]!,
  );
  const p2 = new THREE.Vector3(
    mesh.positions[ri2 * 3]!,
    mesh.positions[ri2 * 3 + 1]!,
    mesh.positions[ri2 * 3 + 2]!,
  );
  const rawNormal = p1.clone().sub(p0).cross(p2.clone().sub(p0));
  if (rawNormal.lengthSq() < 1e-12) return null;
  rawNormal.normalize();
  const normal: Vec3 = { x: rawNormal.x, y: rawNormal.y, z: rawNormal.z };

  const keyToId = new Map<string, number>();
  const verts: Vec3[] = [];
  const getVid = (index: number): number => {
    const x = mesh.positions[index * 3]!;
    const y = mesh.positions[index * 3 + 1]!;
    const z = mesh.positions[index * 3 + 2]!;
    const key = vKey(x, y, z);
    const existing = keyToId.get(key);
    if (existing !== undefined) return existing;
    const id = verts.length;
    keyToId.set(key, id);
    verts.push({ x, y, z });
    return id;
  };

  const edgeCounts = new Map<string, number>();
  const addDirectedEdge = (u: number, v: number) => {
    if (u === v) return;
    const rev = `${v}->${u}`;
    const revCount = edgeCounts.get(rev) ?? 0;
    if (revCount > 0) {
      if (revCount === 1) edgeCounts.delete(rev);
      else edgeCounts.set(rev, revCount - 1);
    } else {
      const fwd = `${u}->${v}`;
      edgeCounts.set(fwd, (edgeCounts.get(fwd) ?? 0) + 1);
    }
  };

  for (const t of tris) {
    const a = getVid(mesh.indices[t * 3]!);
    const b = getVid(mesh.indices[t * 3 + 1]!);
    const c = getVid(mesh.indices[t * 3 + 2]!);
    addDirectedEdge(a, b);
    addDirectedEdge(b, c);
    addDirectedEdge(c, a);
  }

  if (edgeCounts.size < 3 || verts.length < 3) return null;

  const adj = new Map<number, number[]>();
  for (const [key, count] of edgeCounts) {
    const [uStr, vStr] = key.split("->");
    const u = Number(uStr);
    const v = Number(vStr);
    for (let c = 0; c < count; c++) {
      const list = adj.get(u);
      if (list) list.push(v);
      else adj.set(u, [v]);
    }
  }

  const loops: Vec3[][] = [];
  for (const [start, nexts] of adj) {
    while (nexts.length > 0) {
      const loopIds: number[] = [start];
      let curr = nexts.pop()!;
      const maxSteps = edgeCounts.size + 2;
      let steps = 0;
      while (curr !== start && steps < maxSteps) {
        loopIds.push(curr);
        const candidates = adj.get(curr);
        if (!candidates || candidates.length === 0) break;
        curr = candidates.pop()!;
        steps++;
      }
      if (curr === start && loopIds.length >= 3) {
        loops.push(loopIds.map((id) => verts[id]!));
      }
    }
  }

  if (loops.length === 0) return null;

  const ref: Vec3 = Math.abs(normal.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const xDir = normalize3(cross3(ref, normal));
  const yDir = normalize3(cross3(normal, xDir));

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const v of verts) {
    cx += v.x;
    cy += v.y;
    cz += v.z;
  }
  const origin: Vec3 = {
    x: cx / verts.length,
    y: cy / verts.length,
    z: cz / verts.length,
  };

  let bestLoop3d: Vec3[] | null = null;
  let bestLoop2d: Vec2[] | null = null;
  let bestAbsArea = 0;
  let bestSignedArea = 0;

  for (const rawLoop of loops) {
    const simplified = simplifyCollinearLoop(rawLoop);
    if (simplified.length < 3) continue;
    const pts2d: Vec2[] = simplified.map((v) => {
      const dx = v.x - origin.x;
      const dy = v.y - origin.y;
      const dz = v.z - origin.z;
      return {
        x: dot3({ x: dx, y: dy, z: dz }, xDir),
        y: dot3({ x: dx, y: dy, z: dz }, yDir),
      };
    });
    const sa = signedArea2D(pts2d);
    const absA = Math.abs(sa);
    if (absA > bestAbsArea) {
      bestAbsArea = absA;
      bestSignedArea = sa;
      bestLoop3d = simplified;
      bestLoop2d = pts2d;
    }
  }

  if (!bestLoop3d || !bestLoop2d || bestAbsArea < 1e-4) return null;

  if (bestSignedArea < 0) {
    bestLoop2d = [...bestLoop2d].reverse();
    bestLoop3d = [...bestLoop3d].reverse();
  }

  const segments: SketchSegment2D[] = [];
  for (let i = 0; i < bestLoop2d.length; i++) {
    segments.push({
      type: "Line",
      start: bestLoop2d[i]!,
      end: bestLoop2d[(i + 1) % bestLoop2d.length]!,
    });
  }

  const plane: ArbitraryPlane = {
    type: "face",
    origin,
    xDir,
    yDir,
    normal,
  };

  return {
    plane,
    origin,
    normal,
    segments,
    loop3d: bestLoop3d,
    area: bestAbsArea,
  };
}

/**
 * Modify an Extrude's 2D sketch segments in-place when one of its planar side
 * walls is pushed or pulled by `localDist` along `localFaceNormal`.
 * Keeps adjacent connected lines attached cleanly (Revit / SolidWorks style).
 */
export function offsetExtrudeSideFaceSegments(
  segments: SketchSegment2D[],
  xDir: Vec3,
  yDir: Vec3,
  skOrigin: Vec3,
  localFaceOrigin: Vec3,
  localFaceNormal: Vec3,
  localDist: number,
  localLoop3d?: Vec3[],
): SketchSegment2D[] | null {
  const n2d = normalize2({
    x: dot3(localFaceNormal, xDir),
    y: dot3(localFaceNormal, yDir),
  });
  if (!n2d) return null;

  const t2d: Vec2 = { x: -n2d.y, y: n2d.x };
  const to2d = (p: Vec3): Vec2 => {
    const rel = {
      x: p.x - skOrigin.x,
      y: p.y - skOrigin.y,
      z: p.z - skOrigin.z,
    };
    return { x: dot3(rel, xDir), y: dot3(rel, yDir) };
  };
  const pFace2d = to2d(localFaceOrigin);

  let tMin = -Infinity;
  let tMax = Infinity;
  if (localLoop3d && localLoop3d.length > 0) {
    tMin = Infinity;
    tMax = -Infinity;
    for (const p of localLoop3d) {
      const p2 = to2d(p);
      const tVal = dot2({ x: p2.x - pFace2d.x, y: p2.y - pFace2d.y }, t2d);
      if (tVal < tMin) tMin = tVal;
      if (tVal > tMax) tMax = tVal;
    }
  }

  // Match all Line segments lying on the side-face plane and tangent overlap
  const PLANE_TOL = 0.1;
  const matched = new Set<number>();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.type !== "Line") continue;
    const dStart = dot2({ x: seg.start.x - pFace2d.x, y: seg.start.y - pFace2d.y }, n2d);
    const dEnd = dot2({ x: seg.end.x - pFace2d.x, y: seg.end.y - pFace2d.y }, n2d);
    if (Math.abs(dStart) > PLANE_TOL || Math.abs(dEnd) > PLANE_TOL) continue;

    const dir = normalize2({ x: seg.end.x - seg.start.x, y: seg.end.y - seg.start.y });
    if (!dir || Math.abs(dot2(dir, n2d)) > 0.05) continue;

    const ts = dot2({ x: seg.start.x - pFace2d.x, y: seg.start.y - pFace2d.y }, t2d);
    const te = dot2({ x: seg.end.x - pFace2d.x, y: seg.end.y - pFace2d.y }, t2d);
    const segMin = Math.min(ts, te);
    const segMax = Math.max(ts, te);
    if (segMax < tMin - 0.15 || segMin > tMax + 0.15) continue;

    matched.add(i);
  }

  if (matched.size === 0) return null;

  const pShifted: Vec2 = {
    x: pFace2d.x + n2d.x * localDist,
    y: pFace2d.y + n2d.y * localDist,
  };

  // Canonicalize endpoints to find adjacent segments meeting matched vertices
  type VertexTouch = { segIndex: number; end: "start" | "end"; other: Vec2 };
  const vertexPositions = new Map<string, Vec2>();
  const touchesByKey = new Map<string, VertexTouch[]>();

  const registerTouch = (key: string, pos: Vec2, touch: VertexTouch) => {
    if (!vertexPositions.has(key)) vertexPositions.set(key, { ...pos });
    const list = touchesByKey.get(key);
    if (list) list.push(touch);
    else touchesByKey.set(key, [touch]);
  };

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    registerTouch(v2Key(seg.start), seg.start, {
      segIndex: i,
      end: "start",
      other: seg.end,
    });
    registerTouch(v2Key(seg.end), seg.end, {
      segIndex: i,
      end: "end",
      other: seg.start,
    });
  }

  const targetKeys = new Set<string>();
  for (const idx of matched) {
    const seg = segments[idx]!;
    targetKeys.add(v2Key(seg.start));
    targetKeys.add(v2Key(seg.end));
  }

  const updatedPositions = new Map<string, Vec2>();
  for (const key of targetKeys) {
    const vPos = vertexPositions.get(key)!;
    const touches = touchesByKey.get(key) ?? [];

    // Slide along an adjacent non-matched Line segment when non-parallel
    let computed: Vec2 | null = null;
    for (const touch of touches) {
      if (matched.has(touch.segIndex)) continue;
      const adjSeg = segments[touch.segIndex]!;
      if (adjSeg.type !== "Line") continue;

      const dAdj = { x: vPos.x - touch.other.x, y: vPos.y - touch.other.y };
      const adjLen = Math.hypot(dAdj.x, dAdj.y);
      if (adjLen < 1e-9) continue;

      const denom = dot2(dAdj, n2d);
      if (Math.abs(denom) > 0.05 * adjLen) {
        const alpha = dot2(
          { x: pShifted.x - touch.other.x, y: pShifted.y - touch.other.y },
          n2d,
        ) / denom;
        computed = {
          x: touch.other.x + alpha * dAdj.x,
          y: touch.other.y + alpha * dAdj.y,
        };
        break;
      }
    }

    updatedPositions.set(
      key,
      computed ?? {
        x: vPos.x + n2d.x * localDist,
        y: vPos.y + n2d.y * localDist,
      },
    );
  }

  const nextSegments: SketchSegment2D[] = segments.map((seg) => {
    const sKey = v2Key(seg.start);
    const eKey = v2Key(seg.end);
    const newStart = updatedPositions.get(sKey) ?? { ...seg.start };
    const newEnd = updatedPositions.get(eKey) ?? { ...seg.end };
    if (seg.type === "Line") {
      return { type: "Line", start: newStart, end: newEnd };
    }
    return {
      type: "Arc",
      start: newStart,
      end: newEnd,
      center: { ...seg.center },
      ccw: seg.ccw,
    };
  });

  // Guard against degenerate collapsed edges
  for (const seg of nextSegments) {
    if (seg.type === "Line" && Math.hypot(seg.end.x - seg.start.x, seg.end.y - seg.start.y) < 0.05) {
      return null;
    }
  }

  return nextSegments;
}

function getSceneIndexForPart(partId: string): { partIdx: number; sceneIdx: number } {
  const docStore = useDocumentStore.getState();
  const partIdx = docStore.parts.findIndex((p) => p.id === partId);
  if (partIdx < 0) return { partIdx: -1, sceneIdx: -1 };
  const docRoots = docStore.document.roots;
  let visIdx = 0;
  for (let i = 0; i < docRoots.length; i++) {
    if (docRoots[i]?.visible === false) continue;
    if (i === partIdx) return { partIdx, sceneIdx: visIdx };
    visIdx++;
  }
  return { partIdx, sceneIdx: -1 };
}

/** Find the face triangle on `partId` closest to the moved face plane after an in-place edit. */
function reselectMovedFace(partId: string, expectedOrigin: Vec3, expectedNormal: Vec3) {
  const trySelect = () => {
    const scene = useEngineStore.getState().scene;
    const { sceneIdx } = getSceneIndexForPart(partId);
    const mesh = scene && sceneIdx >= 0 ? scene.parts[sceneIdx]?.mesh : null;
    if (!mesh) {
      useUiStore.getState().select(partId);
      return;
    }

    const triCount = mesh.indices.length / 3;
    let bestTri = -1;
    let bestPlaneErr = Infinity;
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const nVec = new THREE.Vector3();
    const expN = new THREE.Vector3(expectedNormal.x, expectedNormal.y, expectedNormal.z).normalize();
    const expO = new THREE.Vector3(expectedOrigin.x, expectedOrigin.y, expectedOrigin.z);

    for (let t = 0; t < triCount; t++) {
      const i0 = mesh.indices[t * 3]!;
      const i1 = mesh.indices[t * 3 + 1]!;
      const i2 = mesh.indices[t * 3 + 2]!;
      v0.set(mesh.positions[i0 * 3]!, mesh.positions[i0 * 3 + 1]!, mesh.positions[i0 * 3 + 2]!);
      v1.set(mesh.positions[i1 * 3]!, mesh.positions[i1 * 3 + 1]!, mesh.positions[i1 * 3 + 2]!);
      v2.set(mesh.positions[i2 * 3]!, mesh.positions[i2 * 3 + 1]!, mesh.positions[i2 * 3 + 2]!);
      nVec.copy(v1).sub(v0).cross(v2.clone().sub(v0));
      if (nVec.lengthSq() < 1e-12) continue;
      nVec.normalize();
      if (nVec.dot(expN) < 0.99) continue;

      const centroid = v0.clone().add(v1).add(v2).multiplyScalar(1 / 3);
      const planeErr = Math.abs(centroid.clone().sub(expO).dot(expN));
      const lateralDist = centroid.distanceTo(expO) * 1e-3;
      const score = planeErr + lateralDist;
      if (planeErr < 0.2 && score < bestPlaneErr) {
        bestPlaneErr = score;
        bestTri = t;
      }
    }

    if (bestTri >= 0) {
      useUiStore.getState().selectItem({ kind: "face", partId, faceIndex: bestTri });
    } else {
      useUiStore.getState().select(partId);
    }
  };

  // Engine re-evaluates synchronously or on next microtask/animation frame depending on transport
  queueMicrotask(() => {
    trySelect();
    requestAnimationFrame(trySelect);
  });
}

function worldDistToLocal(
  worldNormal: Vec3,
  worldDistance: number,
  localNormal: Vec3,
  scale: Vec3,
  rotationDeg: Vec3,
): number {
  const unrotated = inverseRotateVecByEulerXYZ(
    {
      x: worldNormal.x * worldDistance,
      y: worldNormal.y * worldDistance,
      z: worldNormal.z * worldDistance,
    },
    rotationDeg,
  );
  const invS = (s: number) => (Math.abs(s) > 1e-9 ? 1 / s : 1);
  const deltaLocal: Vec3 = {
    x: unrotated.x * invS(scale.x),
    y: unrotated.y * invS(scale.y),
    z: unrotated.z * invS(scale.z),
  };
  return dot3(deltaLocal, localNormal);
}

/**
 * Push (< 0) or Pull (> 0) a planar face of a 3D solid by `distance` mm along
 * its outward face normal.
 *
 * Modifies Extrude (top/bottom caps and side walls in sketch), Cube, and
 * Cylinder parts IN PLACE (Revit / SolidWorks style, no extra Boolean face/solid),
 * and only falls back to Extrude + Boolean for complex Boolean/other solids.
 */
export function pushPullFace(
  partId: string,
  faceIndex: number,
  distance: number,
): { ok: boolean; newPartId?: string; reason?: string } {
  if (!Number.isFinite(distance) || Math.abs(distance) < 0.01) {
    return { ok: false, reason: "Distance must be non-zero" };
  }

  const docStore = useDocumentStore.getState();
  const scene = useEngineStore.getState().scene;
  if (!scene) return { ok: false, reason: "Scene not evaluated" };

  const { partIdx, sceneIdx } = getSceneIndexForPart(partId);
  if (partIdx < 0) return { ok: false, reason: "Part not found" };
  const mesh = sceneIdx >= 0 ? scene.parts[sceneIdx]?.mesh : null;
  if (!mesh) return { ok: false, reason: "Mesh not available" };

  const profile = extractPlanarFaceProfile(mesh, faceIndex);
  if (!profile) {
    return { ok: false, reason: "Only planar faces with a closed boundary can be push/pulled" };
  }

  const part = docStore.parts[partIdx]!;
  const partTransform = getPartTransform(docStore.document, part);
  const localOrigin = inverseTransformPointByPart(profile.origin, partTransform);
  const localNormal = inverseTransformNormalByPart(profile.normal, partTransform);
  const localDist = worldDistToLocal(
    profile.normal,
    distance,
    localNormal,
    partTransform.scale,
    partTransform.rotation,
  );
  const expectedMovedOrigin: Vec3 = {
    x: profile.origin.x + profile.normal.x * distance,
    y: profile.origin.y + profile.normal.y * distance,
    z: profile.origin.z + profile.normal.z * distance,
  };

  // ── 1. Direct in-place edit for Extrude parts (updates sketch or depth) ──
  if (isExtrudePart(part)) {
    const skNode = docStore.document.nodes[String(part.sketchNodeId)];
    const extNode = docStore.document.nodes[String(part.extrudeNodeId)];
    if (skNode?.op.type === "Sketch2D" && extNode?.op.type === "Extrude") {
      const sk = skNode.op;
      const ext = extNode.op;
      const extDepth = Math.hypot(ext.direction.x, ext.direction.y, ext.direction.z);
      const extDirNorm = normalize3(ext.direction);
      const skLocalNormal = normalize3(cross3(sk.x_dir, sk.y_dir));
      const twistDeg = ((ext.twist_angle ?? 0) * 180) / Math.PI;
      const scaleEnd = ext.scale_end ?? 1;
      const isStraight = Math.abs(twistDeg) < 0.01 && Math.abs(scaleEnd - 1) < 0.01;
      const localPlane: ArbitraryPlane = {
        type: "face",
        origin: { ...sk.origin },
        xDir: normalize3(sk.x_dir),
        yDir: normalize3(sk.y_dir),
        normal: skLocalNormal,
      };
      const dotCap = dot3(localNormal, extDirNorm);

      // Top cap of extrusion
      if (dotCap > 0.99) {
        const newDepth = extDepth + localDist;
        if (Math.abs(newDepth) < 0.05) {
          return { ok: false, reason: "Extrude depth cannot be zero" };
        }
        const baseFlip = dot3(extDirNorm, skLocalNormal) < 0;
        const flip = newDepth >= 0 ? baseFlip : !baseFlip;
        const ok = docStore.updateFeatureSketch(
          part.id,
          localPlane,
          sk.origin,
          sk.segments,
          { kind: "extrude", depth: Math.abs(newDepth), flip, twistDeg, scaleEnd },
          { space: "local" },
        );
        if (ok) {
          syncDependentParts(part.id);
          reselectMovedFace(part.id, expectedMovedOrigin, profile.normal);
          return { ok: true, newPartId: part.id };
        }
      }

      // Bottom cap (base sketch plane)
      if (dotCap < -0.99) {
        const newDepth = extDepth + localDist;
        if (Math.abs(newDepth) < 0.05) {
          return { ok: false, reason: "Extrude depth cannot be zero" };
        }
        const shiftedOrigin: Vec3 = {
          x: sk.origin.x + localNormal.x * localDist,
          y: sk.origin.y + localNormal.y * localDist,
          z: sk.origin.z + localNormal.z * localDist,
        };
        const shiftedPlane: ArbitraryPlane = { ...localPlane, origin: shiftedOrigin };
        const baseFlip = dot3(extDirNorm, skLocalNormal) < 0;
        const flip = newDepth >= 0 ? baseFlip : !baseFlip;
        const ok = docStore.updateFeatureSketch(
          part.id,
          shiftedPlane,
          shiftedOrigin,
          sk.segments,
          { kind: "extrude", depth: Math.abs(newDepth), flip, twistDeg, scaleEnd },
          { space: "local" },
        );
        if (ok) {
          syncDependentParts(part.id);
          reselectMovedFace(part.id, expectedMovedOrigin, profile.normal);
          return { ok: true, newPartId: part.id };
        }
      }

      // Side wall of a straight extrusion -> offset matching sketch edge(s) directly!
      if (isStraight && Math.abs(dotCap) < 0.05) {
        const localLoop3d = profile.loop3d.map((p) =>
          inverseTransformPointByPart(p, partTransform),
        );
        const nextSegments = offsetExtrudeSideFaceSegments(
          sk.segments,
          sk.x_dir,
          sk.y_dir,
          sk.origin,
          localOrigin,
          localNormal,
          localDist,
          localLoop3d,
        );
        if (nextSegments) {
          const flip = dot3(extDirNorm, skLocalNormal) < 0;
          const ok = docStore.updateFeatureSketch(
            part.id,
            localPlane,
            sk.origin,
            nextSegments,
            { kind: "extrude", depth: extDepth, flip, twistDeg, scaleEnd },
            { space: "local" },
          );
          if (ok) {
            const rawConstraints = docStore.getSketchConstraintsForPart(part.id);
            const { constraints: reconciled, changedIndices } =
              reconcileConstraintsWithDiff(nextSegments, rawConstraints);
            const refs = docStore.getSketchExternalRefsForPart(part.id);
            const dummyRefs = refs.map(() => ({
              type: "Line" as const,
              start: { x: 0, y: 0 },
              end: { x: 1, y: 0 },
            }));
            const refIndices = dummyRefs.map((_, i) => nextSegments.length + i);
            const partitioned = partitionSketchSegmentsAndRemap(
              [...nextSegments, ...dummyRefs],
              refIndices,
              reconciled,
            );
            clearOverriddenSketchBindings(part.sketchNodeId, changedIndices, rawConstraints);
            docStore.persistSketchConstraints(part.id, partitioned.remappedConstraints);
            syncDependentParts(part.id);
            reselectMovedFace(part.id, expectedMovedOrigin, profile.normal);
            return { ok: true, newPartId: part.id };
          }
        }
      }
    }
  }

  // ── 2. Direct in-place edit for Cube / Cylinder primitives ──
  if (isPrimitivePart(part) && part.kind === "cube") {
    const cubeNode = docStore.document.nodes[String(part.primitiveNodeId)];
    if (cubeNode?.op.type === "Cube") {
      const { size } = cubeNode.op;
      let axis: "x" | "y" | "z" | null = null;
      let sign = 1;
      if (Math.abs(localNormal.x) > 0.99) {
        axis = "x";
        sign = localNormal.x > 0 ? 1 : -1;
      } else if (Math.abs(localNormal.y) > 0.99) {
        axis = "y";
        sign = localNormal.y > 0 ? 1 : -1;
      } else if (Math.abs(localNormal.z) > 0.99) {
        axis = "z";
        sign = localNormal.z > 0 ? 1 : -1;
      }
      if (axis) {
        const newSize = size[axis] + localDist;
        if (newSize < 0.05) {
          return { ok: false, reason: "Dimension cannot shrink below 0.05 mm" };
        }
        docStore.setFeatureParam(part.id, `size_${axis}`, f64(newSize));
        if (sign < 0) {
          const t = partTransform.translation;
          void useDocumentStore.getState().setTranslation(part.id, {
            x: t.x + profile.normal.x * distance,
            y: t.y + profile.normal.y * distance,
            z: t.z + profile.normal.z * distance,
          });
        }
        reselectMovedFace(part.id, expectedMovedOrigin, profile.normal);
        syncDependentParts(part.id);
        return { ok: true, newPartId: part.id };
      }
    }
  }

  if (isPrimitivePart(part) && part.kind === "cylinder") {
    const cylNode = docStore.document.nodes[String(part.primitiveNodeId)];
    if (cylNode?.op.type === "Cylinder" && Math.abs(localNormal.z) > 0.99) {
      const newHeight = cylNode.op.height + localDist;
      if (newHeight < 0.05) {
        return { ok: false, reason: "Height cannot shrink below 0.05 mm" };
      }
      docStore.setFeatureParam(part.id, "height", f64(newHeight));
      if (localNormal.z < 0) {
        const t = partTransform.translation;
        void useDocumentStore.getState().setTranslation(part.id, {
          x: t.x + profile.normal.x * distance,
          y: t.y + profile.normal.y * distance,
          z: t.z + profile.normal.z * distance,
        });
      }
      reselectMovedFace(part.id, expectedMovedOrigin, profile.normal);
      syncDependentParts(part.id);
      return { ok: true, newPartId: part.id };
    }
  }

  // ── 3. Fallback for Boolean / complex solids: Extrude + Union/Difference ──
  const docRoots = docStore.document.roots;
  const rootEntry = docRoots.find((r) => r.root === part.translateNodeId);
  const materialKey = rootEntry?.material;

  const isPull = distance > 0;
  const absDist = Math.abs(distance);
  const sign = isPull ? 1 : -1;
  const startOrigin: Vec3 = {
    x: profile.origin.x - sign * profile.normal.x * PUSH_PULL_OVERLAP_EPS,
    y: profile.origin.y - sign * profile.normal.y * PUSH_PULL_OVERLAP_EPS,
    z: profile.origin.z - sign * profile.normal.z * PUSH_PULL_OVERLAP_EPS,
  };
  const extrudeLen = absDist + PUSH_PULL_OVERLAP_EPS;
  const direction: Vec3 = {
    x: sign * profile.normal.x * extrudeLen,
    y: sign * profile.normal.y * extrudeLen,
    z: sign * profile.normal.z * extrudeLen,
  };

  const toolPartId = docStore.addExtrude(
    profile.plane,
    startOrigin,
    profile.segments,
    direction,
  );
  if (!toolPartId) {
    return { ok: false, reason: "Failed to extrude face boundary" };
  }

  const newPartId = useDocumentStore
    .getState()
    .applyBoolean(isPull ? "union" : "difference", partId, toolPartId);
  if (!newPartId) {
    useDocumentStore.getState().removePart(toolPartId);
    return { ok: false, reason: "Boolean operation failed" };
  }

  if (materialKey && materialKey !== "default") {
    void useDocumentStore.getState().setPartMaterial(newPartId, materialKey);
  }
  useUiStore.getState().select(newPartId);

  return { ok: true, newPartId };
}
