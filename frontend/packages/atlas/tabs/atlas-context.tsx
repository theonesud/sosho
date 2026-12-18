import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError } from "../../../shell/api/http";
import {
  addAtlasRepo,
  fetchAtlasCommitSnapshot,
  fetchAtlasCommits,
  fetchAtlasRepos,
  fetchAtlasSnapshot,
  pickAtlasFolder,
  refreshAtlasSnapshot,
  removeAtlasRepo,
} from "../api/client";
import {
  type BusinessGroupKey,
  issueKeysForCategory,
  issueKeysForOverview,
  type OverviewGroupKey,
} from "../model/business-copy";
import type { AtlasCommitEntry, AtlasRepo, AtlasSnapshot } from "../model/schema";
import { applyAtlasThresholds } from "../model/thresholds";
import type { AtlasIssueKey } from "../scene/types";

export type AtlasLoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "missing"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly repoId: string; readonly snapshot: AtlasSnapshot };

interface AtlasContextValue {
  readonly state: AtlasLoadState;
  readonly repos: readonly AtlasRepo[];
  readonly activeRepoId: string | null;
  readonly commits: readonly AtlasCommitEntry[];
  readonly activeCommitSha: string | null;
  readonly switchingCommit: boolean;
  readonly refreshing: boolean;
  readonly actionError: string | null;
  readonly refresh: () => void;
  readonly selectRepo: (id: string) => void;
  readonly selectCommit: (sha: string | null) => void;
  readonly addRepo: (path: string) => Promise<void>;
  readonly pickAndAddRepo: () => Promise<void>;
  readonly removeRepo: (id: string) => Promise<void>;
  readonly activeCategory: BusinessGroupKey | null;
  readonly activeOverview: OverviewGroupKey | null;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly selectCategory: (key: BusinessGroupKey) => void;
  readonly selectOverview: (key: OverviewGroupKey) => void;
  readonly clearCategory: () => void;
  readonly clearOverview: () => void;
  readonly tourActive: boolean;
  readonly tourIndex: number;
  readonly tourTotal: number;
  readonly setTourTotal: (total: number) => void;
  readonly stepTour: (delta: 1 | -1) => void;
}

