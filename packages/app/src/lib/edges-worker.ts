import * as THREE from "three";

interface ExtractEdgesRequest {
  id: number;
  positions: Float32Array;
  indices: Uint32Array;
  thresholdDeg: number;
}

interface ExtractEdgesSuccess {
  id: number;
  edgePositions: Float32Array;
}

interface ExtractEdgesError {
  id: number;
  error: string;
}

self.onmessage = (e: MessageEvent<ExtractEdgesRequest>) => {
  const { id, positions, indices, thresholdDeg } = e.data;
  const geo = new THREE.BufferGeometry();
  let edges: THREE.EdgesGeometry | null = null;
  try {
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    edges = new THREE.EdgesGeometry(geo, thresholdDeg);
    const attr = edges.attributes["position"];
    const edgePositions = attr
      ? new Float32Array(attr.array as ArrayLike<number>)
      : new Float32Array(0);
    const msg: ExtractEdgesSuccess = { id, edgePositions };
    (self as unknown as Worker).postMessage(msg, [edgePositions.buffer]);
  } catch (err) {
    const msg: ExtractEdgesError = { id, error: String(err) };
    (self as unknown as Worker).postMessage(msg);
  } finally {
    edges?.dispose();
    geo.dispose();
  }
};
