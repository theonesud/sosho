import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { isTextTarget } from "../../../shell/canvas/camera-input";
import type { RouteBase } from "../../../shell/package";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { blastRadius } from "../scene/blast";
import { buildRawAtlasData } from "../scene/layout";
import type { AtlasLocalOverrides } from "../scene/types";
import {
  buildViewGraphFromRaw,
  DEFAULT_VISIBLE_KINDS,
  matchingRawNodeIds,
  visibleEdgesFor,
} from "../scene/view-graph";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasCanvas, type AtlasCanvasProbe } from "./atlas-canvas";
import { AtlasHud } from "./atlas-hud";
import { AtlasInspector } from "./atlas-inspector";

const EMPTY_LOCAL_OVERRIDES: AtlasLocalOverrides = new Map();

function AtlasReady({
  snapshot,
  route,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly route: AtlasRoute;
}) {
  const {
    activeIssues,
    query,
    blastEnabled,
    setBlastEnabled,
    hideTests,
    setHideTests,
    edgeLayer,
    setEdgeLayer,
    tourIndex,
    setTourTotal,
    stepTour,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [traceLensId, setTraceLensId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [tidyNonce, setTidyNonce] = useState(0);
  const probe = useRef<AtlasCanvasProbe | null>(null);

  const rawData = useMemo(() => buildRawAtlasData(snapshot), [snapshot]);
  const highlightedNodes = useMemo(
    () => matchingRawNodeIds(rawData.rawNodes, activeIssues, query),
    [rawData.rawNodes, activeIssues, query],
  );
  const graph = useMemo(
    () =>
      buildViewGraphFromRaw(rawData, {
        visibleKinds: DEFAULT_VISIBLE_KINDS,
        groupBy: "folders",
        hideTests,
        focusMode: false,
        localOverrides: EMPTY_LOCAL_OVERRIDES,
        matched: null,
      }),
    [rawData, hideTests],
  );
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
  const nodeTitles = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.title])), [graph.nodes]);
  const edgeById = useMemo(() => new Map(graph.depEdges.map((e) => [e.id, e])), [graph.depEdges]);

  useEffect(() => {
    setSelectedNodeId(route.node);
    setSelectedEdgeId(null);
    if (!route.node) return;
    const target = nodeById.get(route.node);
    if (target) probe.current?.centerOn(target.rect);
  }, [route.node, nodeById]);

  const activeNode = selectedNodeId ? (nodeById.get(selectedNodeId) ?? null) : null;
  const activeEdge = selectedEdgeId ? (edgeById.get(selectedEdgeId) ?? null) : null;
  const panelOpen = activeNode !== null || activeEdge !== null;

  const blast = useMemo(() => {
    if (!blastEnabled || !activeNode) return null;
    return blastRadius(graph.depEdges, activeNode.id, 3);
  }, [blastEnabled, activeNode, graph.depEdges]);

  const { scene } = useMemo(
    () =>
      visibleEdgesFor(graph, {
        selectedNodeId: traceLensId ?? activeNode?.id ?? null,
        blastEdgeIds: blast?.edgeIds ?? null,
        activeIssues,
        edgeLayer,
      }),
    [graph, activeNode, traceLensId, blast, activeIssues, edgeLayer],
  );
  const visibleEdgeIds = useMemo(() => new Set(scene.edges.map((e) => e.id)), [scene.edges]);

  const tourTargets = useMemo(() => {
    if (!highlightedNodes) return [];
    return graph.nodes.filter((n) => n.kind !== "folder" && highlightedNodes.has(n.id));
  }, [graph.nodes, highlightedNodes]);

  useEffect(() => {
    setTourTotal(tourTargets.length);
  }, [tourTargets.length, setTourTotal]);

  const prevTourRef = useRef<{ index: number; len: number }>({ index: 0, len: 0 });
  useEffect(() => {
    if (tourTargets.length === 0) {
      prevTourRef.current = { index: 0, len: 0 };
      return;
    }
    const prev = prevTourRef.current;
    const indexChanged = prev.index !== tourIndex && prev.len === tourTargets.length;
    prevTourRef.current = { index: tourIndex, len: tourTargets.length };
    if (!indexChanged) return;
    const target = tourTargets[tourIndex];
    if (!target) return;
    setSelectedNodeId(target.id);
    setSelectedEdgeId(null);
    probe.current?.centerOn(target.rect, 1.15);
  }, [tourIndex, tourTargets]);

  useEffect(() => {
    if (tourTargets.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "j") {
        event.preventDefault();
        stepTour(1);
      } else if (key === "k") {
        event.preventDefault();
        stepTour(-1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tourTargets.length, stepTour]);

  const focusNode = (id: string) => {
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    const target = nodeById.get(id);
    if (target) probe.current?.centerOn(target.rect);
  };

  const layoutKey = `${hideTests}:${tidyNonce}`;

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        edgeLayer={edgeLayer}
        onEdgeLayerChange={setEdgeLayer}
        hideTests={hideTests}
        onHideTestsChange={setHideTests}
        totalNodes={graph.nodes.length}
        highlightedCount={highlightedNodes ? highlightedNodes.size : null}
      />
      <AtlasCanvas
        probe={probe}
        graph={graph}
        layoutKey={layoutKey}
        highlightedNodes={highlightedNodes}
        selectedNodeId={activeNode?.id ?? null}
        traceLensId={traceLensId}
        selectedEdgeId={selectedEdgeId}
        visibleEdgeIds={visibleEdgeIds}
        blast={blast}
        panelOpen={panelOpen}
        onToggleTraceLens={(id) => setTraceLensId((cur) => (cur === id ? null : id))}
        onTidy={() => setTidyNonce((n) => n + 1)}
        onSelectNode={(id) => {
          setSelectedNodeId(id);
          setSelectedEdgeId(null);
        }}
        onSelectEdge={(id) => {
          setSelectedEdgeId(id);
          setSelectedNodeId(null);
        }}
        onClear={() => {
          setTraceLensId(null);
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }}
      />
      <div className="panel-slot" data-open={panelOpen ? "" : undefined} inert={!panelOpen}>
        <AtlasInspector
          snapshot={snapshot}
          node={activeNode}
          edge={activeEdge}
          depEdges={graph.depEdges}
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={setBlastEnabled}
          nodeTitles={nodeTitles}
          onFocusNode={focusNode}
          onClose={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
        />
      </div>
    </div>
  );
}

export function AtlasScreen({ route }: { readonly route: RouteBase }) {
  const { state, refresh } = useAtlas();
  if (!isAtlasRoute(route)) return null;

  if (state.kind === "loading") {
    return (
      <div className="atlas-state" aria-busy="true">
        <p>Loading Atlas snapshot...</p>
      </div>
    );
  }
  if (state.kind === "missing") {
    return (
      <div className="atlas-state">
        <h2>Atlas snapshot not found</h2>
        <p>{state.message}</p>
        <code className="atlas-cmd">atlas sync --deep</code>
        <Button type="button" onClick={refresh}>
          Retry
        </Button>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="atlas-state">
        <h2>Failed to load Atlas snapshot</h2>
        <p>{state.message}</p>
        <Button type="button" onClick={refresh}>
          Retry
        </Button>
      </div>
    );
  }
  return <AtlasReady key="atlas" snapshot={state.snapshot} route={route} />;
}
