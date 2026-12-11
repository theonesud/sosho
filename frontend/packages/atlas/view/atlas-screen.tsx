import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { CanvasHost, type CanvasProbe } from "../../../shell/canvas/canvas-host";
import { navigate } from "../../../shell/frame/router";
import type { RouteBase } from "../../../shell/package";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { blastRadius } from "../scene/blast";
import { buildArchitectureGraph, buildDriftGraph, buildHotspotsGraph } from "../scene/layout";
import type { AtlasGraph } from "../scene/types";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasHud } from "./atlas-hud";
import { AtlasInspector } from "./atlas-inspector";
import { AtlasNode, type BlastRole } from "./atlas-node";

function buildGraph(
  snapshot: AtlasSnapshot,
  route: AtlasRoute,
  issuesOnly: boolean,
  query: string,
  showTests: boolean,
  showHints: boolean,
): AtlasGraph {
  const options = { unit: route.unit, issuesOnly, query, showTests, showHints };
  switch (route.view) {
    case "architecture":
      return buildArchitectureGraph(snapshot, options);
    case "drift":
      return buildDriftGraph(snapshot, options);
    case "hotspots":
      return buildHotspotsGraph(snapshot, options);
  }
}

function AtlasLegend() {
  return (
    <div className="atlas-legend float" data-no-pan="" role="note" aria-label="Canvas legend">
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-tone="danger" />
        Error
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-tone="warning" />
        Warning or Uses
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-tone="caller" />
        Called by
      </span>
    </div>
  );
}

function AtlasReady({
  snapshot,
  route,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly route: AtlasRoute;
}) {
  const {
    issuesOnly,
    setIssuesOnly,
    query,
    blastEnabled,
    setBlastEnabled,
    showTests,
    setShowTests,
    showHints,
    setShowHints,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const probe = useRef<CanvasProbe | null>(null);

  const graph = useMemo(
    () => buildGraph(snapshot, route, issuesOnly, query, showTests, showHints),
    [snapshot, route, issuesOnly, query, showTests, showHints],
  );
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  useEffect(() => {
    setSelectedNodeId(route.node);
    setSelectedEdgeId(null);
    if (!route.node) return;
    const target = nodeById.get(route.node);
    if (target) probe.current?.centerOn(target.rect);
  }, [route.node, nodeById]);
  const nodeTitles = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.title])), [graph.nodes]);
  const edgeById = useMemo(() => new Map(graph.edges.map((e) => [e.id, e])), [graph.edges]);

  const activeNode = selectedNodeId ? (nodeById.get(selectedNodeId) ?? null) : null;
  const activeEdge = selectedEdgeId ? (edgeById.get(selectedEdgeId) ?? null) : null;
  const panelOpen = activeNode !== null || activeEdge !== null;

  const blast = useMemo(() => {
    if (!blastEnabled || !activeNode) return null;
    return blastRadius(graph.edges, activeNode.id, 3);
  }, [blastEnabled, activeNode, graph.edges]);

  const markedEdges = useMemo(() => {
    if (!blast) return graph.markedEdges;
    const next = new Set(graph.markedEdges);
    for (const id of blast.edgeIds) next.add(id);
    return next;
  }, [blast, graph.markedEdges]);

  const blastRoleFor = (id: string): BlastRole => {
    if (!blast || !activeNode) return null;
    if (id === activeNode.id) return "selected";
    if (blast.upstream.has(id)) return "upstream";
    if (blast.downstream.has(id)) return "downstream";
    return "dim";
  };

  const focusNode = (id: string) => {
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    const target = nodeById.get(id);
    if (target) probe.current?.centerOn(target.rect);
  };

  const drillUnit = (unit: string) => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    navigate({ kind: "atlas", view: route.view, unit, node: null });
  };

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        route={route}
        issuesOnly={issuesOnly}
        onIssuesOnlyChange={setIssuesOnly}
        showTests={showTests}
        onShowTestsChange={setShowTests}
        showHints={showHints}
        onShowHintsChange={setShowHints}
        nodeCount={graph.nodes.length}
        edgeCount={graph.edges.length}
      />
      {graph.nodes.length === 0 ? (
        <div className="atlas-state">
          <p>No nodes match the current filter.</p>
          <Button type="button" onClick={() => setIssuesOnly(false)}>
            Show all nodes
          </Button>
        </div>
      ) : (
        <CanvasHost
          probe={probe}
          scene={graph.scene}
          fitScene={graph.scene}
          viewKey={`${route.view}:${route.unit ?? ""}`}
          interactions={null}
          panelOpen={panelOpen}
          selectedEdge={selectedEdgeId}
          markedEdges={markedEdges}
          onSelectEdge={(id) => {
            setSelectedEdgeId(id);
            setSelectedNodeId(null);
          }}
          onClear={() => {
            setSelectedNodeId(null);
            setSelectedEdgeId(null);
          }}
          onMoveNode={null}
          selectedNodes={activeNode ? [activeNode.id] : []}
          overlay={null}
          help={<AtlasLegend />}
        >
          {() =>
            graph.nodes.map((node) => (
              <AtlasNode
                key={node.id}
                node={node}
                selected={activeNode?.id === node.id}
                blastRole={blastRoleFor(node.id)}
                onSelect={() => {
                  setSelectedNodeId(node.id);
                  setSelectedEdgeId(null);
                }}
              />
            ))
          }
        </CanvasHost>
      )}
      <div className="panel-slot" data-open={panelOpen ? "" : undefined} inert={!panelOpen}>
        <AtlasInspector
          snapshot={snapshot}
          node={activeNode}
          edge={activeEdge}
          blast={blast}
          blastEnabled={blastEnabled}
          onBlastEnabledChange={setBlastEnabled}
          showHints={showHints}
          nodeTitles={nodeTitles}
          onFocusNode={focusNode}
          onDrillUnit={drillUnit}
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
  return <AtlasReady snapshot={state.snapshot} route={route} />;
}
