import type { AtlasRepo, AtlasSnapshot } from "./schema";

export type AtlasLoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "missing"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly repoId: string; readonly snapshot: AtlasSnapshot };

export type ScanStatus =
  | { readonly kind: "scanning" }
  | { readonly kind: "failed"; readonly message: string };

export type RepoStatus = "ready" | "scanning" | "failed" | "unscanned";

export type AtlasPage =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "empty" }
  | { readonly kind: "scanning"; readonly repo: AtlasRepo }
  | { readonly kind: "failed"; readonly repo: AtlasRepo; readonly message: string }
  | { readonly kind: "unscanned"; readonly repo: AtlasRepo }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly repoId: string; readonly snapshot: AtlasSnapshot };

export interface PageInput {
  readonly reposLoaded: boolean;
  readonly unavailable: boolean;
  readonly listError: string | null;
  readonly repos: readonly AtlasRepo[];
  readonly activeRepoId: string | null;
  readonly scans: ReadonlyMap<string, ScanStatus>;
  readonly load: AtlasLoadState;
}

export function repoStatus(repo: AtlasRepo, scan: ScanStatus | undefined): RepoStatus {
  if (scan) return scan.kind;
  return repo.has_snapshot ? "ready" : "unscanned";
}

export function pageStateOf(input: PageInput): AtlasPage {
  const { load } = input;
  if (input.unavailable) return { kind: "unavailable" };
  if (!input.reposLoaded) return { kind: "loading" };
  if (input.listError) return { kind: "error", message: input.listError };
  const repo = input.repos.find((r) => r.id === input.activeRepoId) ?? input.repos[0];
  if (!repo) return { kind: "empty" };
  if (load.kind === "ready" && load.repoId === repo.id) {
    return { kind: "ready", repoId: repo.id, snapshot: load.snapshot };
  }
  const scan = input.scans.get(repo.id);
  if (scan?.kind === "scanning") return { kind: "scanning", repo };
  if (scan?.kind === "failed") return { kind: "failed", repo, message: scan.message };
  if (!repo.has_snapshot || load.kind === "missing") return { kind: "unscanned", repo };
  if (load.kind === "error") return { kind: "error", message: load.message };
  return { kind: "loading" };
}
