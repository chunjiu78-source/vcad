import { describe, it, expect, vi } from "vitest";
import { createDocument } from "@vcad/ir";
import { Engine, EvalTimeoutError } from "../index.js";

describe("Engine worker timeout recovery", () => {
  it("terminates a wedged eval worker, respawns a fresh one, and skips sync fallback on EvalTimeoutError", async () => {
    const engine = await Engine.init();

    const listeners = new Map<string, Set<(e: unknown) => void>>();
    const terminate = vi.fn();
    const postMessage = vi.fn();
    const fakeWorker = {
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      },
      postMessage,
      terminate,
    };

    const internal = engine as unknown as {
      worker: unknown;
      workerReady: Promise<void> | null;
      initWorker: ReturnType<typeof vi.fn>;
    };
    const origInitWorker = internal.initWorker.bind(engine);
    const respawnSpy = vi.fn(() => origInitWorker());
    internal.initWorker = respawnSpy;
    internal.worker = fakeWorker;
    internal.workerReady = Promise.resolve();

    const doc = createDocument();
    doc.nodes["1"] = { id: 1, name: "Box", op: { type: "Cube", size: { x: 10, y: 10, z: 10 } } };
    doc.roots.push({ root: 1, material: "default" });

    await expect(
      engine.evaluateAsync(doc, { skipClashDetection: true, timeoutMs: 25 }),
    ).rejects.toBeInstanceOf(EvalTimeoutError);

    expect(terminate).toHaveBeenCalledTimes(1);
    expect(respawnSpy).toHaveBeenCalledTimes(1);
  });
});
