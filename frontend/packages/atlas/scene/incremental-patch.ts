import type { Rect, SceneEdge } from "../../../shell/canvas/scene";
import { worstSeverity } from "./hulls";
import type { RawAtlasData } from "./layout";
import type { RawNode } from "./physics";
import type { AtlasBadge, AtlasGraph, AtlasGraphEdge, AtlasGraphNode } from "./types";

function badgesEqual(a: readonly AtlasBadge[], b: readonly AtlasBadge[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ai = a[i];
    const bi = b[i];
    if (!ai || !bi || ai.label !== bi.label || ai.tone !== bi.tone) return false;
  }
  return true;
}

function setsEqual<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function isNodeUnchanged(prev: AtlasGraphNode, next: RawNode): boolean {
  return (
    prev.title === next.title &&
    prev.subtitle === next.subtitle &&
    prev.severity === next.severity &&
    prev.apiTone === next.apiTone &&
    prev.hotspotScore === next.hotspotScore &&
    prev.isDead === next.isDead &&
    prev.isGod === next.isGod &&
    prev.loc === next.loc &&
    prev.fanIn === next.fanIn &&
    prev.fanOut === next.fanOut &&
    badgesEqual(prev.badges, next.badges) &&
    setsEqual(prev.issues, next.issues)
  );
}

export function buildSceneEdgesFromRects(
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

export function patchAtlasGraph(prev: AtlasGraph, nextRaw: RawAtlasData): AtlasGraph | null {
  if (prev.nodes.length !== nextRaw.rawNodes.length) return null;
  const prevById = new Map(prev.nodes.map((n) => [n.id, n]));
  const nodes: AtlasGraphNode[] = [];
  for (const raw of nextRaw.rawNodes) {
    const prevNode = prevById.get(raw.id);
    if (!prevNode || prevNode.kind !== raw.kind || prevNode.parentId !== raw.parentId) {
      return null;
    }
    if (isNodeUnchanged(prevNode, raw)) {
      nodes.push(prevNode);
    } else {
      nodes.push({
        ...raw,
        rect: prevNode.rect,
        ...(prevNode.radius !== undefined ? { radius: prevNode.radius } : {}),
      });
    }
  }
  const rects = new Map(nodes.map((n) => [n.id, n.rect]));
  const edges = buildSceneEdgesFromRects(nextRaw.depEdges, rects);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hulls = prev.hulls.map((hull) => {
    let severity = byId.get(hull.id)?.severity ?? hull.severity;
    let issueCount = byId.get(hull.id)?.issues.size ?? 0;
    for (const memberId of new Set(hull.memberIds)) {
      if (memberId === hull.id) continue;
      const member = byId.get(memberId);
      if (!member) continue;
      severity = worstSeverity(severity, member.severity);
      issueCount += member.issues.size;
    }
    return severity === hull.severity && issueCount === hull.issueCount
      ? hull
      : { ...hull, severity, issueCount };
  });
  const sameHulls = hulls.every((hull, i) => hull === prev.hulls[i]);
  return {
    ...prev,
    nodes,
    hulls: sameHulls ? prev.hulls : hulls,
    depEdges: nextRaw.depEdges,
    scene: { ...prev.scene, edges },
  };
}
