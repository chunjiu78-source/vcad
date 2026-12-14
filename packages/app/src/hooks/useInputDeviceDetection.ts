import { useEffect, useRef } from "react";
import { useCameraSettingsStore } from "@/stores/camera-settings-store";

/**
 * Classify an unambiguous single wheel event on first contact so discrete mouse
 * wheel ticks never wait 5 events (or tumble the viewport as "trackpad" orbit).
 */
export function inferImmediateWheelDevice(
  e: Pick<WheelEvent, "deltaMode" | "deltaX" | "deltaY">,
): "mouse" | "trackpad" | null {
  if (e.deltaMode === 1) return "mouse";
  const absX = Math.abs(e.deltaX);
  const absY = Math.abs(e.deltaY);
  if (absX === 0 && absY >= 48) return "mouse";
  if (absX > 0.5 && absY < 40) return "trackpad";
  return null;
}

/**
 * Detect whether the user is using a mouse or trackpad based on wheel event characteristics.
 *
 * Uses capture phase on `window` because the 3D viewport's wheel handler calls
 * `stopPropagation()` on the canvas element.
 */
export function useInputDeviceDetection() {
  const inputDevice = useCameraSettingsStore((s) => s.inputDevice);
  const detectedDevice = useCameraSettingsStore((s) => s.detectedDevice);
  const setDetectedDevice = useCameraSettingsStore((s) => s.setDetectedDevice);

  const samplesRef = useRef<
    Array<{
      deltaMode: number;
      hasHorizontal: boolean;
      deltaY: number;
    }>
  >([]);
  const detectionDoneRef = useRef(false);

  useEffect(() => {
    // Only detect if mode is 'auto' and we haven't detected yet
    if (inputDevice !== "auto" || detectedDevice !== null) {
      detectionDoneRef.current = true;
      return;
    }

    detectionDoneRef.current = false;
    samplesRef.current = [];

    const handleWheel = (e: WheelEvent) => {
      if (detectionDoneRef.current) return;

      const immediate = inferImmediateWheelDevice(e);
      if (immediate !== null) {
        detectionDoneRef.current = true;
        setDetectedDevice(immediate);
        return;
      }

      samplesRef.current.push({
        deltaMode: e.deltaMode,
        hasHorizontal: Math.abs(e.deltaX) > 0.5,
        deltaY: Math.abs(e.deltaY),
      });

      // Need 5 ambiguous samples to make a decision
      if (samplesRef.current.length < 5) return;

      detectionDoneRef.current = true;

      const samples = samplesRef.current;

      // If any sample has deltaMode === 1 (lines), it's a mouse
      const hasLineMode = samples.some((s) => s.deltaMode === 1);
      if (hasLineMode) {
        setDetectedDevice("mouse");
        return;
      }

      // If multiple samples have horizontal scroll, it's a trackpad
      const horizontalCount = samples.filter((s) => s.hasHorizontal).length;
      if (horizontalCount >= 2) {
        setDetectedDevice("trackpad");
        return;
      }

      // Check delta patterns - mice tend to have larger, more discrete deltas
      const avgDelta =
        samples.reduce((sum, s) => sum + s.deltaY, 0) / samples.length;

      // Trackpads typically produce smaller, smoother deltas
      // Mice with smooth scrolling produce larger, more consistent deltas
      if (avgDelta < 20) {
        setDetectedDevice("trackpad");
      } else {
        setDetectedDevice("mouse");
      }
    };

    window.addEventListener("wheel", handleWheel, { passive: true, capture: true });
    return () => window.removeEventListener("wheel", handleWheel, { capture: true });
  }, [inputDevice, detectedDevice, setDetectedDevice]);
}
