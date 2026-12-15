/**
 * Geometry helpers for sub-feature highlights.
 *
 * Pulls all-triangles-coplanar-with-this-one out of `SceneMesh` so the new
 * `SelectionOverlay` can render face highlights using the same math the
 * sketch-mode face hover uses.
 *
 * Edge / vertex helpers translate `edgeId`/`vertexId` (from
 * `pickSubFeature`) back into the actual mesh positions to draw.
 */

import * as THREE from "three";
import type { TriangleMesh } from "@vcad/engine";
import { decodeEdgeId } from "./sub-feature-picking";

/** Tolerance for treating two normals as parallel and two coplanar
 *  triangles as on the same plane. */
const NORMAL_TOLERANCE = 0.01;
const NORMAL_COS_TOL_SQ = (1 - NORMAL_TOLERANCE) * (1 - NORMAL_TOLERANCE);
const PLANE_TOLERANCE = 0.01;
const MAX_CACHED_COPLANAR_TRIS = 4096;

/** Per-mesh cache mapping triangle index → shared coplanar triangle array.
 *  Lets hover highlights reuse the exact same array/geometry across adjacent
 *  triangles of the same planar face in O(1). */
const coplanarCache = new WeakMap<TriangleMesh, Map<number, number[]>>();

/** Find every triangle index that lies on the same infinite plane as the
 *  reference triangle. Used to expand a single triangle hit into the full
 *  face's highlight. */
export function findCoplanarTriangles(
  mesh: TriangleMesh,
  refTriIndex: number,
): number[] {
  const indices = mesh.indices;
  const positions = mesh.positions;
  const triCount = indices.length / 3;
  if (refTriIndex < 0 || refTriIndex >= triCount) return [];

  let meshCache = coplanarCache.get(mesh);
  const cached = meshCache?.get(refTriIndex);
  if (cached) return cached;

  const ri0 = indices[refTriIndex * 3]!;
  const ri1 = indices[refTriIndex * 3 + 1]!;
  const ri2 = indices[refTriIndex * 3 + 2]!;
  const r0x = positions[ri0 * 3]!;
  const r0y = positions[ri0 * 3 + 1]!;
  const r0z = positions[ri0 * 3 + 2]!;
  const re1x = positions[ri1 * 3]! - r0x;
  const re1y = positions[ri1 * 3 + 1]! - r0y;
  const re1z = positions[ri1 * 3 + 2]! - r0z;
  const re2x = positions[ri2 * 3]! - r0x;
  const re2y = positions[ri2 * 3 + 1]! - r0y;
  const re2z = positions[ri2 * 3 + 2]! - r0z;
  let rnx = re1y * re2z - re1z * re2y;
  let rny = re1z * re2x - re1x * re2z;
  let rnz = re1x * re2y - re1y * re2x;
  const rLenSq = rnx * rnx + rny * rny + rnz * rnz;
  if (rLenSq <= 1e-24) return [];
  const invRLen = 1 / Math.sqrt(rLenSq);
  rnx *= invRLen;
  rny *= invRLen;
  rnz *= invRLen;
  const refOffset = rnx * r0x + rny * r0y + rnz * r0z;

  const out: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3]!;
    const i1 = indices[t * 3 + 1]!;
    const i2 = indices[t * 3 + 2]!;
    const v0x = positions[i0 * 3]!;
    const v0y = positions[i0 * 3 + 1]!;
    const v0z = positions[i0 * 3 + 2]!;
    const e1x = positions[i1 * 3]! - v0x;
    const e1y = positions[i1 * 3 + 1]! - v0y;
    const e1z = positions[i1 * 3 + 2]! - v0z;
    const e2x = positions[i2 * 3]! - v0x;
    const e2y = positions[i2 * 3 + 1]! - v0y;
    const e2z = positions[i2 * 3 + 2]! - v0z;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const dot = nx * rnx + ny * rny + nz * rnz;
    if (dot <= 0) continue;
    const lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq <= 1e-24 || dot * dot < NORMAL_COS_TOL_SQ * lenSq) continue;
    if (Math.abs(rnx * v0x + rny * v0y + rnz * v0z - refOffset) > PLANE_TOLERANCE) {
      continue;
    }
    out.push(t);
  }

  if (!meshCache) {
    meshCache = new Map();
    coplanarCache.set(mesh, meshCache);
  }
  if (meshCache.size + out.length > MAX_CACHED_COPLANAR_TRIS) {
    meshCache.clear();
  }
  if (out.length <= MAX_CACHED_COPLANAR_TRIS) {
    for (const t of out) {
      meshCache.set(t, out);
    }
  }
  return out;
}

/** Build a geometry covering only the given triangle indices. Caller owns
 *  disposal of the returned geometry. */
export function buildFaceHighlightGeometry(
  mesh: TriangleMesh,
  triangleIndices: number[],
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const buf = new Float32Array(triangleIndices.length * 9);
  const { indices, positions } = mesh;
  let ptr = 0;
  for (let k = 0; k < triangleIndices.length; k++) {
    const t = triangleIndices[k]!;
    const i0 = indices[t * 3]! * 3;
    const i1 = indices[t * 3 + 1]! * 3;
    const i2 = indices[t * 3 + 2]! * 3;
    buf[ptr++] = positions[i0]!;
    buf[ptr++] = positions[i0 + 1]!;
    buf[ptr++] = positions[i0 + 2]!;
    buf[ptr++] = positions[i1]!;
    buf[ptr++] = positions[i1 + 1]!;
    buf[ptr++] = positions[i1 + 2]!;
    buf[ptr++] = positions[i2]!;
    buf[ptr++] = positions[i2 + 1]!;
    buf[ptr++] = positions[i2 + 2]!;
  }
  geo.setAttribute("position", new THREE.BufferAttribute(buf, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Get a vertex's kernel-space position from a mesh by index. */
export function getVertex(mesh: TriangleMesh, vertexIndex: number): THREE.Vector3 {
  const i = vertexIndex * 3;
  return new THREE.Vector3(
    mesh.positions[i] ?? 0,
    mesh.positions[i + 1] ?? 0,
    mesh.positions[i + 2] ?? 0,
  );
}

/** Decode an edgeId into its two endpoint positions. */
export function getEdgeEndpoints(
  mesh: TriangleMesh,
  edgeId: number,
): { a: THREE.Vector3; b: THREE.Vector3 } {
  const vertexCount = mesh.positions.length / 3;
  const { a, b } = decodeEdgeId(edgeId, vertexCount);
  return { a: getVertex(mesh, a), b: getVertex(mesh, b) };
}
