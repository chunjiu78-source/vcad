import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import * as THREE from "three";

vi.mock("@react-three/fiber", () => ({
  useThree: (selector: (s: unknown) => unknown) =>
    selector({
      camera: new THREE.PerspectiveCamera(),
      size: { width: 800, height: 600 },
      invalidate: vi.fn(),
    }),
}));

vi.mock("@react-three/drei", () => ({
  Line: () => null,
  Html: () => null,
  Outlines: () => null,
}));

vi.mock("@/lib/edges-worker-pool", () => ({
  extractEdgesAsync: vi.fn(async () => new Float32Array([0, 0, 0, 1, 0, 0])),
}));

import { useExtractedEdges } from "@/components/SceneMesh";
import { extractEdgesAsync } from "@/lib/edges-worker-pool";

function HookHarness({
  geoRef,
  geoReady,
  enabled,
  mesh,
  invalidate,
  onResult,
}: {
  geoRef: React.RefObject<THREE.BufferGeometry | null>;
  geoReady: boolean;
  enabled: boolean;
  mesh: { positions: Float32Array; indices: Uint32Array };
  invalidate: () => void;
  onResult: (edges: Float32Array | null) => void;
}) {
  const edges = useExtractedEdges(geoRef, geoReady, enabled, mesh, invalidate);
  onResult(edges);
  return null;
}

describe("useExtractedEdges stability", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("extracts feature edges once per mesh and caches across selection toggles", async () => {
    const geo = new THREE.BoxGeometry(10, 10, 10);
    const mesh = {
      positions: new Float32Array(geo.getAttribute("position").array as ArrayLike<number>),
      indices: new Uint32Array(geo.index!.array as ArrayLike<number>),
    };
    const geoRef = { current: geo };
    const invalidate = vi.fn();
    let renderCount = 0;
    let latestEdges: Float32Array | null = null;

    const { rerender } = render(
      <HookHarness
        geoRef={geoRef}
        geoReady={true}
        enabled={true}
        mesh={mesh}
        invalidate={invalidate}
        onResult={(e) => {
          renderCount++;
          latestEdges = e;
        }}
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(extractEdgesAsync).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(latestEdges).toHaveLength(6);
    expect(renderCount).toBeLessThanOrEqual(3);

    rerender(
      <HookHarness
        geoRef={geoRef}
        geoReady={true}
        enabled={false}
        mesh={mesh}
        invalidate={invalidate}
        onResult={(e) => {
          renderCount++;
          latestEdges = e;
        }}
      />,
    );
    rerender(
      <HookHarness
        geoRef={geoRef}
        geoReady={true}
        enabled={true}
        mesh={mesh}
        invalidate={invalidate}
        onResult={(e) => {
          renderCount++;
          latestEdges = e;
        }}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(extractEdgesAsync).toHaveBeenCalledTimes(1);
    geo.dispose();
  });
});
