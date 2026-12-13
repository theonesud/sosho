import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RouteBase } from "../../../shell/package";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { blastRadius } from "../scene/blast";
import { buildUnifiedGraph } from "../scene/layout";
import { buildViewGraph, visibleEdgesFor } from "../scene/view-graph";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasCanvas, type AtlasCanvasProbe } from "./atlas-canvas";
import { AtlasHud } from "./atlas-hud";
import { AtlasInspector } from "./atlas-inspector";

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
    visibleKinds,
    toggleKind,
    groupBy,
    setGroupBy,
    hideTests,
    setHideTests,
    focusMode,
    setFocusMode,
    localOverrides,
    toggleLocalKind,
    clearLocalOverrides,
    clearAllFilters,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [traceLensId, setTraceLensId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [tidyNonce, setTidyNonce] = useState(0);
  const probe = useRef<AtlasCanvasProbe | null>(null);

  const baseGraph = useMemo(() => buildUnifiedGraph(snapshot), [snapshot]);
  const { graph, highlightedNodes, childKindCounts } = useMemo(
    () =>
      buildViewGraph(baseGraph, {
        visibleKinds,
        groupBy,
        hideTests,
        focusMode,
        localOverrides,
        activeIssues,
        query,
      }),
    [baseGraph, visibleKinds, groupBy, hideTests, focusMode, localOverrides, activeIssues, query],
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
        hoveredNodeId,
        blastEdgeIds: blast?.edgeIds ?? null,
        activeIssues,
      }),
    [graph, activeNode, traceLensId, hoveredNodeId, blast, activeIssues],
  );
  const visibleEdgeIds = useMemo(() => new Set(scene.edges.map((e) => e.id)), [scene.edges]);

  const focusNode = (id: string) => {
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    const target = nodeById.get(id);
    if (target) probe.current?.centerOn(target.rect);
  };

  const layoutKey = `${groupBy}:${focusMode}:${hideTests}:${tidyNonce}`;

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        visibleKinds={visibleKinds}
        onToggleKind={toggleKind}
        groupBy={groupBy}
        onGroupByChange={setGroupBy}
        hideTests={hideTests}
        onHideTestsChange={setHideTests}
        focusMode={focusMode}
        onFocusModeChange={setFocusMode}
        hasActiveFilter={activeIssues.size > 0 || query.trim().length > 0}
        totalNodes={graph.nodes.length}
        highlightedCount={highlightedNodes ? highlightedNodes.size : null}
      />
      <AtlasCanvas
        probe={probe}
        graph={graph}
        layoutKey={layoutKey}
        highlightedNodes={highlightedNodes}
        selectedNodeId={activeNode?.id ?? null}
        hoveredNodeId={hoveredNodeId}
        traceLensId={traceLensId}
        selectedEdgeId={selectedEdgeId}
        visibleEdgeIds={visibleEdgeIds}
        blast={blast}
        panelOpen={panelOpen}
        visibleKinds={visibleKinds}
        localOverrides={localOverrides}
        childKindCounts={childKindCounts}
        blastEnabled={blastEnabled}
        onHoverNode={setHoveredNodeId}
        onToggleTraceLens={(id) => setTraceLensId((cur) => (cur === id ? null : id))}
        onScaleChange={() => undefined}
        onToggleBlast={() => setBlastEnabled(!blastEnabled)}
        onToggleLocalKind={toggleLocalKind}
        onClearLocalOverrides={clearLocalOverrides}
        onTidy={() => setTidyNonce((n) => n + 1)}
        onClearFilters={clearAllFilters}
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
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={setBlastEnabled}
          visibleKinds={visibleKinds}
          localOverrides={localOverrides}
          childCounts={activeNode ? childKindCounts.get(activeNode.id) : undefined}
          onToggleLocalKind={toggleLocalKind}
          onClearLocalOverrides={clearLocalOverrides}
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
        <code className="atlas-cmd">cd atlas && uv run atlas sync --deep</code>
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
