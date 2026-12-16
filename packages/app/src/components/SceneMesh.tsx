import { memo, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useState, type RefObject } from "react";
import * as THREE from "three";
import { Line, Html, Outlines } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { MeshBVH, acceleratedRaycast, type MeshBVHOptions } from "three-mesh-bvh";
import type { TriangleMesh, PartInfo, FaceInfo } from "@vcad/core";
import {
  useUiStore,
  useDocumentStore,
  useSketchStore,
  computePlaneFromFace,
  CONSTRAINT_SPECS,
  isConstraintSelectionReady,
  splitSelectedSegmentsByKind,
  isPcbBoardPart,
  isStitchPart,
  isEmbroideryPatternPart,
} from "@vcad/core";
import { extractEdgesAsync } from "@/lib/edges-worker-pool";
import { useElectronicsStore } from "@/stores/electronics-store";
import { useEmbroideryStore } from "@/stores/embroidery-store";
import type { ThreeEvent } from "@react-three/fiber";
import type { Transform3D } from "@vcad/ir";
import { getMaterialByKey } from "@/data/materials";
import { viewportWasDrag, isCameraNavigating } from "@/lib/viewport-drag";
import {
  hasProceduralShader,
  getProceduralShaderForMaterial,
} from "@/shaders";
import { useDebugOverlayStore } from "@/stores/debug-overlay-store";
import { inspectTriangleFromMesh as runInspectTriangle } from "./TriangleInspector";
import { pickSubFeature } from "@/lib/sub-feature-picking";
import {
  findCoplanarTriangles,
  buildFaceHighlightGeometry,
  getEdgeEndpoints,
  getVertex,
} from "@/lib/sub-feature-geometry";
import {
  buildSketchFaceAttachment,
  buildSketchExternalRef,
  projectWorldPointToSketch2D,
  projectFaceOntoSketchLine,
} from "@/lib/associative-sync";
import { extractPlanarFaceProfile } from "@/lib/face-push-pull";
import { useAnalyzeStore } from "@/stores/analyze-store";

// Selection reads as brand-orange feature-edge lines (same design as the
// native app): every silhouette, hole rim, and rib edge lights up exactly on
// the geometry, and the part material is never touched. Hover = thinner +
// dimmer burnt orange.
const SELECTION_EDGE_COLOR = new THREE.Color(1.0, 0.45, 0.1); // brand orange
const HOVER_EDGE_COLOR = new THREE.Color(0.62, 0.32, 0.1); // dim hover
const FACE_HIGHLIGHT_COLOR = new THREE.Color(0x00d4ff); // cyan for face selection

const DEG2RAD = Math.PI / 180;
const PLACEHOLDER_LINE_POINTS: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
];
const MAX_FAT_EDGE_SEGMENTS = 40_000;
const MAX_OUTLINES_TRIS = 120_000;
const MIN_BVH_TRIS = 32;
const MAX_EXACT_OUTLINES_TRIS = 10_000;

/**
 * Build an indirect MeshBVH on geometries large enough to benefit from
 * O(log N) raycasting. Uses `indirect: true` so `geometry.index` keeps kernel
 * triangle order and `e.faceIndex` aligns with `TriangleMesh.indices`.
 */
function buildGeometryBoundsTree(geo: THREE.BufferGeometry) {
  const index = geo.getIndex();
  const pos = geo.getAttribute("position");
  if (!index || !pos || index.count < MIN_BVH_TRIS * 3 || pos.count < 3) {
    geo.boundsTree = undefined;
    return;
  }
  geo.boundsTree = new MeshBVH(geo, {
    indirect: true,
    maxLeafTris: 10,
  } as MeshBVHOptions & { indirect: boolean });
}

/**
 * Attach a synchronous BVH-accelerated raycast wrapper that immediately bails
 * out during camera rotation/pan/zoom or while ghosted, avoiding React
 * effect latency on pointer-down / wheel / orbit start.
 */
function useMeshRaycast(
  meshRef: RefObject<THREE.Mesh | null>,
  ghosted: boolean,
) {
  const ghostedRef = useRef(ghosted);
  ghostedRef.current = ghosted;

  useEffect(() => {
    const m = meshRef.current;
    if (!m) return;
    const baseRaycast = m.raycast;

    m.raycast = function sceneMeshRaycast(
      this: THREE.Mesh,
      raycaster: THREE.Raycaster,
      intersects: THREE.Intersection[],
    ) {
      if (ghostedRef.current || isCameraNavigating()) return;
      if (this.geometry.boundsTree) {
        const prevFirstHitOnly = raycaster.firstHitOnly;
        raycaster.firstHitOnly = true;
        try {
          acceleratedRaycast.call(this, raycaster, intersects);
        } finally {
          raycaster.firstHitOnly = prevFirstHitOnly;
        }
        return;
      }
      baseRaycast.call(this, raycaster, intersects);
    };

    return () => {
      m.raycast = baseRaycast;
    };
  }, [meshRef]);
}

/**
 * Lazily extract dihedral feature edges (>15 deg) in the background Web Worker
 * pool only when wireframe or selection/hover highlights actually need them.
 */
export function useExtractedEdges(
  geoRef: RefObject<THREE.BufferGeometry | null>,
  geoReady: boolean,
  enabled: boolean,
  mesh: TriangleMesh,
  invalidate: () => void,
): Float32Array | null {
  const [cached, setCached] = useState<{
    mesh: TriangleMesh;
    positions: Float32Array;
  } | null>(null);

  const edgePositions = cached && cached.mesh === mesh ? cached.positions : null;

  useEffect(() => {
    if (!geoReady || !enabled || edgePositions !== null) return;
    const geo = geoRef.current;
    if (!geo) return;
    const posAttr = geo.getAttribute("position");
    const idxAttr = geo.getIndex();
    if (!posAttr || !idxAttr) return;

    const controller = new AbortController();
    extractEdgesAsync(
      posAttr.array as Float32Array,
      idxAttr.array as Uint32Array,
      15,
      controller.signal,
    )
      .then((positions) => {
        if (controller.signal.aborted) return;
        setCached({ mesh, positions });
        invalidate();
      })
      .catch(() => {
        // Fallback already handled inside extractEdgesAsync; ignore aborted/worker races.
      });

    return () => {
      controller.abort();
    };
  }, [geoReady, enabled, edgePositions, mesh, geoRef, invalidate]);

  return edgePositions;
}

