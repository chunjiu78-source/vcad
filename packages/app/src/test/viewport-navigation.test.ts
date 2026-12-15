import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as THREE from "three";
import { MeshBVH, acceleratedRaycast, type MeshBVHOptions } from "three-mesh-bvh";
import type { TriangleMesh } from "@vcad/engine";
import {
  isCameraNavigating,
  setCameraOrbitActive,
  setPointerCameraActive,
  setCameraAnimationActive,
  markCameraWheelActive,
  resetCameraNavigationState,
} from "../lib/viewport-drag";
import {
  findCoplanarTriangles,
  buildFaceHighlightGeometry,
} from "../lib/sub-feature-geometry";

describe("camera navigation guards", () => {
  beforeEach(() => {
    resetCameraNavigationState();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetCameraNavigationState();
  });

  it("tracks orbit, pointer camera button, and programmatic animation synchronously", () => {
    expect(isCameraNavigating()).toBe(false);

    setPointerCameraActive(true);
    expect(isCameraNavigating()).toBe(true);
    setPointerCameraActive(false);
    expect(isCameraNavigating()).toBe(false);

    setCameraOrbitActive(true);
    expect(isCameraNavigating()).toBe(true);
    setCameraOrbitActive(false);
    expect(isCameraNavigating()).toBe(false);

    setCameraAnimationActive(true);
    expect(isCameraNavigating()).toBe(true);
    setCameraAnimationActive(false);
    expect(isCameraNavigating()).toBe(false);
  });

  it("holds wheel camera navigation active across rapid scroll events and clears after cooldown", () => {
    vi.useFakeTimers();
    markCameraWheelActive(150);
    expect(isCameraNavigating()).toBe(true);

    vi.advanceTimersByTime(100);
    expect(isCameraNavigating()).toBe(true);

    markCameraWheelActive(150);
    vi.advanceTimersByTime(100);
    expect(isCameraNavigating()).toBe(true);

    vi.advanceTimersByTime(60);
    expect(isCameraNavigating()).toBe(false);
  });
});

describe("coplanar face highlight caching & indirect BVH", () => {
  it("reuses the same coplanar triangle array across triangles on the same plane", () => {
    // 2 coplanar triangles on Z=0 plus 1 perpendicular triangle on Y=0
    const mesh: TriangleMesh = {
      positions: new Float32Array([
        0, 0, 0,
        10, 0, 0,
        10, 10, 0,
        0, 10, 0,
        0, 0, 10,
      ]),
      indices: new Uint32Array([
        0, 1, 2,
        0, 2, 3,
        0, 1, 4,
      ]),
    };

    const first = findCoplanarTriangles(mesh, 0);
    const second = findCoplanarTriangles(mesh, 1);
    expect(first).toEqual([0, 1]);
    expect(second).toBe(first);

    const side = findCoplanarTriangles(mesh, 2);
    expect(side).toEqual([2]);

    const geo = buildFaceHighlightGeometry(mesh, first);
    expect(geo.getAttribute("position").count).toBe(6);
    geo.dispose();
  });

  it("keeps kernel triangle faceIndex alignment when MeshBVH uses indirect: true", () => {
    const box = new THREE.BoxGeometry(10, 10, 10, 4, 4, 4);
    const origIndex = new Uint32Array(box.getIndex()!.array);
    box.boundsTree = new MeshBVH(box, {
      indirect: true,
      maxLeafTris: 10,
    } as MeshBVHOptions & { indirect: boolean });

    // Index buffer must stay untouched so faceIndex matches TriangleMesh.indices
    expect(Array.from(box.getIndex()!.array)).toEqual(Array.from(origIndex));

    const mesh = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
    mesh.updateMatrixWorld();
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0.7, 0.7, 20),
      new THREE.Vector3(0, 0, -1),
    );
    raycaster.firstHitOnly = true;
    const hits: THREE.Intersection[] = [];
    acceleratedRaycast.call(mesh, raycaster, hits);

    expect(hits.length).toBe(1);
    const faceIndex = hits[0]!.faceIndex!;
    const a = origIndex[faceIndex * 3]!;
    const pos = box.getAttribute("position");
    expect(pos.getZ(a)).toBeCloseTo(5, 4);

    box.dispose();
  });
});
