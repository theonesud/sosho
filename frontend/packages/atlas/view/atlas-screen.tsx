import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { frameQueue } from "../../../shell/canvas/camera";
import { isTextTarget } from "../../../shell/canvas/camera-input";
import type { Rect } from "../../../shell/canvas/scene";
import { unionOf } from "../../../shell/inspector/card-placement";
import type { CardSpec } from "../../../shell/inspector/node-card";
import { useEscapeLayer } from "../../../shell/layers/use-layers";
import type { RouteBase } from "../../../shell/package";
import { categoryByKey, overviewByKey } from "../model/business-copy";
import { buildFindingsIndex } from "../model/findings-index";
import { type AtlasRoute, isAtlasRoute } from "../model/route";
import type { AtlasSnapshot } from "../model/schema";
import { formatRelativeTime } from "../model/snapshot-diff";
import {
  buildIssueStories,
  countOverviewIssues,
  countTourSeverities,
  type IssueStory,
} from "../model/tour";
import {
  buildGraphRenderIndex,
  type GraphRenderIndex,
  refreshGraphRenderIndex,
} from "../scene/hit-index";
import { patchAtlasGraph } from "../scene/incremental-patch";
import { buildRawAtlasData } from "../scene/layout";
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
import { AtlasStatePage } from "./atlas-state-page";

const snapshotDerivedCache = new WeakMap<
  AtlasSnapshot,
  {
    readonly raw: ReturnType<typeof buildRawAtlasData>;
    readonly findingsIndex: ReturnType<typeof buildFindingsIndex>;
  }
>();

function getDerivedSnapshotData(snapshot: AtlasSnapshot) {
  const cached = snapshotDerivedCache.get(snapshot);
  if (cached) return cached;
  const created = {
    raw: buildRawAtlasData(snapshot),
    findingsIndex: buildFindingsIndex(snapshot),
  };
  snapshotDerivedCache.set(snapshot, created);
  return created;
}

function useLivePhysics(
  sim: PhysicsSimulation,
  settledGraph: AtlasGraph,
): { readonly graph: AtlasGraph; readonly settled: boolean; readonly wake: () => void } {
  const [liveState, setLiveState] = useState<{
    readonly base: AtlasGraph;
    readonly graph: AtlasGraph;
    readonly settled: boolean;
  }>({ base: settledGraph, graph: settledGraph, settled: true });
  const simRef = useRef(sim);
  simRef.current = sim;
  const settledRef = useRef(settledGraph);
  settledRef.current = settledGraph;
  const queueRef = useRef<ReturnType<typeof frameQueue<number>> | null>(null);

  if (!queueRef.current) {
    queueRef.current = frameQueue<number>(() => {
      const current = simRef.current;
      const active = current.step();
      const isIdle = !active && !current.isPinned();
      setLiveState({
        base: settledRef.current,
        graph: buildAtlasGraphFromSim(current),
        settled: isIdle,
      });
      if (!isIdle) {
        queueRef.current?.push(0);
      }
    });
  }

  const startLoop = useCallback(() => {
    setLiveState((prev) => ({ ...prev, base: settledRef.current, settled: false }));
    queueRef.current?.push(0);
  }, []);

  useEffect(() => {
    void settledGraph;
    return () => {
      queueRef.current?.cancel();
    };
  }, [settledGraph]);

  const isCurrent = liveState.base === settledGraph;
  return {
    graph: isCurrent ? liveState.graph : settledGraph,
    settled: isCurrent ? liveState.settled : true,
    wake: startLoop,
  };
}