/**
 * Renders pre-extracted feature edges without recomputing `EdgesGeometry` on
 * the main thread; falls back from fat `Line2` to lightweight `lineSegments`
 * above `MAX_FAT_EDGE_SEGMENTS` so dense sweeps stay responsive.
 */
function ExtractedEdgesOverlay({
  edgePositions,
  color,
  lineWidth = 1,
  renderOrder,
}: {
  edgePositions: Float32Array;
  color: THREE.Color | string;
  lineWidth?: number;
  renderOrder?: number;
}) {
  const lineRef = useRef<unknown>(null);
  const segGeoRef = useRef<THREE.BufferGeometry>(null);
  const segmentCount = Math.floor(edgePositions.length / 6);
  const useFatLines = segmentCount > 0 && segmentCount <= MAX_FAT_EDGE_SEGMENTS;

  useLayoutEffect(() => {
    if (!useFatLines) return;
    const line = lineRef.current as {
      geometry?: {
        setPositions: (p: Float32Array) => void;
        attributes?: {
          instanceStart?: { needsUpdate: boolean };
          instanceEnd?: { needsUpdate: boolean };
        };
      };
      computeLineDistances?: () => void;
    } | null;
    if (!line?.geometry) return;
    line.geometry.setPositions(edgePositions);
    if (line.geometry.attributes?.instanceStart) {
      line.geometry.attributes.instanceStart.needsUpdate = true;
    }
    if (line.geometry.attributes?.instanceEnd) {
      line.geometry.attributes.instanceEnd.needsUpdate = true;
    }
    line.computeLineDistances?.();
  }, [edgePositions, useFatLines]);

  useLayoutEffect(() => {
    if (useFatLines) return;
    const geo = segGeoRef.current;
    if (!geo) return;
    geo.setAttribute("position", new THREE.BufferAttribute(edgePositions, 3));
    geo.computeBoundingSphere();
    return () => {
      geo.dispose();
    };
  }, [edgePositions, useFatLines]);

  if (segmentCount === 0) return null;

  if (useFatLines) {
    return (
      <Line
        ref={lineRef as never}
        segments
        points={PLACEHOLDER_LINE_POINTS}
        color={color}
        lineWidth={lineWidth}
        renderOrder={renderOrder}
        raycast={() => null}
      />
    );
  }

  return (
    <lineSegments renderOrder={renderOrder} raycast={() => null}>
      <bufferGeometry ref={segGeoRef} />
      <lineBasicMaterial color={color} />
    </lineSegments>
  );
}

interface PbrMaterialProps {
  color?: THREE.Color;
  vertexColors?: boolean;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
  metalness: number;
  roughness: number;
  envMapIntensity?: number;
  side?: THREE.Side;
  transmission?: number;
  ior?: number;
  thickness?: number;
  attenuationDistance?: number;
  attenuationColor?: [number, number, number];
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** Ghosting overrides (used when another part has edit focus). */
  transparent?: boolean;
  opacity?: number;
  depthWrite?: boolean;
}

/**
 * Renders `<meshPhysicalMaterial>` when transmission is set so the part shows
 * up as glass / translucent plastic; otherwise emits the cheaper
 * `<meshStandardMaterial>`. Both share the same prop surface for the standard
 * PBR fields.
 */
function PbrMaterial({
  color,
  vertexColors,
  emissive,
  emissiveIntensity,
  metalness,
  roughness,
  envMapIntensity = 1.0,
  side = THREE.DoubleSide,
  transmission,
  ior,
  thickness,
  attenuationDistance,
  attenuationColor,
  clearcoat,
  clearcoatRoughness,
  transparent,
  opacity,
  depthWrite,
}: PbrMaterialProps) {
  const usePhysical =
    (transmission !== undefined && transmission > 0) ||
    (clearcoat !== undefined && clearcoat > 0);

  if (usePhysical) {
    const attColor = attenuationColor
      ? new THREE.Color(attenuationColor[0], attenuationColor[1], attenuationColor[2])
      : undefined;
    return (
      <meshPhysicalMaterial
        color={color}
        vertexColors={vertexColors}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        metalness={metalness}
        roughness={roughness}
        envMapIntensity={envMapIntensity}
        flatShading={false}
        side={side}
        transmission={transmission ?? 0}
        ior={ior ?? 1.5}
        thickness={thickness ?? 0.5}
        // Three.js treats Infinity as "no absorption", which is the right
        // default when the user hasn't dialed in a tinted glass.
        attenuationDistance={attenuationDistance ?? Infinity}
        attenuationColor={attColor}
        clearcoat={clearcoat ?? 0}
        clearcoatRoughness={clearcoatRoughness ?? 0}
        transparent={transparent || (transmission ?? 0) > 0}
        opacity={opacity ?? 1}
        depthWrite={depthWrite ?? true}
      />
    );
  }

  return (
    <meshStandardMaterial
      color={color}
      vertexColors={vertexColors}
      emissive={emissive}
      emissiveIntensity={emissiveIntensity}
      metalness={metalness}
      roughness={roughness}
      envMapIntensity={envMapIntensity}
      flatShading={false}
      side={side}
      transparent={transparent}
      opacity={opacity ?? 1}
      depthWrite={depthWrite ?? true}
    />
  );
}

interface SceneMeshProps {
  partInfo: PartInfo;
  mesh: TriangleMesh;
  materialKey: string;
  selected: boolean;
  transform?: Transform3D;
  /** Override ID used for selection (e.g., instance ID instead of part ID) */
  selectionId?: string;
  /** Dim + make non-interactive while another part (e.g. a focused PCB) is
   *  being edited, so the user can see and route against this geometry as
   *  context without selecting it. */
  ghosted?: boolean;
}

