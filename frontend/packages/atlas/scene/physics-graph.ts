import type { Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import {
  buildFileHulls,
  buildFolderHulls,
  buildSymbolContainerHulls,
  type HullBuildContext,
} from "./hulls";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasHull } from "./types";

export interface GraphSimSource extends HullBuildContext {
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly bodies: readonly (HullBuildContext["bodies"][number] & { readonly radius: number })[];
}

function buildSceneEdges(
  depEdges: readonly AtlasGraphEdge[],
  rects: ReadonlyMap<string, Rect>,
): SceneEdge[] {
  const sceneEdges: SceneEdge[] = [];
  for (const e of depEdges) {
    const fb = rects.get(e.from);
    const tb = rects.get(e.to);
    if (!fb || !tb) continue;
    sceneEdges.push({
      id: e.id,
      from: { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 },
      to: { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 },
      via: [],
      fromBox: fb,
      toBox: tb,
      selectable: true,
      inner: false,
      blend: 0,
      dangling: false,
    });
  }
  return sceneEdges;
}

export function buildAtlasGraphFromSim(sim: GraphSimSource): AtlasGraph {
  const rawById = new Map(sim.rawNodes.map((n) => [n.id, n]));
  const symbolContainerHulls = buildSymbolContainerHulls(sim, rawById);
  const fileHulls = buildFileHulls(sim, symbolContainerHulls);
  const folderHulls = buildFolderHulls(sim, rawById, fileHulls);
  const hulls: AtlasHull[] = [
    ...folderHulls,
    ...fileHulls.values(),
    ...symbolContainerHulls.values(),
  ];

  const hullById = new Map(hulls.map((h) => [h.id, h]));
  const nodes: AtlasGraphNode[] = [];
  const sceneNodes = new Map<string, SceneNode>();
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < sim.rawNodes.length; i += 1) {
    const raw = sim.rawNodes[i];
    const b = sim.bodies[i];
    if (!raw || !b) continue;
    const hull = hullById.get(raw.id);
    const rect: Rect = hull
      ? hull.bounds
      : { x: b.x - b.radius, y: b.y - b.radius, width: b.radius * 2, height: b.radius * 2 };
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
    if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
    if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
    nodes.push({ ...raw, rect, radius: b.radius });
    sceneNodes.set(raw.id, { id: raw.id, rect, boxable: raw.kind !== "folder" });
  }

  const rects = new Map(nodes.map((n) => [n.id, n.rect]));
  const sceneEdges = buildSceneEdges(sim.depEdges, rects);
  const width = Number.isFinite(minX) ? Math.max(400, maxX - minX + 160) : 800;
  const height = Number.isFinite(minY) ? Math.max(300, maxY - minY + 160) : 600;
  const originX = Number.isFinite(minX) ? minX - 80 : 0;
  const originY = Number.isFinite(minY) ? minY - 80 : 0;
  const scene: Scene = {
    nodes: sceneNodes,
    edges: sceneEdges,
    anchors: [],
    bounds: { x: originX, y: originY, width, height },
  };
  return {
    scene,
    nodes,
    hulls,
    edges: [],
    depEdges: sim.depEdges,
    markedEdges: new Set<string>(),
  };
}
