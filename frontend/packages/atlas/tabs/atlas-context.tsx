import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { ApiError } from "../../../shell/api/http";
import { fetchAtlasSnapshot } from "../api/client";
import type { AtlasSnapshot } from "../model/schema";

export type AtlasLoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "missing"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly snapshot: AtlasSnapshot };

interface AtlasContextValue {
  readonly state: AtlasLoadState;
  readonly refresh: () => void;
  readonly issuesOnly: boolean;
  readonly setIssuesOnly: (value: boolean) => void;
  readonly query: string;
  readonly setQuery: (value: string) => void;
  readonly blastEnabled: boolean;
  readonly setBlastEnabled: (value: boolean) => void;
  readonly showTests: boolean;
  readonly setShowTests: (value: boolean) => void;
  readonly showHints: boolean;
  readonly setShowHints: (value: boolean) => void;
}

const AtlasContext = createContext<AtlasContextValue | null>(null);

export function AtlasProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AtlasLoadState>({ kind: "loading" });
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [blastEnabled, setBlastEnabled] = useState(false);
  const [showTests, setShowTests] = useState(false);
  const [showHints, setShowHints] = useState(false);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setNonce((n) => n + 1);
  }, []);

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
  }, [nonce]);

  return (
    <AtlasContext.Provider
      value={{
        state,
        refresh,
        issuesOnly,
        setIssuesOnly,
        query,
        setQuery,
        blastEnabled,
        setBlastEnabled,
        showTests,
        setShowTests,
        showHints,
        setShowHints,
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
