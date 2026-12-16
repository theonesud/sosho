import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ApiError } from "../../../shell/api/http";
import { fetchAtlasSnapshot } from "../api/client";
import { type BusinessGroupKey, issueKeysForCategory } from "../model/business-copy";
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
  readonly activeCategory: BusinessGroupKey | null;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly selectCategory: (key: BusinessGroupKey) => void;
  readonly clearCategory: () => void;
  readonly tourActive: boolean;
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
  const [activeCategory, setActiveCategory] = useState<BusinessGroupKey | null>(null);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourTotal, setTourTotal] = useState(0);
  const [nonce, setNonce] = useState(0);

  useSnapshotLoader(nonce, setState);

  const activeIssues = useMemo(() => issueKeysForCategory(activeCategory), [activeCategory]);
  const tourActive = activeCategory !== null;

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setNonce((n) => n + 1);
  }, []);

  const selectCategory = useCallback((key: BusinessGroupKey) => {
    setTourIndex(0);
    setActiveCategory((prev) => (prev === key ? null : key));
  }, []);

  const clearCategory = useCallback(() => {
    setTourIndex(0);
    setActiveCategory(null);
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
        activeCategory,
        activeIssues,
        selectCategory,
        clearCategory,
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
