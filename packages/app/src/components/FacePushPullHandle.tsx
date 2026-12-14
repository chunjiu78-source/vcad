import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { useDocumentStore, useEngineStore, useSketchStore, useUiStore, t } from "@vcad/core";
import { extractPlanarFaceProfile, pushPullFace } from "@/lib/face-push-pull";
import { getWorldUnitsPerPixel } from "@/lib/camera-utils";
import { useNotificationStore } from "@/stores/notification-store";

function toDisplayWorld(v: { x: number; y: number; z: number }): THREE.Vector3 {
  return new THREE.Vector3(v.x, v.z, -v.y);
}

/**
 * Interactive 3D Push/Pull arrow handle rendered on a selected planar face
 * inside ViewportContent's Z-up -> Y-up rotation group.
 */
export function FacePushPullHandle({
  orbitControls,
}: {
  orbitControls: RefObject<OrbitControlsImpl | null>;
}) {
  const { camera, size } = useThree();
  const selection = useUiStore((s) => s.selection);
  const setDraggingGizmo = useUiStore((s) => s.setDraggingGizmo);
  const setGizmoHovered = useUiStore((s) => s.setGizmoHovered);
  const sketchActive = useSketchStore((s) => s.active);
  const parts = useDocumentStore((s) => s.parts);
  const docRoots = useDocumentStore((s) => s.document.roots);
  const scene = useEngineStore((s) => s.scene);

  const [hovered, setHovered] = useState(false);
  const [dragDistance, setDragDistance] = useState<number | null>(null);
  const handleGroupRef = useRef<THREE.Group>(null);
  const dragDistanceRef = useRef<number | null>(null);

  const selectedFace =
    !sketchActive && selection.length === 1 && selection[0]?.kind === "face"
      ? selection[0]
      : null;

  const profile = useMemo(() => {
    if (!selectedFace || !scene) return null;
    const partIdx = parts.findIndex((p) => p.id === selectedFace.partId);
    if (partIdx < 0) return null;
    let visIdx = 0;
    let sceneIdx = -1;
    for (let i = 0; i < docRoots.length; i++) {
      if (docRoots[i]?.visible === false) continue;
      if (i === partIdx) {
        sceneIdx = visIdx;
        break;
      }
      visIdx++;
    }
    const mesh = sceneIdx >= 0 ? scene.parts[sceneIdx]?.mesh : null;
    if (!mesh) return null;
    return extractPlanarFaceProfile(mesh, selectedFace.faceIndex);
  }, [selectedFace, scene, parts, docRoots]);

  const orientation = useMemo(() => {
    if (!profile) return null;
    const n = new THREE.Vector3(profile.normal.x, profile.normal.y, profile.normal.z).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
    return q;
  }, [profile]);

  // Keep handle crisp in screen pixels regardless of camera zoom
  useFrame(() => {
    const g = handleGroupRef.current;
    if (!g || !profile) return;
    const distOffset = dragDistance ?? 0;
    const pos = toDisplayWorld({
      x: profile.origin.x + profile.normal.x * distOffset,
      y: profile.origin.y + profile.normal.y * distOffset,
      z: profile.origin.z + profile.normal.z * distOffset,
    });
    const worldPerPx = getWorldUnitsPerPixel(camera, pos, size.height);
    g.scale.setScalar(Math.max(0.05, worldPerPx));
  });

  useEffect(() => {
    return () => {
      setGizmoHovered(false);
    };
  }, [setGizmoHovered]);

  // Preview wireframe for the extruded face loop during drag
  const previewLoops = useMemo(() => {
    if (!profile || dragDistance === null || Math.abs(dragDistance) < 0.01) return null;
    const n = profile.normal;
    const d = dragDistance;
    const base = profile.loop3d.map((p) => [p.x, p.y, p.z] as [number, number, number]);
    const shifted = profile.loop3d.map(
      (p) => [p.x + n.x * d, p.y + n.y * d, p.z + n.z * d] as [number, number, number],
    );
    if (base.length > 0) {
      shifted.push(shifted[0]!);
    }
    const struts = profile.loop3d.map((_p, idx) => [
      base[idx]!,
      shifted[idx]!,
    ] as [[number, number, number], [number, number, number]]);
    return { shifted, struts };
  }, [profile, dragDistance]);

  if (!selectedFace || !profile || !orientation) return null;

  const currentOffset = dragDistance ?? 0;
  const handlePos: [number, number, number] = [
    profile.origin.x + profile.normal.x * currentOffset,
    profile.origin.y + profile.normal.y * currentOffset,
    profile.origin.z + profile.normal.z * currentOffset,
  ];

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    const originWorld = toDisplayWorld(profile.origin);
    const tipWorld = toDisplayWorld({
      x: profile.origin.x + profile.normal.x,
      y: profile.origin.y + profile.normal.y,
      z: profile.origin.z + profile.normal.z,
    });

    const p0 = originWorld.project(camera);
    const p1 = tipWorld.project(camera);
    const sx0 = ((p0.x + 1) / 2) * size.width;
    const sy0 = ((1 - p0.y) / 2) * size.height;
    const sx1 = ((p1.x + 1) / 2) * size.width;
    const sy1 = ((1 - p1.y) / 2) * size.height;
    const dxNorm = sx1 - sx0;
    const dyNorm = sy1 - sy0;
    const lenSq = dxNorm * dxNorm + dyNorm * dyNorm;

    const startClientX = e.clientX;
    const startClientY = e.clientY;

    if (orbitControls.current) {
      orbitControls.current.enabled = false;
    }
    setDraggingGizmo(true);
    setGizmoHovered(true);
    dragDistanceRef.current = 0;
    setDragDistance(0);

    const onMove = (ev: PointerEvent) => {
      const mx = ev.clientX - startClientX;
      const my = ev.clientY - startClientY;
      let dist = 0;
      if (lenSq > 1e-4) {
        dist = (mx * dxNorm + my * dyNorm) / lenSq;
      } else {
        // Fallback when looking nearly head-on at the face normal
        dist = -my * 0.25;
      }
      const step = ev.shiftKey ? 0.1 : 0.5;
      const snapped = Math.round(dist / step) * step;
      dragDistanceRef.current = snapped;
      setDragDistance(snapped);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      if (orbitControls.current) {
        orbitControls.current.enabled = true;
      }
      setDraggingGizmo(false);
      setGizmoHovered(false);

      const finalDist = dragDistanceRef.current ?? 0;
      dragDistanceRef.current = null;
      setDragDistance(null);

      if (Math.abs(finalDist) >= 0.05) {
        const res = pushPullFace(selectedFace.partId, selectedFace.faceIndex, finalDist);
        if (!res.ok) {
          useNotificationStore
            .getState()
            .addToast(res.reason ?? t("panel.face.push_pull_failed"), "error");
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const isDragging = dragDistance !== null;
  const color =
    dragDistance !== null && dragDistance < 0
      ? "#f43f5e"
      : hovered || isDragging
        ? "#fbbf24"
        : "#38bdf8";

  return (
    <group>
      <group
        ref={handleGroupRef}
        position={handlePos}
        quaternion={orientation}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          setGizmoHovered(true);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          setHovered(false);
          if (dragDistanceRef.current === null) setGizmoHovered(false);
        }}
        onPointerDown={handlePointerDown}
      >
        {/* Invisible wider hit cylinder so grabbing the arrow is effortless */}
        <mesh position={[0, 26, 0]}>
          <cylinderGeometry args={[10, 10, 52, 8]} />
          <meshBasicMaterial visible={false} />
        </mesh>
        {/* Base disc */}
        <mesh position={[0, 1, 0]} renderOrder={1000}>
          <cylinderGeometry args={[5, 5, 2, 16]} />
          <meshBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
        {/* Shaft */}
        <mesh position={[0, 20, 0]} renderOrder={1000}>
          <cylinderGeometry args={[2, 2, 36, 12]} />
          <meshBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
        {/* Cone tip */}
        <mesh position={[0, 44, 0]} renderOrder={1000}>
          <coneGeometry args={[6.5, 16, 16]} />
          <meshBasicMaterial color={color} depthTest={false} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      {previewLoops && (
        <>
          <Line
            points={previewLoops.shifted}
            color={color}
            lineWidth={2}
            depthTest={false}
            depthWrite={false}
            renderOrder={1000}
          />
          {previewLoops.struts.map((pts, i) => (
            <Line
              key={i}
              points={pts}
              color={color}
              lineWidth={1.5}
              dashed
              dashSize={2}
              gapSize={2}
              depthTest={false}
              depthWrite={false}
              renderOrder={1000}
            />
          ))}
          <Html position={handlePos} style={{ pointerEvents: "none" }}>
            <div className="ml-3 -mt-3 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 text-xs font-mono text-white">
              {dragDistance! >= 0 ? `+${dragDistance!.toFixed(1)}` : dragDistance!.toFixed(1)} mm
            </div>
          </Html>
        </>
      )}
    </group>
  );
}