/** Compute face info from a raycast hit.
 *
 * Walks the mesh once to collect all triangles coplanar with the hit
 * triangle, returning the true face centroid (average of unique vertices)
 * and the list of unique vertices on the face. Both are in kernel (Z-up)
 * coordinates, matching the buffer positions — the raycast `hitPoint`
 * passed in by R3F is in world (Y-up) space and is intentionally ignored.
 */
function computeFaceInfo(
  mesh: TriangleMesh,
  faceIndex: number,
  partId: string,
): FaceInfo {
  const i0 = mesh.indices[faceIndex * 3]!;
  const i1 = mesh.indices[faceIndex * 3 + 1]!;
  const i2 = mesh.indices[faceIndex * 3 + 2]!;
  const v0 = new THREE.Vector3(
    mesh.positions[i0 * 3]!,
    mesh.positions[i0 * 3 + 1]!,
    mesh.positions[i0 * 3 + 2]!,
  );
  const v1 = new THREE.Vector3(
    mesh.positions[i1 * 3]!,
    mesh.positions[i1 * 3 + 1]!,
    mesh.positions[i1 * 3 + 2]!,
  );
  const v2 = new THREE.Vector3(
    mesh.positions[i2 * 3]!,
    mesh.positions[i2 * 3 + 1]!,
    mesh.positions[i2 * 3 + 2]!,
  );
  const refNormal = v1.sub(v0).cross(v2.sub(v0)).normalize();

  // Reuse the cached coplanar-triangle finder so hovering across triangles of
  // the same face stays O(1).
  const coplanarTris = findCoplanarTriangles(mesh, faceIndex);
  const vertexMap = new Map<string, { x: number; y: number; z: number }>();
  for (const t of coplanarTris) {
    for (let corner = 0; corner < 3; corner++) {
      const idx = mesh.indices[t * 3 + corner]! * 3;
      const x = mesh.positions[idx]!;
      const y = mesh.positions[idx + 1]!;
      const z = mesh.positions[idx + 2]!;
      const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
      if (!vertexMap.has(key)) {
        vertexMap.set(key, { x, y, z });
      }
    }
  }

  const vertices = Array.from(vertexMap.values());
  // True face centroid: average of unique vertices, in kernel coords.
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const v of vertices) {
    cx += v.x;
    cy += v.y;
    cz += v.z;
  }
  const n = Math.max(vertices.length, 1);
  const centroid = { x: cx / n, y: cy / n, z: cz / n };

  return {
    partId,
    faceIndex,
    normal: { x: refNormal.x, y: refNormal.y, z: refNormal.z },
    centroid,
    vertices,
  };
}

/**
 * Simplified mesh component for imported files (STL/STEP) that don't have PartInfo.
 * No selection/hover/rename UI - just renders the mesh with material and wireframe toggle.
 */
interface ImportedMeshProps {
  mesh: TriangleMesh;
  materialKey: string;
}

export function ImportedMesh({ mesh, materialKey }: ImportedMeshProps) {
  const geoRef = useRef<THREE.BufferGeometry>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const [geoReady, setGeoReady] = useState(false);
  const showWireframe = useUiStore((s) => s.showWireframe);
  const invalidate = useThree((s) => s.invalidate);
  const materials = useDocumentStore((s) => s.document.materials);
  const importedEdgePositions = useExtractedEdges(
    geoRef,
    geoReady,
    showWireframe,
    mesh,
    invalidate,
  );

  // Resolve material from document, falling back to the preset library.
  const materialDef = useMemo(() => {
    if (materials[materialKey]) return materials[materialKey];
    const preset = getMaterialByKey(materialKey);
    if (preset) {
      return {
        name: preset.name,
        color: preset.color,
        metallic: preset.metallic,
        roughness: preset.roughness,
        transmission: preset.transmission,
        ior: preset.ior,
        thickness: preset.thickness,
        attenuationDistance: preset.attenuationDistance,
        attenuationColor: preset.attenuationColor,
        clearcoat: preset.clearcoat,
        clearcoatRoughness: preset.clearcoatRoughness,
      };
    }
    return null;
  }, [materials, materialKey]);

  const materialColor = useMemo(() => {
    if (materialDef) {
      return new THREE.Color(
        materialDef.color[0],
        materialDef.color[1],
        materialDef.color[2],
      );
    }
    return new THREE.Color(0.55, 0.55, 0.55);
  }, [materialDef]);

  useEffect(() => {
    return () => {
      const geo = geoRef.current;
      if (geo) {
        geo.boundsTree = undefined;
        geo.dispose();
      }
    };
  }, []);

  useEffect(() => {
    setGeoReady(false);
    const geo = geoRef.current;
    if (!geo) return;

    // Imported meshes arrive without kernel-emitted normals. Route them
    // through the WASM render-bake pipeline so the attribute layout is
    // identical to everything else the renderer consumes — no three.js-only
    // `toCreasedNormals` dependency, no fallback path that silently
    // disagrees with the primary render pipeline.
    let disposed = false;
    (async () => {
      const { getKernelWasmSync } = await import("@vcad/engine");
      const kernel = getKernelWasmSync() as unknown as {
        renderBakeMesh?: (inputJson: string) => string;
      } | null;
      if (disposed) return;

      const positions = new Float32Array(mesh.positions);
      const indices = new Uint32Array(mesh.indices);
      let bakedPositions: Float32Array;
      let bakedIndices: Uint32Array;
      let bakedNormals: Float32Array;

      if (kernel?.renderBakeMesh) {
        const out = JSON.parse(
          kernel.renderBakeMesh(
            JSON.stringify({
              positions: Array.from(positions),
              indices: Array.from(indices),
            }),
          ),
        ) as { positions: number[]; indices: number[]; normals: number[] };
        bakedPositions = new Float32Array(out.positions);
        bakedIndices = new Uint32Array(out.indices);
        bakedNormals = new Float32Array(out.normals);
      } else {
        // Kernel WASM not booted yet — fall back to bare positions.
        // The consumer will retriangulate next effect tick.
        bakedPositions = positions;
        bakedIndices = indices;
        bakedNormals = new Float32Array(0);
      }

      const posAttr = new THREE.BufferAttribute(bakedPositions, 3);
      posAttr.needsUpdate = true;
      geo.setAttribute("position", posAttr);
      const idxAttr = new THREE.BufferAttribute(bakedIndices, 1);
      idxAttr.needsUpdate = true;
      geo.setIndex(idxAttr);
      if (bakedNormals.length === bakedPositions.length) {
        const normAttr = new THREE.BufferAttribute(bakedNormals, 3);
        normAttr.needsUpdate = true;
        geo.setAttribute("normal", normAttr);
      } else {
        geo.computeVertexNormals();
      }
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      buildGeometryBoundsTree(geo);
      setGeoReady(true);
      // Imperative buffer write under demand frameloop — kick a frame so the
      // imported mesh actually paints (see SceneMesh for the full rationale).
      invalidate();
    })();

    return () => {
      disposed = true;
      geo.boundsTree = undefined;
    };
  }, [mesh, invalidate]);

  useMeshRaycast(meshRef, false);

  return (
    <mesh ref={meshRef} castShadow receiveShadow>
      <bufferGeometry ref={geoRef} />
      <PbrMaterial
        color={materialColor}
        metalness={materialDef?.metallic ?? 0.0}
        roughness={materialDef?.roughness ?? 0.7}
        transmission={materialDef?.transmission}
        ior={materialDef?.ior}
        thickness={materialDef?.thickness}
        attenuationDistance={materialDef?.attenuationDistance}
        attenuationColor={materialDef?.attenuationColor}
        clearcoat={materialDef?.clearcoat}
        clearcoatRoughness={materialDef?.clearcoatRoughness}
      />
      {showWireframe && geoReady && importedEdgePositions && importedEdgePositions.length > 0 && (
        <ExtractedEdgesOverlay edgePositions={importedEdgePositions} color="#666" />
      )}
    </mesh>
  );
}

