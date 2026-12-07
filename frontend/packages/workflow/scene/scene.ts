import type { Rect, Scene, SceneAnchor, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import { wireKey } from "../model/workflow-ops";
import { dotPoint, type GraphLayout, ROOT_MARGIN, wireEnds } from "./layout";

function nodesOf(layout: GraphLayout): ReadonlyMap<string, SceneNode> {
  const nodes = new Map<string, SceneNode>();
  for (const place of layout.order) {
    const rect = layout.nodes.get(place.path)?.rect;
    if (rect)
      nodes.set(place.path, {
        id: place.path,
        rect,
        boxable: place.depth === 0,
      });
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
          via: ends.via,
          blend: ends.blend,
          fromBox: ends.fromBox,
          toBox: ends.toBox,
          selectable: scope.prefix === "",
          inner: scope.prefix !== "",
          dangling: ends.dangling,
        },
      ];
    }),
  );
}

function boundsOf(layout: GraphLayout): Rect {
  const rects = [...layout.nodes.values()].map((node) => node.rect);
  if (rects.length === 0) return { x: 0, y: 0, width: layout.width, height: layout.height };
  const left = Math.min(...rects.map((rect) => rect.x)) - ROOT_MARGIN;
  const top = Math.min(...rects.map((rect) => rect.y)) - ROOT_MARGIN;
  const right = Math.max(...rects.map((rect) => rect.x + rect.width)) + ROOT_MARGIN;
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height)) + ROOT_MARGIN;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function sceneOf(layout: GraphLayout): Scene {
  return {
    nodes: nodesOf(layout),
    edges: edgesOf(layout),
    anchors: anchorsOf(layout),
    bounds: boundsOf(layout),
  };
}
