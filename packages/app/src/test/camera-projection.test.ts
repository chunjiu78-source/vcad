import { describe, it, expect, beforeEach } from "vitest";
import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import {
  distanceToOrthoZoom,
  getWorldUnitsPerPixel,
  orthoZoomToEquivDistance,
  syncOrthoZoomToDistance,
} from "@/lib/camera-utils";
import {
  useCameraSettingsStore,
  getEffectiveInputDevice,
} from "@/stores/camera-settings-store";
import { inferImmediateWheelDevice } from "@/hooks/useInputDeviceDetection";
import { CONTROL_PRESETS } from "@/types/camera-controls";
import { matchScrollBinding } from "@/lib/camera-controls";

describe("camera projection utilities", () => {
  it("preserves apparent scale across perspective <-> orthographic round-trip", () => {
    const ortho = new OrthographicCamera(-50, 50, 50, -50, -5000, 10000);
    const dist = 120;
    const zoom = distanceToOrthoZoom(ortho, dist, 50);
    ortho.zoom = zoom;
    const roundTrip = orthoZoomToEquivDistance(ortho, 50);
    expect(roundTrip).toBeCloseTo(dist, 5);
  });

  it("computes matching world units per pixel at target distance", () => {
    const persp = new PerspectiveCamera(50, 1.5, 0.1, 10000);
    persp.position.set(0, 0, 100);
    const target = new Vector3(0, 0, 0);

    const ortho = new OrthographicCamera(-75, 75, 50, -50, -5000, 10000);
    syncOrthoZoomToDistance(ortho, 100, 50);

    const pxPersp = getWorldUnitsPerPixel(persp, target, 800);
    const pxOrtho = getWorldUnitsPerPixel(ortho, target, 800);
    expect(pxOrtho).toBeCloseTo(pxPersp, 6);
  });
});

describe("camera settings projection store", () => {
  beforeEach(() => {
    useCameraSettingsStore.getState().resetToDefaults();
  });

  it("toggles between perspective and orthographic", () => {
    expect(useCameraSettingsStore.getState().projectionMode).toBe("perspective");
    useCameraSettingsStore.getState().toggleProjectionMode();
    expect(useCameraSettingsStore.getState().projectionMode).toBe("orthographic");
    useCameraSettingsStore.getState().toggleProjectionMode();
    expect(useCameraSettingsStore.getState().projectionMode).toBe("perspective");
  });

  it("classifies discrete mouse wheel events immediately and maps default scroll to zoom", () => {
    expect(
      inferImmediateWheelDevice({ deltaMode: 1, deltaX: 0, deltaY: 3 }),
    ).toBe("mouse");
    expect(
      inferImmediateWheelDevice({ deltaMode: 0, deltaX: 0, deltaY: 120 }),
    ).toBe("mouse");
    expect(
      inferImmediateWheelDevice({ deltaMode: 0, deltaX: 6, deltaY: -8 }),
    ).toBe("trackpad");
    expect(
      inferImmediateWheelDevice({ deltaMode: 0, deltaX: 0, deltaY: 12 }),
    ).toBeNull();

    const effective = getEffectiveInputDevice(useCameraSettingsStore.getState());
    expect(effective).toBe("mouse");
    expect(
      matchScrollBinding(CONTROL_PRESETS.vcad!.scrollBindings, {}, effective),
    ).toBe("zoom");
  });
});
