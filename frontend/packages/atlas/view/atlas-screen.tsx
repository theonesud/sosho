import { Button } from "@ui-sdk/react/button";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { frameQueue } from "../../../shell/canvas/camera";
import { isTextTarget } from "../../../shell/canvas/camera-input";
import type { RouteBase } from "../../../shell/package";
import { buildFindingsIndex } from "../model/findings-index";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { buildGraphRenderIndex } from "../scene/hit-index";
import { buildRawAtlasData, collectIssueCounts } from "../scene/layout";
import { buildAtlasGraphFromSim, type PhysicsSimulation } from "../scene/physics";
import type { AtlasGraph } from "../scene/types";
import {
  bundleVisibleEdges,
  createViewPhysicsSim,
  matchingRawNodeIds,
  visibleEdgesFor,
} from "../scene/view-graph";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasCanvas, type AtlasCanvasProbe } from "./atlas-canvas";
import { AtlasHud } from "./atlas-hud";
import { AtlasInspector } from "./atlas-inspector";

function useLivePhysics(
  sim: PhysicsSimulation,
  settledGraph: AtlasGraph,
): { readonly graph: AtlasGraph; readonly wake: () => void } {
  const [graph, setGraph] = useState<AtlasGraph>(settledGraph);
  const simRef = useRef(sim);
  simRef.current = sim;
  const queueRef = useRef<ReturnType<typeof frameQueue<number>> | null>(null);

  if (!queueRef.current) {
    queueRef.current = frameQueue<number>(() => {
      const current = simRef.current;
      const active = current.step();
      setGraph(buildAtlasGraphFromSim(current));
      if (active || current.isPinned()) {
        queueRef.current?.push(0);
      }
    });
  }

  const startLoop = useCallback(() => {
    queueRef.current?.push(0);
  }, []);

  useEffect(() => {
    setGraph(settledGraph);
    return () => {
      queueRef.current?.cancel();
    };
  }, [settledGraph]);

  return { graph, wake: startLoop };
}

