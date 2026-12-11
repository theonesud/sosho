export interface BlastEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface BlastResult {
  readonly upstream: ReadonlySet<string>;
  readonly downstream: ReadonlySet<string>;
  readonly edgeIds: ReadonlySet<string>;
}

function walk(
  startId: string,
  adjacency: ReadonlyMap<string, readonly { readonly node: string; readonly edgeId: string }[]>,
  maxDepth: number,
  nodes: Set<string>,
  edgeIds: Set<string>,
): void {
  const visited = new Set<string>([startId]);
  let frontier: string[] = [startId];
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next: string[] = [];
    for (const current of frontier) {
      const neighbors = adjacency.get(current) ?? [];
      for (const item of neighbors) {
        edgeIds.add(item.edgeId);
        if (!visited.has(item.node)) {
          visited.add(item.node);
          nodes.add(item.node);
          next.push(item.node);
        }
      }
    }
    frontier = next;
  }
}

export function blastRadius(
  edges: readonly BlastEdge[],
  startId: string,
  maxDepth = 3,
): BlastResult {
  const out = new Map<string, { node: string; edgeId: string }[]>();
  const inc = new Map<string, { node: string; edgeId: string }[]>();
  for (const edge of edges) {
    const outList = out.get(edge.from) ?? [];
    outList.push({ node: edge.to, edgeId: edge.id });
    out.set(edge.from, outList);

    const incList = inc.get(edge.to) ?? [];
    incList.push({ node: edge.from, edgeId: edge.id });
    inc.set(edge.to, incList);
  }

  const upstream = new Set<string>();
  const downstream = new Set<string>();
  const edgeIds = new Set<string>();
  walk(startId, inc, maxDepth, upstream, edgeIds);
  walk(startId, out, maxDepth, downstream, edgeIds);
  return { upstream, downstream, edgeIds };
}
