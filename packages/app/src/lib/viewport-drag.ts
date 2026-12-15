// Shared drag & camera-navigation state for the 3D viewport.
//
// 1. Tracks whether the last pointer gesture moved far enough to count as a
//    drag, so click handlers can ignore the click that follows a drag.
// 2. Tracks synchronous camera-navigation state (orbit drag, camera button
//    held, wheel zoom/pan/orbit, programmatic camera animations) so mesh
//    raycasting and hover highlights are suppressed immediately without waiting
//    for a React render cycle.

const isCoarsePointer =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(pointer: coarse)").matches;

const DRAG_THRESHOLD_PX = isCoarsePointer ? 8 : 4;
const DRAG_THRESHOLD_SQ = DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX;
const WHEEL_NAV_COOLDOWN_MS = 180;

const state = {
  startX: 0,
  startY: 0,
  down: false,
  wasDrag: false,
};

const navState = {
  orbitActive: false,
  pointerCameraActive: false,
  wheelCameraActive: false,
  cameraAnimating: false,
  wheelTimer: null as ReturnType<typeof setTimeout> | null,
};

export function viewportPointerDown(x: number, y: number) {
  state.startX = x;
  state.startY = y;
  state.down = true;
  state.wasDrag = false;
}

export function viewportPointerMove(x: number, y: number) {
  if (!state.down || state.wasDrag) return;
  const dx = x - state.startX;
  const dy = y - state.startY;
  if (dx * dx + dy * dy > DRAG_THRESHOLD_SQ) {
    state.wasDrag = true;
  }
}

export function viewportPointerUp() {
  state.down = false;
}

export function viewportWasDrag(): boolean {
  return state.wasDrag;
}

export function setCameraOrbitActive(active: boolean) {
  navState.orbitActive = active;
}

export function setPointerCameraActive(active: boolean) {
  navState.pointerCameraActive = active;
}

export function setCameraAnimationActive(active: boolean) {
  navState.cameraAnimating = active;
}

export function markCameraWheelActive(durationMs = WHEEL_NAV_COOLDOWN_MS) {
  navState.wheelCameraActive = true;
  if (navState.wheelTimer !== null) {
    clearTimeout(navState.wheelTimer);
  }
  navState.wheelTimer = setTimeout(() => {
    navState.wheelTimer = null;
    navState.wheelCameraActive = false;
  }, durationMs);
}

export function isCameraNavigating(): boolean {
  return (
    navState.orbitActive ||
    navState.pointerCameraActive ||
    navState.wheelCameraActive ||
    navState.cameraAnimating
  );
}

/** Reset navigation flags (for tests / unmount cleanup). */
export function resetCameraNavigationState() {
  navState.orbitActive = false;
  navState.pointerCameraActive = false;
  navState.wheelCameraActive = false;
  navState.cameraAnimating = false;
  if (navState.wheelTimer !== null) {
    clearTimeout(navState.wheelTimer);
    navState.wheelTimer = null;
  }
}