function AtlasReady({
  snapshot,
  route,
}: {
  readonly snapshot: AtlasSnapshot;
  readonly route: AtlasRoute;
}) {
  const {
    refresh,
    activeIssues,
    query,
    hideTests,
    setHideTests,
    showAllProblemLinks,
    setShowAllProblemLinks,
    tourIndex,
    setTourTotal,
    stepTour,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [tidyNonce, setTidyNonce] = useState(0);
  const probe = useRef<AtlasCanvasProbe | null>(null);
  const layoutCacheRef = useRef<{
    raw: ReturnType<typeof buildRawAtlasData>;
    tidy: number;
    byHideTests: Map<boolean, { sim: PhysicsSimulation; settledGraph: AtlasGraph }>;
  } | null>(null);

  const rawData = useMemo(() => buildRawAtlasData(snapshot), [snapshot]);
  const findingsIndex = useMemo(() => buildFindingsIndex(snapshot), [snapshot]);
  const issueSummary = useMemo(() => collectIssueCounts(snapshot), [snapshot]);
  const matchResult = useMemo(
    () => matchingRawNodeIds(rawData.rawNodes, activeIssues, query),
    [rawData.rawNodes, activeIssues, query],
  );
  const highlightedNodes = matchResult?.matched ?? null;
  const directMatchedNodes = matchResult?.direct ?? null;

  const { sim, settledGraph } = useMemo(() => {
    if (
      !layoutCacheRef.current ||
      layoutCacheRef.current.raw !== rawData ||
      layoutCacheRef.current.tidy !== tidyNonce
    ) {
      layoutCacheRef.current = { raw: rawData, tidy: tidyNonce, byHideTests: new Map() };
    }
    const cached = layoutCacheRef.current.byHideTests.get(hideTests);
    if (cached) return cached;
    const createdSim = createViewPhysicsSim(rawData, { hideTests });
    const entry = { sim: createdSim, settledGraph: buildAtlasGraphFromSim(createdSim) };
    layoutCacheRef.current.byHideTests.set(hideTests, entry);
    return entry;
  }, [rawData, hideTests, tidyNonce]);

  const { graph, wake: wakePhysics } = useLivePhysics(sim, settledGraph);

  const index = useMemo(() => buildGraphRenderIndex(graph), [graph]);
  const nodeTitles = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.title])), [graph.nodes]);

  const focusRectFor = useCallback(
    (id: string) => {
      const target = index.nodeById.get(id);
      if (!target) return;
      if (index.hullById.has(id)) probe.current?.fitRect(target.rect);
      else probe.current?.centerOn(target.rect, 1.15);
    },
    [index],
  );

  useEffect(() => {
    setSelectedNodeId(route.node);
    setSelectedEdgeId(null);
    if (!route.node) return;
    focusRectFor(route.node);
  }, [route.node, focusRectFor]);

  const activeNode = selectedNodeId ? (index.nodeById.get(selectedNodeId) ?? null) : null;

  const { scene } = useMemo(
    () =>
      visibleEdgesFor(graph, {
        index,
        selectedNodeId: activeNode?.id ?? null,
        activeIssues,
        showAllProblemLinks,
      }),
    [graph, index, activeNode, activeIssues, showAllProblemLinks],
  );
  const visibleEdgeIds = useMemo(() => new Set(scene.edges.map((e) => e.id)), [scene.edges]);
  const visibleEdges = useMemo(
    () => bundleVisibleEdges(graph, index, visibleEdgeIds, activeNode?.id ?? null),
    [graph, index, visibleEdgeIds, activeNode],
  );
  const edgeById = useMemo(() => {
    const map = new Map(graph.depEdges.map((e) => [e.id, e]));
    for (const e of visibleEdges) map.set(e.id, e);
    return map;
  }, [graph.depEdges, visibleEdges]);
  const activeEdge = selectedEdgeId ? (edgeById.get(selectedEdgeId) ?? null) : null;
  const panelOpen = activeNode !== null || activeEdge !== null;

  const tourTargets = useMemo(() => {
    if (!directMatchedNodes) return [];
    return graph.nodes.filter((n) => directMatchedNodes.has(n.id));
  }, [graph.nodes, directMatchedNodes]);

  useEffect(() => {
    setTourTotal(tourTargets.length);
  }, [tourTargets.length, setTourTotal]);

  const prevTourRef = useRef<{ index: number; targets: readonly (typeof tourTargets)[number][] }>({
    index: 0,
    targets: [],
  });
  useEffect(() => {
    if (tourTargets.length === 0) {
      prevTourRef.current = { index: 0, targets: [] };
      return;
    }
    const prev = prevTourRef.current;
    const targetsChanged = prev.targets !== tourTargets;
    const indexChanged = prev.index !== tourIndex;
    prevTourRef.current = { index: tourIndex, targets: tourTargets };
    if (!targetsChanged && !indexChanged) return;
    const target = tourTargets[targetsChanged ? 0 : tourIndex];
    if (!target) return;
    setSelectedNodeId(target.id);
    setSelectedEdgeId(null);
    focusRectFor(target.id);
  }, [tourIndex, tourTargets, focusRectFor]);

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
    focusRectFor(id);
  };

  const layoutKey = `${hideTests}:${tidyNonce}`;

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        showAllProblemLinks={showAllProblemLinks}
        onShowAllProblemLinksChange={setShowAllProblemLinks}
        hideTests={hideTests}
        onHideTestsChange={setHideTests}
        onRefresh={refresh}
        errorCount={issueSummary.errors}
        warningCount={issueSummary.warnings}
        highlightedCount={directMatchedNodes ? directMatchedNodes.size : null}
      />
      <AtlasCanvas
        probe={probe}
        graph={graph}
        sim={sim}
        index={index}
        layoutKey={layoutKey}
        highlightedNodes={highlightedNodes}
        directMatchedNodes={directMatchedNodes}
        selectedNodeId={activeNode?.id ?? null}
        selectedEdgeId={selectedEdgeId}
        visibleEdges={visibleEdges}
        activeIssues={activeIssues}
        panelOpen={panelOpen}
        onWakePhysics={wakePhysics}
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
          setSelectedNodeId(null);
          setSelectedEdgeId(null);
        }}
      />
      <div className="panel-slot" data-open={panelOpen ? "" : undefined} inert={!panelOpen}>
        <AtlasInspector
          snapshot={snapshot}
          findingsIndex={findingsIndex}
          activeIssues={activeIssues}
          node={activeNode}
          edge={activeEdge}
          nodeTitles={nodeTitles}
          onFocusNode={focusNode}
          onFrameNode={focusRectFor}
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
