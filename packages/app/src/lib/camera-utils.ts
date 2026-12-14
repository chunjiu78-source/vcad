import {
  OrthographicCamera,
  PerspectiveCamera,
  Vector3,
  type Camera,
} from "three";

const DEFAULT_FOV_DEG = 50;

/**
 * World-space units per screen pixel at `worldPoint`, supporting both
 * PerspectiveCamera and OrthographicCamera.
 */
export function getWorldUnitsPerPixel(
  camera: Camera,
  worldPoint: Vector3,
  viewportHeight: number,
): number {
  const safeHeight = Math.max(1, viewportHeight);
  if (camera instanceof OrthographicCamera) {
    return (camera.top - camera.bottom) / (Math.max(1e-4, camera.zoom) * safeHeight);
  }
  const cam = camera as PerspectiveCamera;
  const dist = cam.position.distanceTo(worldPoint);
  const fovRad = ((cam.fov ?? DEFAULT_FOV_DEG) * Math.PI) / 180;
  return (2 * dist * Math.tan(fovRad / 2)) / safeHeight;
}

/**
 * Computes the equivalent perspective camera distance for an orthographic
 * frustum so apparent object scale stays identical across projections.
 */
export function orthoZoomToEquivDistance(
  ortho: OrthographicCamera,
  fovDeg = DEFAULT_FOV_DEG,
): number {
  const halfHeight = (ortho.top - ortho.bottom) / (2 * Math.max(1e-4, ortho.zoom));
  return Math.max(1, halfHeight / Math.tan((fovDeg * Math.PI) / 360));
}

/**
 * Computes the orthographic zoom factor matching a perspective distance
 * at the given `fovDeg`.
 */
export function distanceToOrthoZoom(
  ortho: OrthographicCamera,
  distance: number,
  fovDeg = DEFAULT_FOV_DEG,
): number {
  const halfHeight = Math.max(1e-4, distance * Math.tan((fovDeg * Math.PI) / 360));
  const baseHalfHeight = Math.max(1e-4, (ortho.top - ortho.bottom) / 2);
  return Math.max(0.02, Math.min(500, baseHalfHeight / halfHeight));
}

/**
 * Updates an OrthographicCamera's zoom when snapping/fitting to `distance`.
 */
export function syncOrthoZoomToDistance(
  camera: Camera,
  distance: number,
  fovDeg = DEFAULT_FOV_DEG,
): void {
  if (camera instanceof OrthographicCamera) {
    camera.zoom = distanceToOrthoZoom(camera, distance, fovDeg);
    camera.updateProjectionMatrix();
  }
}
