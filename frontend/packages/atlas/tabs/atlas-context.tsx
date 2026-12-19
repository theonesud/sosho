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
import { useToast } from "../../../shell/lib/toast";
import {
  addAtlasRepo,
  fetchAtlasCommitSnapshot,
  fetchAtlasCommits,
  fetchAtlasRepos,
  fetchAtlasSnapshot,
  refreshAtlasSnapshot,
  removeAtlasRepo,
} from "../api/client";
import {
  type BusinessGroupKey,
  issueKeysForCategory,
  issueKeysForOverview,
  type OverviewGroupKey,
} from "../model/business-copy";
import { startFolder } from "../model/folder-picker";
import {
  type AtlasLoadState,
  type AtlasPage,
  pageStateOf,
  type ScanStatus,
} from "../model/page-state";
import type { AtlasCommitEntry, AtlasRepo, AtlasSnapshot } from "../model/schema";
import { applyAtlasThresholds } from "../model/thresholds";
import type { AtlasIssueKey } from "../scene/types";

interface AtlasContextValue {
  readonly state: AtlasLoadState;
  readonly page: AtlasPage;
  readonly scans: ReadonlyMap<string, ScanStatus>;
  readonly pickerOpen: boolean;
  readonly pickerStart: string;
  readonly openPicker: () => void;
  readonly closePicker: () => void;
  readonly retry: () => void;
  readonly scanRepo: (id: string) => Promise<void>;
  readonly repos: readonly AtlasRepo[];
  readonly activeRepoId: string | null;
  readonly commits: readonly AtlasCommitEntry[];
  readonly commitsHasMore: boolean;
  readonly commitsLoading: boolean;
  readonly commitsError: string | null;
  readonly commitQuery: string;
  readonly setCommitQuery: (query: string) => void;
  readonly loadMoreCommits: () => void;
  readonly pinnedCommit: AtlasCommitEntry | null;
  readonly activeCommitSha: string | null;
  readonly switchingCommit: boolean;
  readonly refreshing: boolean;
  readonly refresh: () => void;
  readonly selectRepo: (id: string) => void;
  readonly selectCommit: (sha: string | null) => void;
  readonly addRepo: (path: string) => Promise<string | null>;
  readonly removeRepo: (id: string) => Promise<void>;
  readonly activeCategory: BusinessGroupKey | null;
  readonly activeOverview: OverviewGroupKey | null;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly hoverIssues: ReadonlySet<AtlasIssueKey>;
  readonly hoverCategory: (key: BusinessGroupKey | null) => void;
  readonly hoverOverview: (key: OverviewGroupKey | null) => void;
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

const COMMIT_PAGE_SIZE = 50;

const AtlasContext = createContext<AtlasContextValue | null>(null);

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function isUnavailable(error: unknown): boolean {
  return error instanceof ApiError && error.code === "atlas_service_unavailable";
}

export function AtlasProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AtlasLoadState>({ kind: "loading" });
  const [repos, setRepos] = useState<readonly AtlasRepo[]>([]);
  const [reposLoaded, setReposLoaded] = useState(false);
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
  const [commits, setCommits] = useState<readonly AtlasCommitEntry[]>([]);
  const [commitsHasMore, setCommitsHasMore] = useState(false);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<string | null>(null);
  const [commitQuery, setCommitQuery] = useState("");
  const [pinnedCommit, setPinnedCommit] = useState<AtlasCommitEntry | null>(null);
  const commitsRef = useRef<readonly AtlasCommitEntry[]>([]);
  const commitsTokenRef = useRef(0);
  const [activeCommitSha, setActiveCommitSha] = useState<string | null>(null);
  const [switchingCommit, setSwitchingCommit] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [scans, setScans] = useState<ReadonlyMap<string, ScanStatus>>(new Map());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [lastAddedPath, setLastAddedPath] = useState<string | null>(null);
  const toast = useToast();
  const scansRef = useRef<ReadonlyMap<string, ScanStatus>>(scans);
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
        setUnavailable(false);
        setListError(null);
        setActiveRepoId((prev) => {
          if (prev && list.some((r) => r.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
        return list;
      })
      .catch((error: unknown) => {
        setReposLoaded(true);
        if (isUnavailable(error)) setUnavailable(true);
        else setListError(errorText(error, "The project list did not load."));
        return [] as readonly AtlasRepo[];
      });
  }, []);

