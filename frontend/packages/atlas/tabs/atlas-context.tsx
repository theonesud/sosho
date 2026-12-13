import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { ApiError } from "../../../shell/api/http";
import { fetchAtlasSnapshot } from "../api/client";
import type { AtlasSnapshot } from "../model/schema";
import type {
  AtlasEdgeLayer,
  AtlasGroupBy,
  AtlasIssueKey,
  AtlasLocalOverrides,
  AtlasNodeKind,
} from "../scene/types";
import { DEFAULT_VISIBLE_KINDS } from "../scene/view-graph";

export type AtlasLoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "missing"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly snapshot: AtlasSnapshot };

interface AtlasContextValue {
  readonly state: AtlasLoadState;
  readonly refresh: () => void;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly toggleIssue: (key: AtlasIssueKey) => void;
  readonly clearIssues: () => void;
  readonly query: string;
  readonly setQuery: (value: string) => void;
  readonly blastEnabled: boolean;
  readonly setBlastEnabled: (value: boolean) => void;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly toggleKind: (kind: AtlasNodeKind) => void;
  readonly groupBy: AtlasGroupBy;
  readonly setGroupBy: (value: AtlasGroupBy) => void;
  readonly hideTests: boolean;
  readonly setHideTests: (value: boolean) => void;
  readonly focusMode: boolean;
  readonly setFocusMode: (value: boolean) => void;
  readonly edgeLayer: AtlasEdgeLayer;
  readonly setEdgeLayer: (value: AtlasEdgeLayer) => void;
  readonly tourIndex: number;
  readonly tourTotal: number;
  readonly setTourTotal: (total: number) => void;
  readonly stepTour: (delta: 1 | -1) => void;
  readonly localOverrides: AtlasLocalOverrides;
  readonly toggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly clearLocalOverrides: (nodeId?: string) => void;
  readonly clearAllFilters: () => void;
}

const AtlasContext = createContext<AtlasContextValue | null>(null);

function useSnapshotLoader(nonce: number, setState: (next: AtlasLoadState) => void) {
  useEffect(() => {
    let active = true;
    void nonce;
    fetchAtlasSnapshot()
      .then((snapshot) => {
        if (active) setState({ kind: "ready", snapshot });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError && error.code === "atlas_snapshot_missing") {
          setState({ kind: "missing", message: error.message });
          return;
        }
        const message = error instanceof Error ? error.message : "Failed to load Atlas snapshot";
        setState({ kind: "error", message });
      });
    return () => {
      active = false;
    };
  }, [nonce, setState]);
}

function useLocalOverrideActions() {
  const [localOverrides, setLocalOverrides] = useState<AtlasLocalOverrides>(() => new Map());

  const toggleLocalKind = useCallback((nodeId: string, kind: AtlasNodeKind, fallback: boolean) => {
    setLocalOverrides((prev) => {
      const next = new Map(prev);
      const current = next.get(nodeId) ?? {};
      const prevVal = current[kind] ?? fallback;
      next.set(nodeId, { ...current, [kind]: !prevVal });
      return next;
    });
  }, []);

  const clearLocalOverrides = useCallback((nodeId?: string) => {
    setLocalOverrides((prev) => {
      if (!nodeId) return new Map();
      const next = new Map(prev);
      next.delete(nodeId);
      return next;
    });
  }, []);

  return { localOverrides, toggleLocalKind, clearLocalOverrides };
}

export function AtlasProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AtlasLoadState>({ kind: "loading" });
  const [activeIssues, setActiveIssues] = useState<ReadonlySet<AtlasIssueKey>>(() => new Set());
  const [query, setQuery] = useState("");
  const [blastEnabled, setBlastEnabled] = useState(false);
  const [visibleKinds, setVisibleKinds] = useState<ReadonlySet<AtlasNodeKind>>(
    () => new Set(DEFAULT_VISIBLE_KINDS),
  );
  const [groupBy, setGroupBy] = useState<AtlasGroupBy>("folders");
  const [hideTests, setHideTests] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [edgeLayer, setEdgeLayer] = useState<AtlasEdgeLayer>("focus");
  const [tourIndex, setTourIndex] = useState(0);
  const [tourTotal, setTourTotal] = useState(0);
  const [nonce, setNonce] = useState(0);
  const { localOverrides, toggleLocalKind, clearLocalOverrides } = useLocalOverrideActions();

  useSnapshotLoader(nonce, setState);

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setNonce((n) => n + 1);
  }, []);

  const toggleIssue = useCallback((key: AtlasIssueKey) => {
    setTourIndex(0);
    setActiveIssues((prev) => {
      if (key === "all_issues") return prev.has("all_issues") ? new Set() : new Set(["all_issues"]);
      const next = new Set(prev);
      next.delete("all_issues");
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const clearIssues = useCallback(() => {
    setTourIndex(0);
    setActiveIssues(new Set());
  }, []);

  const setQueryReset = useCallback((value: string) => {
    setTourIndex(0);
    setQuery(value);
  }, []);

  const stepTour = useCallback(
    (delta: 1 | -1) => {
      if (tourTotal <= 0) return;
      setTourIndex((prev) => (prev + delta + tourTotal) % tourTotal);
    },
    [tourTotal],
  );

  const toggleKind = useCallback((kind: AtlasNodeKind) => {
    setVisibleKinds((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }, []);

  const clearAllFilters = useCallback(() => {
    setTourIndex(0);
    setActiveIssues(new Set());
    setQuery("");
    setFocusMode(false);
  }, []);

  return (
    <AtlasContext.Provider
      value={{
        state,
        refresh,
        activeIssues,
        toggleIssue,
        clearIssues,
        query,
        setQuery: setQueryReset,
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
        edgeLayer,
        setEdgeLayer,
        tourIndex,
        tourTotal,
        setTourTotal,
        stepTour,
        localOverrides,
        toggleLocalKind,
        clearLocalOverrides,
        clearAllFilters,
      }}
    >
      {children}
    </AtlasContext.Provider>
  );
}

export function useAtlas(): AtlasContextValue {
  const ctx = useContext(AtlasContext);
  if (!ctx) throw new Error("useAtlas must be used inside AtlasProvider");
  return ctx;
}