const AtlasContext = createContext<AtlasContextValue | null>(null);

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function AtlasProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AtlasLoadState>({ kind: "loading" });
  const [repos, setRepos] = useState<readonly AtlasRepo[]>([]);
  const [reposLoaded, setReposLoaded] = useState(false);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [commits, setCommits] = useState<readonly AtlasCommitEntry[]>([]);
  const [activeCommitSha, setActiveCommitSha] = useState<string | null>(null);
  const [switchingCommit, setSwitchingCommit] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<BusinessGroupKey | null>(null);
  const [activeOverview, setActiveOverview] = useState<OverviewGroupKey | null>(null);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourTotal, setTourTotal] = useState(0);
  const [nonce, setNonce] = useState(0);
  const snapshotCacheRef = useRef(new Map<string, AtlasSnapshot>());
  const loadedRepoRef = useRef<string | null>(activeRepoId);
  const activeRepoRef = useRef<string | null>(activeRepoId);
  activeRepoRef.current = activeRepoId;
  const stateKindRef = useRef<AtlasLoadState["kind"]>(state.kind);
  stateKindRef.current = state.kind;

  const loadReposList = useCallback(() => {
    return fetchAtlasRepos()
      .then((list) => {
        setRepos(list);
        setReposLoaded(true);
        setActiveRepoId((prev) => {
          if (prev && list.some((r) => r.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
        return list;
      })
      .catch(() => {
        setReposLoaded(true);
        return [] as readonly AtlasRepo[];
      });
  }, []);

  const loadCommitsList = useCallback(() => {
    if (!activeRepoId) {
      setCommits([]);
      return;
    }
    void fetchAtlasCommits(activeRepoId)
      .then((list) => setCommits(list))
      .catch(() => setCommits([]));
  }, [activeRepoId]);

  useEffect(() => {
    void loadReposList();
  }, [loadReposList]);

  useEffect(() => {
    loadCommitsList();
  }, [loadCommitsList]);

  useEffect(() => {
    if (!reposLoaded) return;
    if (!activeRepoId) {
      setSwitchingCommit(false);
      setState({
        kind: "missing",
        message: "No repositories added. Click Add location to scan a folder.",
      });
      return;
    }
    let active = true;
    void nonce;
    const cacheKey = `${activeRepoId}:${activeCommitSha ?? "head"}`;
    const cached = snapshotCacheRef.current.get(cacheKey);
    if (cached) {
      loadedRepoRef.current = activeRepoId;
      setActionError(null);
      setSwitchingCommit(false);
      setState({ kind: "ready", repoId: activeRepoId, snapshot: cached });
      return () => {
        active = false;
      };
    }
    const repoChanged = loadedRepoRef.current !== activeRepoId;
    loadedRepoRef.current = activeRepoId;
    if (repoChanged || stateKindRef.current !== "ready") {
      setState({ kind: "loading" });
    } else {
      setSwitchingCommit(true);
    }
    const loader = activeCommitSha
      ? fetchAtlasCommitSnapshot(activeCommitSha, activeRepoId)
      : fetchAtlasSnapshot(activeRepoId);
    loader
      .then((raw) => {
        if (!active) return;
        const snapshot = applyAtlasThresholds(raw);
        snapshotCacheRef.current.set(cacheKey, snapshot);
        setActionError(null);
        setSwitchingCommit(false);
        setState({ kind: "ready", repoId: activeRepoId, snapshot });
        if (activeCommitSha) loadCommitsList();
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSwitchingCommit(false);
        if (error instanceof ApiError && error.code === "atlas_snapshot_missing") {
          setState({ kind: "missing", message: error.message });
          return;
        }
        setState({ kind: "error", message: errorText(error, "Failed to load Atlas snapshot") });
      });
    return () => {
      active = false;
    };
  }, [reposLoaded, activeRepoId, activeCommitSha, nonce, loadCommitsList]);

  const activeIssues = useMemo(
    () =>
      activeCategory ? issueKeysForCategory(activeCategory) : issueKeysForOverview(activeOverview),
    [activeCategory, activeOverview],
  );
  const tourActive = activeCategory !== null;

  const refresh = useCallback(() => {
    const targetRepoId = activeRepoId;
    if (!targetRepoId) return;
    const prefix = `${targetRepoId}:`;
    setRefreshing(true);
    setActionError(null);
    void refreshAtlasSnapshot(targetRepoId)
      .then((raw) => {
        const snapshot = applyAtlasThresholds(raw);
        for (const key of snapshotCacheRef.current.keys()) {
          if (key.startsWith(prefix)) snapshotCacheRef.current.delete(key);
        }
        snapshotCacheRef.current.set(`${prefix}head`, snapshot);
        if (snapshot.meta.git?.sha) {
          snapshotCacheRef.current.set(`${prefix}${snapshot.meta.git.sha}`, snapshot);
        }
        void loadReposList();
        if (activeRepoRef.current !== targetRepoId) return;
        setActiveCommitSha(null);
        setState({ kind: "ready", repoId: targetRepoId, snapshot });
        loadCommitsList();
      })
      .catch((error: unknown) => {
        if (activeRepoRef.current === targetRepoId) {
          setActionError(errorText(error, "Refresh scan failed"));
        }
      })
      .finally(() => {
        if (activeRepoRef.current === targetRepoId) {
          setRefreshing(false);
        }
      });
  }, [activeRepoId, loadReposList, loadCommitsList]);

  const selectRepo = useCallback((id: string) => {
    setTourIndex(0);
    setActiveCategory(null);
    setActiveOverview(null);
    setActionError(null);
    setRefreshing(false);
    setActiveCommitSha(null);
    setActiveRepoId(id);
  }, []);

  const selectCommit = useCallback((sha: string | null) => {
    setTourIndex(0);
    setActionError(null);
    setActiveCommitSha(sha);
  }, []);

  const addRepo = useCallback(
    async (path: string) => {
      setRefreshing(true);
      setActionError(null);
      try {
        const added = await addAtlasRepo(path, true);
        await loadReposList();
        setTourIndex(0);
        setActiveCategory(null);
        setActiveRepoId(added.id);
        setNonce((n) => n + 1);
      } catch (error: unknown) {
        setActionError(errorText(error, "Failed to add repository"));
      } finally {
        setRefreshing(false);
      }
    },
    [loadReposList],
  );

  const pickAndAddRepo = useCallback(async () => {
    setActionError(null);
    try {
      const picked = await pickAtlasFolder("Select repository folder");
      if (picked.cancelled || !picked.path) return;
      await addRepo(picked.path);
    } catch (error: unknown) {
      setActionError(errorText(error, "Failed to open folder picker"));
    }
  }, [addRepo]);

  const removeRepo = useCallback(
    async (id: string) => {
      setActionError(null);
      try {
        await removeAtlasRepo(id);
        const nextRepos = await loadReposList();
        if (activeRepoRef.current === id) {
          setActiveCommitSha(null);
          setActiveRepoId(nextRepos[0]?.id ?? null);
          setNonce((n) => n + 1);
        }
      } catch (error: unknown) {
        setActionError(errorText(error, "Failed to remove repository"));
      }
    },
    [loadReposList],
  );

  const selectCategory = useCallback((key: BusinessGroupKey) => {
    setTourIndex(0);
    setActiveOverview(null);
    setActiveCategory((prev) => (prev === key ? null : key));
  }, []);

  const selectOverview = useCallback((key: OverviewGroupKey) => {
    setTourIndex(0);
    setActiveCategory(null);
    setActiveOverview((prev) => (prev === key ? null : key));
  }, []);

  const clearCategory = useCallback(() => {
    setTourIndex(0);
    setActiveCategory(null);
  }, []);

  const clearOverview = useCallback(() => {
    setActiveOverview(null);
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
        repos,
        activeRepoId,
        commits,
        activeCommitSha,
        switchingCommit,
        refreshing,
        actionError,
        refresh,
        selectRepo,
        selectCommit,
        addRepo,
        pickAndAddRepo,
        removeRepo,
        activeCategory,
        activeOverview,
        activeIssues,
        selectCategory,
        selectOverview,
        clearCategory,
        clearOverview,
        tourActive,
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