  const updateScan = useCallback((id: string, status: ScanStatus | null) => {
    const next = new Map(scansRef.current);
    if (status) next.set(id, status);
    else next.delete(id);
    scansRef.current = next;
    setScans(next);
  }, []);
  const fetchCommitsPage = useCallback(
    (append: boolean) => {
      const token = ++commitsTokenRef.current;
      if (!activeRepoId) {
        commitsRef.current = [];
        setCommits([]);
        setCommitsHasMore(false);
        setCommitsLoading(false);
        setCommitsError(null);
        return;
      }
      const offset = append ? commitsRef.current.length : 0;
      setCommitsLoading(true);
      setCommitsError(null);
      void fetchAtlasCommits(activeRepoId, { offset, limit: COMMIT_PAGE_SIZE, q: commitQuery })
        .then((page) => {
          if (token !== commitsTokenRef.current) return;
          const next = append ? [...commitsRef.current, ...page.commits] : [...page.commits];
          commitsRef.current = next;
          setCommits(next);
          setCommitsHasMore(page.has_more);
          setCommitsLoading(false);
        })
        .catch((error: unknown) => {
          if (token !== commitsTokenRef.current) return;
          setCommitsLoading(false);
          setCommitsError(errorText(error, "The history did not load."));
        });
    },
    [activeRepoId, commitQuery],
  );
  const loadCommitsList = useCallback(() => fetchCommitsPage(false), [fetchCommitsPage]);
  const loadMoreCommits = useCallback(() => fetchCommitsPage(true), [fetchCommitsPage]);

  useEffect(() => {
    void loadReposList();
  }, [loadReposList]);

  useEffect(() => {
    loadCommitsList();
  }, [loadCommitsList]);

  const activeHasSnapshot = repos.find((r) => r.id === activeRepoId)?.has_snapshot ?? false;

  useEffect(() => {
    if (!reposLoaded) return;
    if (!activeRepoId || !activeHasSnapshot) {
      loadedRepoRef.current = null;
      setSwitchingCommit(false);
      setState({ kind: "loading" });
      return;
    }
    let active = true;
    void nonce;
    const cacheKey = `${activeRepoId}:${activeCommitSha ?? "head"}`;
    const cached = snapshotCacheRef.current.get(cacheKey);
    if (cached) {
      loadedRepoRef.current = activeRepoId;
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
        setSwitchingCommit(false);
        setState({ kind: "ready", repoId: activeRepoId, snapshot });
        if (activeCommitSha) {
          const next = commitsRef.current.map((c) =>
            c.id === activeCommitSha ? { ...c, cached: true } : c,
          );
          commitsRef.current = next;
          setCommits(next);
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSwitchingCommit(false);
        if (isUnavailable(error)) {
          setUnavailable(true);
          return;
        }
        if (error instanceof ApiError && error.code === "atlas_snapshot_missing") {
          setState({ kind: "missing", message: error.message });
          return;
        }
        setState({ kind: "error", message: errorText(error, "The results did not load.") });
      });
    return () => {
      active = false;
    };
  }, [reposLoaded, activeRepoId, activeHasSnapshot, activeCommitSha, nonce]);

  const activeIssues = useMemo(
    () =>
      activeCategory ? issueKeysForCategory(activeCategory) : issueKeysForOverview(activeOverview),
    [activeCategory, activeOverview],
  );
  const [hover, setHover] = useState<
    | { readonly kind: "category"; readonly key: BusinessGroupKey }
    | { readonly kind: "overview"; readonly key: OverviewGroupKey }
    | null
  >(null);
  const hoverIssues = useMemo(() => {
    if (hover === null) return new Set<AtlasIssueKey>();
    return hover.kind === "category"
      ? issueKeysForCategory(hover.key)
      : issueKeysForOverview(hover.key);
  }, [hover]);
  const hoverCategory = useCallback(
    (key: BusinessGroupKey | null) => setHover(key ? { kind: "category", key } : null),
    [],
  );
  const hoverOverview = useCallback(
    (key: OverviewGroupKey | null) => setHover(key ? { kind: "overview", key } : null),
    [],
  );
  const tourActive = activeCategory !== null;
  const page = useMemo(
    () =>
      pageStateOf({ reposLoaded, unavailable, listError, repos, activeRepoId, scans, load: state }),
    [reposLoaded, unavailable, listError, repos, activeRepoId, scans, state],
  );
  const refreshing = activeRepoId !== null && scans.get(activeRepoId)?.kind === "scanning";
  const pickerStart = startFolder(lastAddedPath ?? repos.at(-1)?.path ?? null);
  const openPicker = useCallback(() => setPickerOpen(true), []);
  const closePicker = useCallback(() => setPickerOpen(false), []);

