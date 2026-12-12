import { Button } from "@ui-sdk/react/button";
import { useEffect, useMemo, useRef, useState } from "react";
import { CanvasHost, type CanvasProbe } from "../../../shell/canvas/canvas-host";
import type { Point } from "../../../shell/canvas/scene";
import type { MoveNodes } from "../../../shell/canvas/use-node-drag";
import { navigate } from "../../../shell/frame/router";
import type { RouteBase } from "../../../shell/package";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { blastRadius } from "../scene/blast";
import { applyNodeOffsets, visibleEdgesFor } from "../scene/dagre";
import { buildUnifiedGraph } from "../scene/layout";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasHud } from "./atlas-hud";
import { AtlasInspector } from "./atlas-inspector";
import { AtlasNode, type BlastRole } from "./atlas-node";

function AtlasLegend() {
  return (
    <div className="atlas-legend float" data-no-pan="" role="note" aria-label="Canvas legend">
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="folder" />
        Folder
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="file" />
        File
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="class" />
        Class
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="function" />
        Function
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="variable" />
        Variable
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-tone="danger" />
        Error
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
    showAllWires,
    setShowAllWires,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [offsets, setOffsets] = useState<ReadonlyMap<string, Point>>(() => new Map());
  const dragStart = useRef<ReadonlyMap<string, Point>>(new Map());
  const offsetsRef = useRef(offsets);
  offsetsRef.current = offsets;
  const probe = useRef<CanvasProbe | null>(null);

  const baseGraph = useMemo(
    () => buildUnifiedGraph(snapshot, { unit: route.unit, file: route.file, query }),
    [snapshot, route.unit, route.file, query],
  );
  const graph = useMemo(() => applyNodeOffsets(baseGraph, offsets), [baseGraph, offsets]);
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);

  useEffect(() => {
    setSelectedNodeId(route.node);
    setSelectedEdgeId(null);
    if (!route.node) return;
    const target = nodeById.get(route.node);
    if (target) probe.current?.centerOn(target.rect);
  }, [route.node, nodeById]);

  const moveNodes = useMemo<MoveNodes>(
    () => ({
      begin: () => {
        dragStart.current = offsetsRef.current;
      },
      move: (origins, delta) => {
        const next = new Map(dragStart.current);
        for (const id of origins.keys()) {
          const base = dragStart.current.get(id) ?? { x: 0, y: 0 };
          next.set(id, { x: base.x + delta.x, y: base.y + delta.y });
        }
        setOffsets(next);
      },
      commit: () => {},
      cancel: () => {
        setOffsets(dragStart.current);
      },
    }),
    [],
  );

  const nodeTitles = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.title])), [graph.nodes]);
  const edgeById = useMemo(() => new Map(graph.depEdges.map((e) => [e.id, e])), [graph.depEdges]);

  const activeNode = selectedNodeId ? (nodeById.get(selectedNodeId) ?? null) : null;
  const activeEdge = selectedEdgeId ? (edgeById.get(selectedEdgeId) ?? null) : null;
  const panelOpen = activeNode !== null || activeEdge !== null;

  const blast = useMemo(() => {
    if (!blastEnabled || !activeNode) return null;
    return blastRadius(graph.depEdges, activeNode.id, 3);
  }, [blastEnabled, activeNode, graph.depEdges]);

  const { scene, markedEdges } = useMemo(
    () =>
      visibleEdgesFor(graph, {
        selectedNodeId: activeNode?.id ?? null,
        blastEdgeIds: blast?.edgeIds ?? null,
        showAllWires,
      }),
    [graph, activeNode, blast, showAllWires],
  );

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

  const drillUnit = (unit: string, focusNodeId?: string) => {
    setSelectedNodeId(focusNodeId ?? null);
    setSelectedEdgeId(null);
    navigate({ kind: "atlas", unit, file: null, node: focusNodeId ?? null });
  };

  const drillFile = (file: string, unit?: string) => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    navigate({ kind: "atlas", unit: unit ?? route.unit, file, node: null });
  };

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        route={route}
        issuesOnly={issuesOnly}
        onIssuesOnlyChange={setIssuesOnly}
        showAllWires={showAllWires}
        onShowAllWiresChange={setShowAllWires}
        nodeCount={graph.nodes.length}
        edgeCount={scene.edges.length}
      />
      {graph.nodes.length === 0 ? (
        <div className="atlas-state">
          <p>No nodes match the filter.</p>
        </div>
      ) : (
        <CanvasHost
          probe={probe}
          scene={scene}
          fitScene={baseGraph.scene}
          viewKey={`${route.unit ?? ""}:${route.file ?? ""}`}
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
          onMoveNode={moveNodes}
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
                dimmed={issuesOnly && node.severity === "ok"}
                blastRole={blastRoleFor(node.id)}
                onSelect={() => {
                  setSelectedNodeId(node.id);
                  setSelectedEdgeId(null);
                }}
                onDrillUnit={node.kind === "folder" && node.unit ? drillUnit : undefined}
                onDrillFile={
                  node.kind === "file" && node.filePath && !route.file ? drillFile : undefined
                }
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
          nodeTitles={nodeTitles}
          onFocusNode={focusNode}
          onDrillUnit={drillUnit}
          onDrillFile={drillFile}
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
  return (
    <AtlasReady
      key={`${route.unit ?? ""}:${route.file ?? ""}`}
      snapshot={state.snapshot}
      route={route}
    />
  );
}
