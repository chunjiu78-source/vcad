import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { extractEdgePositionsSync, extractEdgesAsync } from "../lib/edges-worker-pool";

describe("edges-worker-pool", () => {
  it("extracts dihedral feature edges for a box mesh and cancels cleanly when aborted", async () => {
    const box = new THREE.BoxGeometry(10, 10, 10);
    const nonIndexed = box.index ? box : box.toNonIndexed();
    const positions = new Float32Array(nonIndexed.getAttribute("position").array as ArrayLike<number>);
    const indices = nonIndexed.index
      ? new Uint32Array(nonIndexed.index.array as ArrayLike<number>)
      : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);

    const syncEdges = extractEdgePositionsSync(positions, indices, 15);
    // A box has 12 outer edges -> 24 vertices -> 72 floats
    expect(syncEdges.length).toBe(72);

    const asyncEdges = await extractEdgesAsync(positions, indices, 15);
    expect(asyncEdges.length).toBe(72);

    const controller = new AbortController();
    controller.abort();
    const aborted = await extractEdgesAsync(positions, indices, 15, controller.signal);
    expect(aborted.length).toBe(0);

    box.dispose();
    if (nonIndexed !== box) nonIndexed.dispose();
  });
});