  const scanRepo = useCallback(
    async (targetRepoId: string) => {
      if (scansRef.current.get(targetRepoId)?.kind === "scanning") return;
      const prefix = `${targetRepoId}:`;
      updateScan(targetRepoId, { kind: "scanning" });
      try {
        const snapshot = applyAtlasThresholds(await refreshAtlasSnapshot(targetRepoId));
        for (const key of snapshotCacheRef.current.keys()) {
          if (key.startsWith(prefix)) snapshotCacheRef.current.delete(key);
        }
        snapshotCacheRef.current.set(`${prefix}head`, snapshot);
        if (snapshot.meta.git?.sha) {
          snapshotCacheRef.current.set(`${prefix}${snapshot.meta.git.sha}`, snapshot);
        }
        updateScan(targetRepoId, null);
        await loadReposList();
        if (activeRepoRef.current !== targetRepoId) return;
        setActiveCommitSha(null);
        setState({ kind: "ready", repoId: targetRepoId, snapshot });
        loadCommitsList();
      } catch (error: unknown) {
        if (isUnavailable(error)) {
          updateScan(targetRepoId, null);
          setUnavailable(true);
          return;
        }
        const message = errorText(error, "The scan failed.");
        updateScan(targetRepoId, { kind: "failed", message });
        toast.danger("The scan failed.", { description: message });
      }
    },
    [updateScan, loadReposList, loadCommitsList, toast],
  );

  const refresh = useCallback(() => {
    if (activeRepoId) void scanRepo(activeRepoId);
  }, [activeRepoId, scanRepo]);

  const retry = useCallback(() => {
    setReposLoaded(false);
    void loadReposList();
    setNonce((n) => n + 1);
  }, [loadReposList]);

  const selectRepo = useCallback((id: string) => {
    setTourIndex(0);
    setActiveCategory(null);
    setActiveOverview(null);
    setActiveCommitSha(null);
    setPinnedCommit(null);
    setCommitQuery("");
    setActiveRepoId(id);
  }, []);

  const selectCommit = useCallback((sha: string | null) => {
    setTourIndex(0);
    setActiveCommitSha(sha);
    setPinnedCommit(sha ? (commitsRef.current.find((c) => c.id === sha) ?? null) : null);
  }, []);

  const addRepo = useCallback(
    async (path: string): Promise<string | null> => {
      try {
        const added = await addAtlasRepo(path, false);
        await loadReposList();
        setTourIndex(0);
        setActiveCategory(null);
        setActiveCommitSha(null);
        setActiveRepoId(added.id);
        setLastAddedPath(added.path);
        setPickerOpen(false);
        void scanRepo(added.id);
        return null;
      } catch (error: unknown) {
        if (isUnavailable(error)) {
          setPickerOpen(false);
          setUnavailable(true);
          return null;
        }
        return errorText(error, "The project was not added.");
      }
    },
    [loadReposList, scanRepo],
  );

  const removeRepo = useCallback(
    async (id: string) => {
      try {
        await removeAtlasRepo(id);
        updateScan(id, null);
        const nextRepos = await loadReposList();
        if (activeRepoRef.current === id) {
          setActiveCommitSha(null);
          setActiveRepoId(nextRepos[0]?.id ?? null);
          setNonce((n) => n + 1);
        }
        toast.success("The project is removed.");
      } catch (error: unknown) {
        toast.danger("The project was not removed.", {
          description: errorText(error, "Try again."),
        });
      }
    },
    [loadReposList, updateScan, toast],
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
        page,
        scans,
        pickerOpen,
        pickerStart,
        openPicker,
        closePicker,
        retry,
        scanRepo,
        repos,
        activeRepoId,
        commits,
        commitsHasMore,
        commitsLoading,
        commitsError,
        commitQuery,
        setCommitQuery,
        loadMoreCommits,
        pinnedCommit,
        activeCommitSha,
        switchingCommit,
        refreshing,
        refresh,
        selectRepo,
        selectCommit,
        addRepo,
        removeRepo,
        activeCategory,
        activeOverview,
        activeIssues,
        selectCategory,
        selectOverview,
        clearCategory,
        clearOverview,
        hoverIssues,
        hoverCategory,
        hoverOverview,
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
