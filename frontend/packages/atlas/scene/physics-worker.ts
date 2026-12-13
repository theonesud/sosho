import { PhysicsSimulation, type RawNode } from "./physics";
import type { AtlasGraphEdge } from "./types";

export type WorkerRequest =
  | {
      readonly type: "init";
      readonly rawNodes: readonly RawNode[];
      readonly depEdges: readonly AtlasGraphEdge[];
      readonly initialPositions?: Float32Array;
    }
  | { readonly type: "dragNode"; readonly id: string; readonly x: number; readonly y: number }
  | {
      readonly type: "dragContainer";
      readonly id: string;
      readonly dx: number;
      readonly dy: number;
    }
  | { readonly type: "releaseDrag"; readonly id?: string }
  | { readonly type: "tidy" }
  | { readonly type: "stop" };

export type WorkerResponse = {
  readonly type: "positions";
  readonly buffer: Float32Array;
  readonly settled: boolean;
};

let sim: PhysicsSimulation | null = null;
let timerId: ReturnType<typeof setTimeout> | null = null;

function clearLoop(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function postPositions(): void {
  if (!sim) return;
  const buffer = sim.positionsBuffer();
  self.postMessage({ type: "positions", buffer, settled: sim.settled } satisfies WorkerResponse, {
    transfer: [buffer.buffer],
  });
}

function tickLoop(): void {
  clearLoop();
  if (!sim) return;
  const active = sim.step(0.28);
  postPositions();
  if (active) {
    timerId = setTimeout(tickLoop, 16);
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === "init") {
    clearLoop();
    sim = new PhysicsSimulation(msg.rawNodes, msg.depEdges);
    if (msg.initialPositions) {
      sim.applyPositionsBuffer(msg.initialPositions);
      sim.settled = true;
    } else {
      sim.settle(90);
    }
    postPositions();
    return;
  }
  if (!sim) return;
  if (msg.type === "dragNode") {
    sim.dragNode(msg.id, msg.x, msg.y);
    if (timerId === null) tickLoop();
    return;
  }
  if (msg.type === "dragContainer") {
    sim.dragContainer(msg.id, msg.dx, msg.dy);
    if (timerId === null) tickLoop();
    return;
  }
  if (msg.type === "releaseDrag") {
    sim.releaseDrag(msg.id);
    if (timerId === null) tickLoop();
    return;
  }
  if (msg.type === "tidy") {
    sim.settle(60);
    postPositions();
    return;
  }
  if (msg.type === "stop") {
    clearLoop();
  }
};