export const SceneMesh = memo(function SceneMesh({
  partInfo,
  mesh,
  materialKey,
  selected,
  transform,
  selectionId,
  ghosted = false,
}: SceneMeshProps) {
  const geoRef = useRef<THREE.BufferGeometry>(null);
  const meshRef = useRef<THREE.Mesh>(null);
  const [geoReady, setGeoReady] = useState(false);
  const select = useUiStore((s) => s.select);
  const toggleSelect = useUiStore((s) => s.toggleSelect);
  const selectItem = useUiStore((s) => s.selectItem);
  const toggleItem = useUiStore((s) => s.toggleItem);
  const setHoveredItem = useUiStore((s) => s.setHoveredItem);
  const selectionFilter = useUiStore((s) => s.selectionFilter);
  const showWireframe = useUiStore((s) => s.showWireframe);
  const hoveredPartId = useUiStore((s) => s.hoveredPartId);
  const setHoveredPartId = useUiStore((s) => s.setHoveredPartId);
  const camera = useThree((s) => s.camera);
  const viewportSize = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const materials = useDocumentStore((s) => s.document.materials);
  const renamePart = useDocumentStore((s) => s.renamePart);

  // Analyze field overlay (#592): per-vertex colors for this part, if any
  const analyzeColors = useAnalyzeStore((s) =>
    s.fieldOverlay?.partId === partInfo.id ? s.fieldOverlay.colors : null,
  );

  // Face selection state
  const faceSelectionMode = useSketchStore((s) => s.faceSelectionMode);
  const hoveredFace = useSketchStore((s) => s.hoveredFace);
  const setHoveredFace = useSketchStore((s) => s.setHoveredFace);
  const selectFace = useSketchStore((s) => s.selectFace);

  // Disable raycasting during orbit for performance
  const isOrbiting = useUiStore((s) => s.isOrbiting);
  // Gizmo handles win over part hover, and hover must never re-highlight
  // mid-drag — matches the native app's picking semantics.
  const isDraggingGizmo = useUiStore((s) => s.isDraggingGizmo);
  const isGizmoHovered = useUiStore((s) => s.isGizmoHovered);
  // During AI screenshot capture, suppress emissive tint so user-selected
  // parts don't glow in the shot — the AI is verifying geometry/materials,
  // not watching the user's cursor.
  const captureMode = useUiStore((s) => s.captureMode);
  const effectiveSelected = selected && !captureMode;

  // Use selectionId if provided, otherwise fall back to partInfo.id
  const effectiveSelectionId = selectionId ?? partInfo.id;
  // Part reads as hovered when the cursor is anywhere on it — including when
  // the sub-feature picker is reporting a vertex/edge/face of this part (that
  // path clears `hoveredPartId`, so check the hovered item's owner too).
  const hoveredItem = useUiStore((s) => s.hoveredItem);
  const isHovered =
    hoveredPartId === effectiveSelectionId ||
    (hoveredItem != null &&
      hoveredItem.kind !== "segment" &&
      hoveredItem.kind !== "constraint" &&
      (hoveredItem.kind === "part"
        ? hoveredItem.id === effectiveSelectionId
        : hoveredItem.partId === partInfo.id));
  const isHoveredFace =
    faceSelectionMode && hoveredFace?.partId === partInfo.id;

  // Compute highlighted face geometry (triangles sharing same normal)
  // Skip computation during orbit for performance
  const faceHighlightGeo = useMemo(() => {
    if (isOrbiting || !isHoveredFace || hoveredFace?.faceIndex == null) return null;
    const matchingTriangles = findCoplanarTriangles(
      mesh,
      hoveredFace.faceIndex,
    );
    return buildFaceHighlightGeometry(mesh, matchingTriangles);
  }, [isOrbiting, isHoveredFace, hoveredFace?.faceIndex, mesh]);

  // Cleanup face highlight geometry
  useEffect(() => {
    return () => {
      faceHighlightGeo?.dispose();
    };
  }, [faceHighlightGeo]);
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(partInfo.name);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Material preview state for live preview on hover
  const previewMaterial = useUiStore((s) => s.previewMaterial);

  // Determine effective material key (preview takes priority)
  const effectiveMaterialKey = useMemo(() => {
    if (previewMaterial?.partId === partInfo.id) {
      return previewMaterial.materialKey;
    }
    return materialKey;
  }, [previewMaterial, partInfo.id, materialKey]);

  // Resolve material from document, with live preview override
  const materialDef = useMemo(() => {
    // Check for active preview for this part
    const synthesizeFromPreset = (preset: ReturnType<typeof getMaterialByKey>) => {
      if (!preset) return null;
      return {
        name: preset.name,
        color: preset.color,
        metallic: preset.metallic,
        roughness: preset.roughness,
        transmission: preset.transmission,
        ior: preset.ior,
        thickness: preset.thickness,
        attenuationDistance: preset.attenuationDistance,
        attenuationColor: preset.attenuationColor,
        clearcoat: preset.clearcoat,
        clearcoatRoughness: preset.clearcoatRoughness,
      };
    };
    if (previewMaterial?.partId === partInfo.id) {
      const previewKey = previewMaterial.materialKey;
      // First check document materials
      if (materials[previewKey]) {
        return materials[previewKey];
      }
      // Fall back to preset materials library
      const fromPreset = synthesizeFromPreset(getMaterialByKey(previewKey));
      if (fromPreset) return fromPreset;
    }
    if (materials[materialKey]) return materials[materialKey];
    return synthesizeFromPreset(getMaterialByKey(materialKey));
  }, [materials, materialKey, previewMaterial, partInfo.id]);

  // Check if this material should use a procedural shader
  const proceduralShader = useMemo(() => {
    if (!hasProceduralShader(effectiveMaterialKey)) return null;
    return getProceduralShaderForMaterial(effectiveMaterialKey);
  }, [effectiveMaterialKey]);

  // Create procedural ShaderMaterial if needed
  const shaderMaterial = useMemo(() => {
    if (!proceduralShader) return null;

    const mat = new THREE.ShaderMaterial({
      vertexShader: proceduralShader.vertexShader,
      fragmentShader: proceduralShader.fragmentShader,
      uniforms: proceduralShader.uniforms,
      side: THREE.DoubleSide,
    });

    return mat;
  }, [proceduralShader]);

  // Cleanup shader material
  useEffect(() => {
    return () => {
      shaderMaterial?.dispose();
    };
  }, [shaderMaterial]);

  const materialColor = useMemo(() => {
    if (materialDef) {
      return new THREE.Color(
        materialDef.color[0],
        materialDef.color[1],
        materialDef.color[2],
      );
    }
    return new THREE.Color(0.55, 0.55, 0.55);
  }, [materialDef]);

  // Selection/hover reads as edge highlighting, not a material tint — the
  // part must still look like its material (see the edge overlay below).
  const showSelectionEdges =
    !ghosted &&
    !captureMode &&
    (effectiveSelected || (!isOrbiting && isHovered && !faceSelectionMode));

  // Extract dihedral feature edges once on the worker pool (only when
  // selection/hover or wireframe is active) and reuse for smooth-body detection.
  const edgePositions = useExtractedEdges(
    geoRef,
    geoReady,
    showSelectionEdges || showWireframe,
    mesh,
    invalidate,
  );
  const triCount = mesh.indices.length / 3;
  const isSmoothBody = edgePositions !== null && edgePositions.length === 0;
  const allowOutlines = triCount <= MAX_OUTLINES_TRIS;
  // Latch <Outlines> per mesh once activated so hovering in/out or orbiting
  // toggles `visible` instead of remounting and recomputing normals.
  const [outlinesMesh, setOutlinesMesh] = useState<TriangleMesh | null>(null);
  useEffect(() => {
    if (showSelectionEdges && geoReady && isSmoothBody && allowOutlines && outlinesMesh !== mesh) {
      setOutlinesMesh(mesh);
    }
  }, [showSelectionEdges, geoReady, isSmoothBody, allowOutlines, outlinesMesh, mesh]);

  useEffect(() => {
    setDraftName(partInfo.name);
  }, [partInfo.name, selected]);

  useEffect(() => {
    if (isRenaming) {
      nameInputRef.current?.select();
    }
  }, [isRenaming]);

  useEffect(() => {
    return () => {
      const geo = geoRef.current;
      if (geo) {
        geo.boundsTree = undefined;
        geo.dispose();
      }
    };
  }, []);

  useLayoutEffect(() => {
    setGeoReady(false);
    const geo = geoRef.current;
    if (!geo) return;

    // Clone arrays to avoid issues with transferred/shared buffers
    const positions = new Float32Array(mesh.positions);
    const indices = new Uint32Array(mesh.indices);

    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.needsUpdate = true;
    geo.setAttribute("position", posAttr);
    const idxAttr = new THREE.BufferAttribute(indices, 1);
    idxAttr.needsUpdate = true;
    geo.setIndex(idxAttr);

    // Kernel emits crease-aware vertex normals as part of the render-ready
    // mesh (see `apply_default_creased_normals` in vcad-kernel-tessellate).
    // Every Solid.getMesh() path carries them, so this attribute is always
    // present. The fallback `computeVertexNormals` path was removed so
    // shading stays identical across primitives, extrudes, revolves, and
    // any future renderer.
    if (mesh.normals && mesh.normals.length === positions.length) {
      const normals = new Float32Array(mesh.normals);
      const normAttr = new THREE.BufferAttribute(normals, 3);
      normAttr.needsUpdate = true;
      geo.setAttribute("normal", normAttr);
    } else {
      console.warn(
        "[SceneMesh] kernel emitted mesh without normals — rebuild @vcad/kernel-wasm; falling back to computed normals",
      );
      geo.computeVertexNormals();
    }

    // Per-vertex colors: an Analyze field overlay (stress/displacement,
    // #592) wins over baked mesh colors (e.g. embroidery thread colors).
    if (analyzeColors && analyzeColors.length === positions.length) {
      const colAttr = new THREE.BufferAttribute(analyzeColors, 3);
      colAttr.needsUpdate = true;
      geo.setAttribute("color", colAttr);
    } else if (mesh.colors && mesh.colors.length === positions.length) {
      const colors = new Float32Array(mesh.colors);
      const colAttr = new THREE.BufferAttribute(colors, 3);
      colAttr.needsUpdate = true;
      geo.setAttribute("color", colAttr);
    } else {
      geo.deleteAttribute("color");
    }

    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    buildGeometryBoundsTree(geo);
    setGeoReady(true);

    // The geometry buffers were just populated imperatively — R3F's
    // `frameloop="demand"` doesn't observe this mutation, so without an
    // explicit kick the freshly-built mesh never paints until some unrelated
    // event (orbit, resize, hover) happens to schedule a frame.
    invalidate();

    return () => {
      geo.boundsTree = undefined;
    };
  }, [mesh, partInfo.name, invalidate, analyzeColors]);

  // Apply Transform3D to mesh (for assembly instances)
  useEffect(() => {
    const m = meshRef.current;
    if (!m) return;

    if (transform) {
      m.position.set(
        transform.translation.x,
        transform.translation.y,
        transform.translation.z,
      );
      // Kernel euler convention is extrinsic X→Y→Z (matrix Rz·Ry·Rx), which
      // is three.js order "ZYX" — must match engine transformMesh / evaluate.rs.
      const euler = new THREE.Euler(
        transform.rotation.x * DEG2RAD,
        transform.rotation.y * DEG2RAD,
        transform.rotation.z * DEG2RAD,
        "ZYX",
      );
      m.quaternion.setFromEuler(euler);
      m.scale.set(transform.scale.x, transform.scale.y, transform.scale.z);
    } else {
      // Reset to identity if no transform
      m.position.set(0, 0, 0);
      m.quaternion.identity();
      m.scale.set(1, 1, 1);
    }
    // Imperative transform write — kick a demand frame so it's drawn.
    invalidate();
  }, [transform, invalidate]);

  // Compute name tag position above the part
  const labelPosition = useMemo(() => {
    if (!mesh.positions.length) return new THREE.Vector3();
    const box = new THREE.Box3();
    const pos = new THREE.Vector3();
    for (let i = 0; i < mesh.positions.length; i += 3) {
      pos.set(
        mesh.positions[i]!,
        mesh.positions[i + 1]!,
        mesh.positions[i + 2]!,
      );
      box.expandByPoint(pos);
    }
    const topCenter = new THREE.Vector3();
    box.getCenter(topCenter);
    topCenter.z = box.max.z + 4;
    return topCenter;
  }, [mesh.positions]);

  const commitRename = useCallback(() => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== partInfo.name) {
      renamePart(partInfo.id, trimmed);
    }
    setIsRenaming(false);
  }, [draftName, partInfo.id, partInfo.name, renamePart]);

  const cancelRename = useCallback(() => {
    setDraftName(partInfo.name);
    setIsRenaming(false);
  }, [partInfo.name]);

  const inspectTriangles = useDebugOverlayStore((s) => s.inspectTriangles);
  const setCurrentInspection = useDebugOverlayStore((s) => s.setCurrentInspection);

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      // Ignore clicks following a camera drag or while camera navigation is active.
      if (viewportWasDrag() || isCameraNavigating()) return;
      // A click that lands on a transform-gizmo handle belongs to the gizmo,
      // even when a part mesh sits behind it.
      if (isDraggingGizmo || isGizmoHovered) return;
      e.stopPropagation();

      // Debug triangle inspector: when enabled, show triangle info.
      if (inspectTriangles && e.faceIndex != null) {
        const result = runInspectTriangle(mesh, e.faceIndex);
        if (result) {
          setCurrentInspection(result);
          // eslint-disable-next-line no-console
          console.log("[triangle-inspector]", result);
        }
        return;
      }

      // In face selection mode, select the face + capture associative attachment
      if (faceSelectionMode && e.faceIndex != null) {
        const faceInfo = computeFaceInfo(mesh, e.faceIndex, partInfo.id);
        const attachment = buildSketchFaceAttachment(
          faceInfo,
          computePlaneFromFace(faceInfo),
        );
        selectFace(faceInfo, attachment);
        return;
      }

      // Direct 3D face / edge / vertex picking while in sketch constraint tool OR externalRefMode
      const skState = useSketchStore.getState();
      const inConstraintPick =
        skState.active && (skState.externalRefMode || skState.constraintTool !== "none");
      if (inConstraintPick && e.faceIndex != null) {
        const subItem = pickSubFeature({
          triIndex: e.faceIndex,
          hitPoint: e.point,
          mesh,
          partId: partInfo.id,
          filter: "auto",
          camera,
          viewport: viewportSize,
        });

        const activeTool = skState.constraintTool;
        const keepTool = activeTool !== "none";
        const spec = activeTool !== "none" ? CONSTRAINT_SPECS[activeTool] : null;
        const { lines } = splitSelectedSegmentsByKind(
          skState.segments,
          skState.selectedSegments,
        );
        const needsPoint = spec
          ? spec.allowTwoPoints
            ? skState.selectedPoints.length < 2
            : skState.selectedPoints.length < spec.needPoints
          : false;
        const needsLine = spec ? lines.length < spec.needLines : false;

        const maybeAutoApply = () => {
          if (!spec || spec.paramFields.length > 0 || spec.allowTwoPoints) return;
          const latest = useSketchStore.getState();
          if (
            latest.constraintTool !== "none" &&
            isConstraintSelectionReady(
              latest.constraintTool,
              latest.segments,
              latest.selectedPoints,
              latest.selectedSegments,
            )
          ) {
            latest.applyActiveConstraint();
          }
        };

        // 1. Vertex hit (or tool only accepts points)
        if (
          subItem?.kind === "vertex" &&
          (needsPoint || skState.externalRefMode || !needsLine)
        ) {
          const v = getVertex(mesh, subItem.vertexId);
          const worldPt = { x: v.x, y: v.y, z: v.z };
          const p2d = projectWorldPointToSketch2D(worldPt, skState.plane, skState.origin);
          skState.addExternalReference(
            buildSketchExternalRef(partInfo.id, "vertex", worldPt, worldPt),
            { type: "Line", start: p2d, end: p2d },
            { keepTool, selectAs: keepTool ? "point" : undefined },
          );
          maybeAutoApply();
          return;
        }

        // 2. Edge hit (or close to an edge)
        if (
          subItem?.kind === "edge" &&
          (needsLine || skState.externalRefMode)
        ) {
          const { a, b } = getEdgeEndpoints(mesh, subItem.edgeId);
          const wA = { x: a.x, y: a.y, z: a.z };
          const wB = { x: b.x, y: b.y, z: b.z };
          const s2d = projectWorldPointToSketch2D(wA, skState.plane, skState.origin);
          const e2d = projectWorldPointToSketch2D(wB, skState.plane, skState.origin);
          skState.addExternalReference(
            buildSketchExternalRef(partInfo.id, "edge", wA, wB),
            { type: "Line", start: s2d, end: e2d },
            { keepTool, selectAs: keepTool ? "line" : undefined },
          );
          maybeAutoApply();
          return;
        }

        // 3. Planar face clicked directly -> intersect/project face onto sketch line
        const faceProf = extractPlanarFaceProfile(mesh, e.faceIndex);
        // Convert raycast hitPoint from Three world (Y-up) to kernel (Z-up).
        const kernelHitPt = { x: e.point.x, y: -e.point.z, z: e.point.y };
        if (faceProf && (needsLine || skState.externalRefMode)) {
          const projected = projectFaceOntoSketchLine(
            faceProf.origin,
            faceProf.normal,
            faceProf.loop3d,
            kernelHitPt,
            skState.plane,
            skState.origin,
          );
          skState.addExternalReference(
            buildSketchExternalRef(
              partInfo.id,
              "edge",
              projected.worldStart,
              projected.worldEnd,
            ),
            projected.seg2d,
            { keepTool, selectAs: keepTool ? "line" : undefined },
          );
          maybeAutoApply();
          return;
        }

        // 4. Point-only constraint clicked on a face/edge -> pick nearest corner vertex on face
        if (needsPoint && faceProf && faceProf.loop3d.length > 0) {
          let nearest = faceProf.loop3d[0]!;
          let bestD = Infinity;
          for (const v of faceProf.loop3d) {
            const d = Math.hypot(v.x - kernelHitPt.x, v.y - kernelHitPt.y, v.z - kernelHitPt.z);
            if (d < bestD) {
              bestD = d;
              nearest = v;
            }
          }
          const p2d = projectWorldPointToSketch2D(nearest, skState.plane, skState.origin);
          skState.addExternalReference(
            buildSketchExternalRef(partInfo.id, "vertex", nearest, nearest),
            { type: "Line", start: p2d, end: p2d },
            { keepTool, selectAs: keepTool ? "point" : undefined },
          );
          maybeAutoApply();
          return;
        }
      }

      // Multi-select faces with Shift/Cmd/Ctrl when in Face filter or when a face is already selected
      const isToggle = e.nativeEvent.shiftKey || e.nativeEvent.metaKey || e.nativeEvent.ctrlKey;
      const currentSelection = useUiStore.getState().selection;
      if (
        isToggle &&
        e.faceIndex != null &&
        (selectionFilter === "face" || currentSelection.some((s) => s.kind === "face"))
      ) {
        const facePick = pickSubFeature({
          triIndex: e.faceIndex,
          hitPoint: e.point,
          mesh,
          partId: partInfo.id,
          filter: "face",
          camera,
          viewport: viewportSize,
        });
        if (facePick?.kind === "face") {
          toggleItem(facePick);
          return;
        }
      }

      if (isToggle) {
        toggleSelect(effectiveSelectionId);
        return;
      }

      if (e.faceIndex != null) {
        const item = pickSubFeature({
          triIndex: e.faceIndex,
          hitPoint: e.point,
          mesh,
          partId: partInfo.id,
          filter: selectionFilter,
          camera,
          viewport: viewportSize,
        });
        if (item) {
          selectItem(item);
          return;
        }
      }

      // Filter narrowed too far / fallback to part-level select.
      select(effectiveSelectionId);
    },
    [
      effectiveSelectionId,
      isDraggingGizmo,
      isGizmoHovered,
      faceSelectionMode,
      mesh,
      partInfo.id,
      selectFace,
      toggleSelect,
      select,
      selectItem,
      toggleItem,
      selectionFilter,
      camera,
      viewportSize,
      inspectTriangles,
      setCurrentInspection,
    ],
  );

  const hoverRafRef = useRef<number | null>(null);
  const pendingHoverRef = useRef<{ faceIndex: number; point: THREE.Vector3 } | null>(null);
  const pendingHoverPointRef = useRef(new THREE.Vector3());

  const cancelPendingHover = useCallback(() => {
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    pendingHoverRef.current = null;
  }, []);

  useEffect(() => {
    if (isOrbiting) cancelPendingHover();
  }, [isOrbiting, cancelPendingHover]);

  useEffect(() => cancelPendingHover, [cancelPendingHover]);

  const handlePointerMove = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      // Skip during camera navigation or gizmo interaction; gizmo wins over hover.
      if (isOrbiting || isCameraNavigating() || isDraggingGizmo || isGizmoHovered) {
        cancelPendingHover();
        return;
      }
      if (e.faceIndex == null) return;
      e.stopPropagation();

      pendingHoverPointRef.current.copy(e.point);
      pendingHoverRef.current = {
        faceIndex: e.faceIndex,
        point: pendingHoverPointRef.current,
      };
      if (hoverRafRef.current !== null) return;

      hoverRafRef.current = requestAnimationFrame(() => {
        hoverRafRef.current = null;
        const pending = pendingHoverRef.current;
        pendingHoverRef.current = null;
        if (!pending) return;

        const ui = useUiStore.getState();
        if (isCameraNavigating() || ui.isOrbiting || ui.isDraggingGizmo || ui.isGizmoHovered) {
          return;
        }
        const sk = useSketchStore.getState();
        if (sk.faceSelectionMode) {
          setHoveredFace(computeFaceInfo(mesh, pending.faceIndex, partInfo.id));
          return;
        }
        const item = pickSubFeature({
          triIndex: pending.faceIndex,
          hitPoint: pending.point,
          mesh,
          partId: partInfo.id,
          filter:
            sk.active && (sk.externalRefMode || sk.constraintTool !== "none")
              ? "auto"
              : ui.selectionFilter,
          camera,
          viewport: viewportSize,
        });
        setHoveredItem(item ?? { kind: "part", id: partInfo.id });
      });
    },
    [
      isOrbiting,
      isDraggingGizmo,
      isGizmoHovered,
      cancelPendingHover,
      mesh,
      partInfo.id,
      setHoveredFace,
      setHoveredItem,
      camera,
      viewportSize,
    ],
  );

  const handlePointerOver = useCallback(
    (e: ThreeEvent<PointerEvent>) => {
      // Skip during camera navigation for performance; gizmo interactions win over hover.
      if (isOrbiting || isCameraNavigating() || isDraggingGizmo || isGizmoHovered) return;
      e.stopPropagation();
      if (!faceSelectionMode) {
        setHoveredPartId(partInfo.id);
      }
    },
    [isOrbiting, isDraggingGizmo, isGizmoHovered, faceSelectionMode, partInfo.id, setHoveredPartId],
  );

  const handlePointerOut = useCallback(() => {
    cancelPendingHover();
    // Skip during camera navigation for performance
    if (isOrbiting || isCameraNavigating()) return;
    if (faceSelectionMode) {
      setHoveredFace(null);
    } else {
      setHoveredPartId(null);
    }
  }, [cancelPendingHover, isOrbiting, faceSelectionMode, setHoveredFace, setHoveredPartId]);

  useMeshRaycast(meshRef, ghosted);

  return (
    <mesh
      ref={meshRef}
      castShadow
      receiveShadow
      onClick={handleClick}
      onPointerMove={handlePointerMove}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      material={shaderMaterial ?? undefined}
      userData={{ partId: partInfo.id }}
    >
      <bufferGeometry ref={geoRef} />
      {/* Use procedural shader if available, otherwise standard PBR */}
      {!shaderMaterial && (
        <PbrMaterial
          color={mesh.colors || analyzeColors ? undefined : materialColor}
          vertexColors={!!mesh.colors || !!analyzeColors}
          metalness={materialDef?.metallic ?? 0.0}
          roughness={materialDef?.roughness ?? 0.7}
          transmission={materialDef?.transmission}
          ior={materialDef?.ior}
          thickness={materialDef?.thickness}
          attenuationDistance={materialDef?.attenuationDistance}
          attenuationColor={materialDef?.attenuationColor}
          clearcoat={materialDef?.clearcoat}
          clearcoatRoughness={materialDef?.clearcoatRoughness}
          transparent={ghosted || undefined}
          opacity={ghosted ? 0.16 : undefined}
          depthWrite={ghosted ? false : undefined}
        />
      )}
      {showWireframe && geoReady && edgePositions && edgePositions.length > 0 && (
        <ExtractedEdgesOverlay edgePositions={edgePositions} color="#666" />
      )}
      {/* Selection/hover highlight: brand-orange feature-edge lines (ported
          from the native app). Fat screen-space lines, so the width stays
          visually constant at any zoom. */}
      {showSelectionEdges && geoReady && edgePositions && !isSmoothBody && (
        <ExtractedEdgesOverlay
          edgePositions={edgePositions}
          color={effectiveSelected ? SELECTION_EDGE_COLOR : HOVER_EDGE_COLOR}
          lineWidth={effectiveSelected ? 3 : 2}
          renderOrder={1}
        />
      )}
      {geoReady && isSmoothBody && allowOutlines && outlinesMesh === mesh && (
        <Outlines
          visible={showSelectionEdges}
          color={effectiveSelected ? SELECTION_EDGE_COLOR : HOVER_EDGE_COLOR}
          thickness={effectiveSelected ? 3 : 2}
          angle={triCount > MAX_EXACT_OUTLINES_TRIS ? 0 : Math.PI}
          renderOrder={1}
        />
      )}
      {/* Face highlight overlay for individual face selection */}
      {faceHighlightGeo && (
        <mesh geometry={faceHighlightGeo} renderOrder={1}>
          <meshBasicMaterial
            color={FACE_HIGHLIGHT_COLOR}
            transparent
            opacity={0.4}
            depthTest={true}
            depthWrite={false}
            polygonOffset={true}
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {selected && !faceSelectionMode && (
        <Html position={labelPosition} center style={{ pointerEvents: "auto" }}>
          <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-text whitespace-nowrap bg-surface/90 backdrop-blur-sm border border-border rounded-md shadow-sm">
            {isRenaming ? (
              <input
                ref={nameInputRef}
                type="text"
                value={draftName}
                onClick={(e) => e.stopPropagation()}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") cancelRename();
                }}
                className="min-w-[80px] bg-transparent text-text outline-none"
                autoFocus
              />
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsRenaming(true);
                }}
                className="text-text"
              >
                {partInfo.name}
              </button>
            )}
            {!isRenaming && isPcbBoardPart(partInfo) && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); useElectronicsStore.getState().enter(); }}
                className="px-1.5 py-0.5 text-[10px] rounded bg-brand/15 text-brand hover:bg-brand/25 transition-colors"
              >
                Edit
              </button>
            )}
            {!isRenaming && (isStitchPart(partInfo) || isEmbroideryPatternPart(partInfo)) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  useEmbroideryStore.getState().openPanel();
                }}
                className="px-1.5 py-0.5 text-[10px] rounded bg-brand/15 text-brand hover:bg-brand/25 transition-colors"
              >
                Edit
              </button>
            )}
          </div>
        </Html>
      )}
    </mesh>
  );
});
