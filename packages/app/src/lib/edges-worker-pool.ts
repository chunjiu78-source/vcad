import * as THREE from "three";

interface PendingTask {
  id: number;
  positions: Float32Array;
  indices: Uint32Array;
  thresholdDeg: number;
  signal?: AbortSignal;
  resolve: (edgePositions: Float32Array) => void;
  reject: (err: unknown) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  currentId: number | null;
}

interface WorkerResponse {
  id: number;
  edgePositions?: Float32Array;
  error?: string;
}

const MAX_POOL_WORKERS = 4;
const MIN_POOL_WORKERS = 2;
/** Below ~1,000 triangles, synchronous EdgesGeometry is <1ms and avoids worker startup/copy overhead. */
const SYNC_INDEX_THRESHOLD = 3_000;

const pool: WorkerSlot[] = [];
const queue: PendingTask[] = [];
const inflight = new Map<number, PendingTask>();
let nextId = 1;
let workerFailed = false;

/** Synchronous fallback for environments without Web Workers or tiny meshes. */
export function extractEdgePositionsSync(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  thresholdDeg: number,
): Float32Array {
  const geo = new THREE.BufferGeometry();
  let edges: THREE.EdgesGeometry | null = null;
  try {
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(
        positions instanceof Float32Array ? positions : new Float32Array(positions),
        3,
      ),
    );
    geo.setIndex(
      new THREE.BufferAttribute(
        indices instanceof Uint32Array ? indices : new Uint32Array(indices),
        1,
      ),
    );
    edges = new THREE.EdgesGeometry(geo, thresholdDeg);
    const attr = edges.attributes["position"];
    return attr ? new Float32Array(attr.array as ArrayLike<number>) : new Float32Array(0);
  } finally {
    edges?.dispose();
    geo.dispose();
  }
}

function desiredPoolSize(): number {
  const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
  return Math.min(MAX_POOL_WORKERS, Math.max(MIN_POOL_WORKERS, cores - 1));
}

function createSlot(): WorkerSlot | null {
  if (workerFailed || typeof Worker === "undefined") return null;
  try {
    const worker = new Worker(new URL("./edges-worker.ts", import.meta.url), {
      type: "module",
    });
    const slot: WorkerSlot = { worker, busy: false, currentId: null };
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const { id, edgePositions, error } = e.data;
      const task = inflight.get(id);
      inflight.delete(id);
      slot.busy = false;
      slot.currentId = null;
      if (task) {
        if (error !== undefined) {
          task.reject(new Error(error));
        } else {
          task.resolve(edgePositions ?? new Float32Array(0));
        }
      }
      pumpQueue();
    };
    worker.onerror = (err) => {
      const currentId = slot.currentId;
      slot.busy = false;
      slot.currentId = null;
      if (currentId !== null) {
        const task = inflight.get(currentId);
        inflight.delete(currentId);
        task?.reject(err);
      }
      pumpQueue();
    };
    pool.push(slot);
    return slot;
  } catch {
    workerFailed = true;
    return null;
  }
}

function pumpQueue(): void {
  while (queue.length > 0) {
    const nextIdx = queue.findIndex((t) => !t.signal?.aborted);
    if (nextIdx === -1) {
      queue.length = 0;
      return;
    }
    let slot = pool.find((s) => !s.busy);
    if (!slot && pool.length < desiredPoolSize()) {
      slot = createSlot() ?? undefined;
    }
    if (!slot) return;

    const [task] = queue.splice(nextIdx, 1);
    if (!task || task.signal?.aborted) continue;

    slot.busy = true;
    slot.currentId = task.id;
    inflight.set(task.id, task);

    // Clone buffers so the caller retains ownership of its scene arrays while
    // the worker owns the transferred copies.
    const posCopy = new Float32Array(task.positions);
    const idxCopy = new Uint32Array(task.indices);
    slot.worker.postMessage(
      {
        id: task.id,
        positions: posCopy,
        indices: idxCopy,
        thresholdDeg: task.thresholdDeg,
      },
      [posCopy.buffer, idxCopy.buffer],
    );
  }
}

/**
 * Extract `EdgesGeometry` line positions on a parallel Web Worker pool so heavy
 * meshes (e.g. Helix sweeps) do not stall the UI thread.
 */
export function extractEdgesAsync(
  positions: Float32Array,
  indices: Uint32Array,
  thresholdDeg = 15,
  signal?: AbortSignal,
): Promise<Float32Array> {
  if (signal?.aborted || positions.length === 0 || indices.length === 0) {
    return Promise.resolve(new Float32Array(0));
  }
  if (
    workerFailed ||
    typeof Worker === "undefined" ||
    indices.length <= SYNC_INDEX_THRESHOLD
  ) {
    return Promise.resolve(extractEdgePositionsSync(positions, indices, thresholdDeg));
  }

  return new Promise<Float32Array>((resolve, reject) => {
    const id = nextId++;
    const task: PendingTask = {
      id,
      positions,
      indices,
      thresholdDeg,
      signal,
      resolve,
      reject,
    };
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          const idx = queue.indexOf(task);
          if (idx !== -1) queue.splice(idx, 1);
          resolve(new Float32Array(0));
        },
        { once: true },
      );
    }
    queue.push(task);
    pumpQueue();
  });
}
