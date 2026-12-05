import type { Scene, SceneAnchor, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import { wireKey } from "../model/workflow-ops";
import { dotPoint, type GraphLayout, wireEnds } from "./layout";

function nodesOf(layout: GraphLayout): ReadonlyMap<string, SceneNode> {
  const nodes = new Map<string, SceneNode>();
  for (const place of layout.order) {
    const rect = layout.nodes.get(place.path)?.rect;
    if (rect) nodes.set(place.path, { id: place.path, rect, boxable: place.depth === 0 });
  }
  return nodes;
}

function anchorsOf(layout: GraphLayout): readonly SceneAnchor[] {
  const anchors: SceneAnchor[] = [];
  for (const place of layout.order) {
    const node = layout.nodes.get(place.path);
    if (place.scope !== 0 || !node) continue;
    for (const side of ["in", "out"] as const) {
      for (const row of side === "in" ? node.inputs : node.outputs) {
        const point = dotPoint(layout, place.path, side, row.path);
        if (point) anchors.push({ node: place.path, port: row.path, side, point });
      }
    }
  }
  return anchors;
}

function edgesOf(layout: GraphLayout): readonly SceneEdge[] {
  return layout.scopes.flatMap((scope) =>
    scope.workflow.wires.flatMap((wire) => {
      const ends = wireEnds(layout, wire, scope.prefix);
      if (!ends) return [];
      return [
        {
          id: `${scope.prefix}${wireKey(wire)}`,
          from: ends.from,
          to: ends.to,
          selectable: scope.prefix === "",
          inner: scope.prefix !== "",
          dangling: ends.dangling,
        },
      ];
    }),
  );
}

export function sceneOf(layout: GraphLayout): Scene {
  return {
    nodes: nodesOf(layout),
    edges: edgesOf(layout),
    anchors: anchorsOf(layout),
    size: { width: layout.width, height: layout.height },
  };
}
