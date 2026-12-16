import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { ApiError } from "../../../shell/api/http";
import { fetchAtlasSnapshot } from "../api/client";
import type { AtlasSnapshot } from "../model/schema";
import type { AtlasIssueKey } from "../scene/types";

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
  readonly setIssues: (keys: readonly AtlasIssueKey[]) => void;
  readonly clearIssues: () => void;
  readonly query: string;
  readonly setQuery: (value: string) => void;
  readonly hideTests: boolean;
  readonly setHideTests: (value: boolean) => void;
  readonly showAllProblemLinks: boolean;
  readonly setShowAllProblemLinks: (value: boolean) => void;
  readonly tourIndex: number;
  readonly tourTotal: number;
  readonly setTourTotal: (total: number) => void;
  readonly stepTour: (delta: 1 | -1) => void;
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

export function AtlasProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AtlasLoadState>({ kind: "loading" });
  const [activeIssues, setActiveIssues] = useState<ReadonlySet<AtlasIssueKey>>(() => new Set());
  const [query, setQuery] = useState("");
  const [hideTests, setHideTests] = useState(false);
  const [showAllProblemLinks, setShowAllProblemLinks] = useState(false);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourTotal, setTourTotal] = useState(0);
  const [nonce, setNonce] = useState(0);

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

  const setIssues = useCallback((keys: readonly AtlasIssueKey[]) => {
    setTourIndex(0);
    setActiveIssues(new Set(keys));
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

  return (
    <AtlasContext.Provider
      value={{
        state,
        refresh,
        activeIssues,
        toggleIssue,
        setIssues,
        clearIssues,
        query,
        setQuery: setQueryReset,
        hideTests,
        setHideTests,
        showAllProblemLinks,
        setShowAllProblemLinks,
        tourIndex,
        tourTotal,
        setTourTotal,
        stepTour,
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
