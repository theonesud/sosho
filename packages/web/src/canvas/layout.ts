import dagre from "@dagrejs/dagre";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Edge, Node } from "../api/schema";
import { edgeLabelled, minNodeHeight, outputNames, outputReach } from "../state/branches";
import { edgeKey } from "../state/graph";
import type { Rect, Size } from "./geometry";

const LABEL_SIZE = { width: 72, height: 18 };

export interface CanvasLayout {
  readonly rects: ReadonlyMap<string, Rect>;
  readonly width: number;
  readonly height: number;
}

function inBranchOrder(nodes: readonly Node[], edges: readonly Edge[]): readonly Edge[] {
  const names = new Map(nodes.map((node) => [node.id, outputNames(node)]));
  const rank = (edge: Edge): number => {
    const at = edge.when ? (names.get(edge.source)?.indexOf(edge.when) ?? -1) : -1;
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const bySource = new Map<string, { edge: Edge; at: number }[]>();
  edges.forEach((edge, at) => {
    const group = bySource.get(edge.source) ?? [];
    group.push({ edge, at });
    bySource.set(edge.source, group);
  });
  return [...bySource.values()].flatMap((group) =>
    group.sort((a, b) => rank(b.edge) - rank(a.edge) || a.at - b.at).map((item) => item.edge),
  );
}

export function layoutGraph(
  nodes: readonly Node[],
  edges: readonly Edge[],
  sizes: SizeMap,
): CanvasLayout {
  const graph = new dagre.graphlib.Graph({ multigraph: true });
  graph.setGraph({
    rankdir: "LR",
    nodesep: 24,
    ranksep: 56,
    marginx: 32,
    marginy: 32,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    const size = sizes.get(node.id) ?? DEFAULT_SIZE;
    graph.setNode(node.id, {
      width: size.width + outputReach(node),
      height: Math.max(size.height, minNodeHeight(node)),
    });
  }
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const edge of inBranchOrder(nodes, edges)) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    const label = edgeLabelled(edge, byId.get(edge.source)) ? { ...LABEL_SIZE, labelpos: "c" } : {};
    const [from, to] = edge.loop ? [edge.target, edge.source] : [edge.source, edge.target];
    graph.setEdge(from, to, label, edgeKey(edge));
  }
  dagre.layout(graph);

  const rects = new Map<string, Rect>();
  for (const node of nodes) {
    const placed = graph.node(node.id);
    const reach = outputReach(node);
    rects.set(node.id, {
      x: placed.x - placed.width / 2,
      y: placed.y - placed.height / 2,
      width: placed.width - reach,
      height: placed.height,
    });
  }
  const size = graph.graph();
  return { rects, width: size.width ?? 0, height: size.height ?? 0 };
}

type SizeMap = ReadonlyMap<string, Size>;

const DEFAULT_SIZE: Size = { width: 176, height: 52 };

export function sizesEqual(a: SizeMap, b: SizeMap): boolean {
  if (a.size !== b.size) return false;
  for (const [id, size] of a) {
    const other = b.get(id);
    if (!other || other.width !== size.width || other.height !== size.height) return false;
  }
  return true;
}

export function pruneSizes(sizes: SizeMap, ids: ReadonlySet<string>): SizeMap {
  const kept = [...sizes].filter(([id]) => ids.has(id));
  return kept.length === sizes.size ? sizes : new Map(kept);
}

function roundSize(width: number, height: number): Size {
  return { width: Math.round(width), height: Math.round(height) };
}

type RefCallback = (element: HTMLElement | null) => void;

function useNodeSizes() {
  const [state, setState] = useState<{ sizes: SizeMap; version: number }>({
    sizes: new Map(),
    version: 0,
  });
  const observer = useRef<ResizeObserver | null>(null);
  const ids = useRef(new Map<Element, string>());
  const refs = useRef(new Map<string, RefCallback>());

  useEffect(() => {
    const instance = new ResizeObserver((entries) => {
      setState((current) => {
        const next = new Map(current.sizes);
        for (const entry of entries) {
          const id = ids.current.get(entry.target);
          const box = entry.borderBoxSize[0];
          if (id === undefined || !box) continue;
          next.set(id, roundSize(box.inlineSize, box.blockSize));
        }
        if (sizesEqual(current.sizes, next)) return current;
        return { sizes: next, version: current.version + 1 };
      });
    });
    observer.current = instance;
    for (const element of ids.current.keys()) instance.observe(element);
    return () => {
      instance.disconnect();
      observer.current = null;
    };
  }, []);

  const prune = useCallback((ids: ReadonlySet<string>) => {
    setState((current) => {
      const sizes = pruneSizes(current.sizes, ids);
      return sizes === current.sizes ? current : { sizes, version: current.version + 1 };
    });
    for (const id of refs.current.keys()) if (!ids.has(id)) refs.current.delete(id);
  }, []);

  const sizeRef = useCallback((id: string): RefCallback => {
    const cached = refs.current.get(id);
    if (cached) return cached;
    let current: HTMLElement | null = null;
    const callback: RefCallback = (element) => {
      if (current) {
        observer.current?.unobserve(current);
        ids.current.delete(current);
      }
      current = element;
      if (element) {
        ids.current.set(element, id);
        observer.current?.observe(element);
      }
    };
    refs.current.set(id, callback);
    return callback;
  }, []);

  return { sizes: state.sizes, version: state.version, sizeRef, prune };
}

export function useCanvasLayout(nodes: readonly Node[], edges: readonly Edge[]) {
  const { sizes, version, sizeRef, prune } = useNodeSizes();
  useEffect(() => prune(new Set(nodes.map((node) => node.id))), [nodes, prune]);
  const layout = useMemo(() => layoutGraph(nodes, edges, sizes), [nodes, edges, sizes]);
  return { layout, version, sizeRef };
}