function AtlasReady({
  repoId,
  snapshot,
  route,
}: {
  readonly repoId: string;
  readonly snapshot: AtlasSnapshot;
  readonly route: AtlasRoute;
}) {
  const {
    activeCategory,
    activeOverview,
    activeIssues,
    clearCategory,
    clearOverview,
    tourActive,
    tourIndex,
    setTourTotal,
    stepTour,
    refreshing,
    refresh,
    commits,
    activeCommitSha,
    switchingCommit,
    selectCommit,
  } = useAtlas();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(route.node);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [tidyNonce, setTidyNonce] = useState(0);
  const probe = useRef<AtlasCanvasProbe | null>(null);
  const layoutCacheRef = useRef<{
    repoId: string | null;
    raw: ReturnType<typeof buildRawAtlasData>;
    tidy: number;
    sim: PhysicsSimulation;
    settledGraph: AtlasGraph;
  } | null>(null);
  const layoutBySnapshotRef = useRef(
    new WeakMap<
      AtlasSnapshot,
      {
        readonly tidy: number;
        readonly sim: PhysicsSimulation;
        readonly settledGraph: AtlasGraph;
      }
    >(),
  );

  const { raw: rawData, findingsIndex } = useMemo(
    () => getDerivedSnapshotData(snapshot),
    [snapshot],
  );
  const issueSummary = useMemo(() => countTourSeverities(snapshot), [snapshot]);
  const overviewCounts = useMemo(() => countOverviewIssues(snapshot), [snapshot]);
  const matchResult = useMemo(
    () => matchingRawNodeIds(rawData.rawNodes, activeIssues, ""),
    [rawData.rawNodes, activeIssues],
  );
  const highlightedNodes = matchResult?.matched ?? null;
  const directMatchedNodes = matchResult?.direct ?? null;

  const { sim, settledGraph } = useMemo(() => {
    const bySnapshot = layoutBySnapshotRef.current.get(snapshot);
    if (bySnapshot && bySnapshot.tidy === tidyNonce) {
      const entry = {
        repoId,
        raw: rawData,
        tidy: tidyNonce,
        sim: bySnapshot.sim,
        settledGraph: bySnapshot.settledGraph,
      };
      layoutCacheRef.current = entry;
      return entry;
    }
    const prev = layoutCacheRef.current;
    if (prev && prev.repoId === repoId && prev.tidy === tidyNonce) {
      if (prev.raw === rawData) return prev;
      const patched = patchAtlasGraph(prev.settledGraph, rawData);
      if (patched !== null) {
        const nextEntry = {
          repoId,
          raw: rawData,
          tidy: tidyNonce,
          sim: prev.sim,
          settledGraph: patched,
        };
        layoutCacheRef.current = nextEntry;
        layoutBySnapshotRef.current.set(snapshot, nextEntry);
        return nextEntry;
      }
    }
    const createdSim = createViewPhysicsSim(rawData, { hideTests: false });
    const entry = {
      repoId,
      raw: rawData,
      tidy: tidyNonce,
      sim: createdSim,
      settledGraph: buildAtlasGraphFromSim(createdSim),
    };
    layoutCacheRef.current = entry;
    layoutBySnapshotRef.current.set(snapshot, entry);
    return entry;
  }, [repoId, snapshot, rawData, tidyNonce]);

  const { graph, settled, wake: wakePhysics } = useLivePhysics(sim, settledGraph);

  const prevIndexRef = useRef<{
    readonly sim: PhysicsSimulation;
    readonly settledGraph: AtlasGraph;
    readonly index: GraphRenderIndex;
  } | null>(null);
  const index = useMemo(() => {
    const cached = prevIndexRef.current;
    const next =
      cached && cached.sim === sim && cached.settledGraph === settledGraph
        ? refreshGraphRenderIndex(cached.index, graph, settled)
        : buildGraphRenderIndex(graph);
    prevIndexRef.current = { sim, settledGraph, index: next };
    return next;
  }, [sim, settledGraph, graph, settled]);
  const nodeTitles = useMemo(
    () => new Map(settledGraph.nodes.map((n) => [n.id, n.title])),
    [settledGraph.nodes],
  );

  const focusRectFor = useCallback(
    (id: string) => {
      const target = index.nodeById.get(id);
      if (!target) return;
      if (index.hullById.has(id)) {
        const r = target.rect;
        const pad = Math.max(420, Math.max(r.width, r.height) * 1.25);
        probe.current?.fitRect({
          x: r.x - pad,
          y: r.y - pad,
          width: r.width + pad * 2,
          height: r.height + pad * 2,
        });
      } else {
        probe.current?.centerOn(target.rect, 0.45);
      }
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
        showAllProblemLinks: true,
      }),
    [graph, index, activeNode, activeIssues],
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

  const stories = useMemo(
    () => buildIssueStories(snapshot, settledGraph, activeIssues, ""),
    [snapshot, settledGraph, activeIssues],
  );
  const activeStory =
    tourActive && stories.length > 0 ? (stories[tourIndex % stories.length] ?? null) : null;
  const storyNodeIds = useMemo(
    () => (activeStory ? new Set(activeStory.nodeIds) : null),
    [activeStory],
  );
  const effectiveVisibleEdges = useMemo(() => {
    if (!activeStory) return visibleEdges;
    if (activeStory.edgeId) {
      const found = edgeById.get(activeStory.edgeId);
      return found ? [found] : [];
    }
    if (activeStory.categoryKey === "fragile_core" && activeStory.nodeIds[0]) {
      const targetId = activeStory.nodeIds[0];
      return visibleEdges.filter((e) => e.from === targetId || e.to === targetId);
    }
    if (activeStory.nodeIds.length > 1) {
      const set = new Set(activeStory.nodeIds);
      return visibleEdges.filter((e) => set.has(e.from) && set.has(e.to));
    }
    return [];
  }, [activeStory, visibleEdges, edgeById]);

  useEffect(() => {
    setTourTotal(stories.length);
  }, [stories.length, setTourTotal]);

  const frameStory = useCallback(
    (story: IssueStory) => {
      const rects: Rect[] = [];
      for (const id of story.nodeIds) {
        const node = index.nodeById.get(id);
        if (!node) continue;
        if (story.frameKind === "folder") {
          rects.push(index.hullById.get(id)?.bounds ?? node.rect);
        } else {
          rects.push(node.rect);
        }
      }
      if (rects.length === 0) return;
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const r of rects) {
        if (r.x < minX) minX = r.x;
        if (r.y < minY) minY = r.y;
        if (r.x + r.width > maxX) maxX = r.x + r.width;
        if (r.y + r.height > maxY) maxY = r.y + r.height;
      }
      const w = maxX - minX;
      const h = maxY - minY;
      probe.current?.frameTourRect({ x: minX, y: minY, width: w, height: h });
    },
    [index],
  );

  const lastFramedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeStory) {
      if (lastFramedRef.current !== null) {
        lastFramedRef.current = null;
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
      }
      return;
    }
    const key = `${activeStory.id}:${tourIndex}`;
    if (lastFramedRef.current === key) return;
    lastFramedRef.current = key;
    const firstVisible =
      activeStory.nodeIds.find((id) => index.nodeById.has(id)) ?? activeStory.nodeIds[0] ?? null;
    setSelectedNodeId(firstVisible);
    setSelectedEdgeId(activeStory.edgeId);
    frameStory(activeStory);
  }, [activeStory, tourIndex, frameStory, index]);

  useEffect(() => {
    if (!activeOverview) return;
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    probe.current?.fit();
  }, [activeOverview]);

  useEffect(() => {
    if (!tourActive && activeOverview === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if ((key === "j" || event.key === "ArrowRight") && tourActive && stories.length > 0) {
        event.preventDefault();
        stepTour(1);
      } else if ((key === "k" || event.key === "ArrowLeft") && tourActive && stories.length > 0) {
        event.preventDefault();
        stepTour(-1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tourActive, activeOverview, stories.length, stepTour]);

  const focusNode = (id: string) => {
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    focusRectFor(id);
  };

  const activeCategoryLabel = activeCategory ? categoryByKey(activeCategory).title : null;
  const activeOverviewLabel = activeOverview ? overviewByKey(activeOverview).title : null;
  const activeCommit = activeCommitSha
    ? (commits.find((c) => c.id === activeCommitSha) ?? null)
    : null;
  const activeCommitLabel = activeCommit
    ? `${activeCommit.short_sha} · ${formatRelativeTime(activeCommit.committed_at)}`
    : activeCommitSha
      ? activeCommitSha.slice(0, 7)
      : null;
  const layoutKey = `${repoId}:${tidyNonce}`;
  const clearSelection = () => {
    clearCategory();
    clearOverview();
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  };
  useEscapeLayer(
    "selection",
    selectedNodeId || selectedEdgeId || activeCategory ? clearSelection : null,
  );
  const closeTour = () => {
    clearSelection();
    probe.current?.fit();
  };
  useEscapeLayer("tour", !tourActive && activeOverview !== null ? closeTour : null);

  const cardId = activeStory
    ? `story:${activeStory.id}:${tourIndex}`
    : activeNode
      ? `node:${activeNode.id}`
      : activeEdge
        ? `edge:${activeEdge.id}`
        : activeOverview
          ? `overview:${activeOverview}`
          : null;
  const cardTarget = useMemo((): Rect | null => {
    const rectOf = (id: string, folder: boolean): Rect[] => {
      const node = index.nodeById.get(id);
      if (!node) return [];
      return [(folder ? index.hullById.get(id)?.bounds : undefined) ?? node.rect];
    };
    if (activeStory) {
      return unionOf(
        activeStory.nodeIds.flatMap((id) => rectOf(id, activeStory.frameKind === "folder")),
      );
    }
    if (activeNode) return unionOf(rectOf(activeNode.id, true));
    if (activeEdge)
      return unionOf([...rectOf(activeEdge.from, false), ...rectOf(activeEdge.to, false)]);
    return null;
  }, [activeStory, activeNode, activeEdge, index]);
  const closeCard = () => {
    clearCategory();
    clearOverview();
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  };
  const card: CardSpec | null = cardId
    ? {
        id: cardId,
        target: cardTarget,
        onClose: closeCard,
        children: (
          <AtlasInspector
            snapshot={snapshot}
            findingsIndex={findingsIndex}
            activeIssues={activeIssues}
            activeStory={activeStory}
            activeOverview={activeOverview}
            node={activeNode}
            edge={activeEdge}
            nodeTitles={nodeTitles}
            onFocusNode={focusNode}
            onFrameNode={focusRectFor}
            onBackToOverview={
              activeOverview
                ? () => {
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                    probe.current?.fit();
                  }
                : undefined
            }
            onClose={closeCard}
          />
        ),
      }
    : null;

  return (
    <div className="editor atlas-stage">
      <AtlasHud
        repoName={snapshot.meta.repo_name ?? repoId}
        activeCategoryLabel={activeCategoryLabel}
        activeOverviewLabel={activeOverviewLabel}
        activeOverviewCount={activeOverview ? overviewCounts[activeOverview] : null}
        tourIndex={tourIndex}
        tourTotal={stories.length}
        onStepTour={stepTour}
        onCloseTour={closeTour}
        errorCount={issueSummary.errors}
        warningCount={issueSummary.warnings}
        highlightedCount={directMatchedNodes ? directMatchedNodes.size : null}
        switchingCommit={switchingCommit}
        refreshing={refreshing}
        onRefresh={refresh}
        activeCommitLabel={activeCommitLabel}
        onSelectLatest={() => selectCommit(null)}
      />
      <AtlasCanvas
        probe={probe}
        graph={graph}
        sim={sim}
        index={index}
        findingsIndex={findingsIndex}
        layoutKey={layoutKey}
        highlightedNodes={highlightedNodes}
        directMatchedNodes={directMatchedNodes}
        selectedNodeId={activeNode?.id ?? null}
        selectedEdgeId={selectedEdgeId}
        visibleEdges={effectiveVisibleEdges}
        activeIssues={activeIssues}
        showTechnical
        storyNodeIds={storyNodeIds}
        card={card}
        onWakePhysics={wakePhysics}
        onTidy={() => setTidyNonce((n) => n + 1)}
        onSelectNode={(id) => {
          clearCategory();
          clearOverview();
          setSelectedNodeId(id);
          setSelectedEdgeId(null);
        }}
        onSelectEdge={(id) => {
          clearCategory();
          clearOverview();
          setSelectedEdgeId(id);
          setSelectedNodeId(null);
        }}
        onClear={clearSelection}
      />
    </div>
  );
}

export function AtlasScreen({ route }: { readonly route: RouteBase }) {
  const { page } = useAtlas();
  if (!isAtlasRoute(route)) return null;
  return (
    <>
      {page.kind === "ready" ? (
        <AtlasReady key="atlas" repoId={page.repoId} snapshot={page.snapshot} route={route} />
      ) : (
        <AtlasStatePage page={page} />
      )}
    </>
  );
}
