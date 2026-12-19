import { describe, expect, it } from "vitest";
import { type PageInput, pageStateOf, repoStatus } from "./page-state";
import { type AtlasRepo, atlasSnapshotSchema } from "./schema";

function repo(id: string, hasSnapshot: boolean): AtlasRepo {
  return {
    id,
    name: id,
    path: `/work/${id}`,
    data_dir: "",
    graph_path: "",
    is_default: false,
    has_snapshot: hasSnapshot,
    generated_at: null,
  };
}

const base: PageInput = {
  reposLoaded: true,
  unavailable: false,
  listError: null,
  repos: [],
  activeRepoId: null,
  scans: new Map(),
  load: { kind: "loading" },
};

describe("pageStateOf", () => {
  it("follows the life of one added project from empty to ready", () => {
    expect(pageStateOf({ ...base, reposLoaded: false }).kind).toBe("loading");
    expect(pageStateOf(base).kind).toBe("empty");
    const added = [repo("a", false)];
    const withRepo = { ...base, repos: added, activeRepoId: "a" };
    expect(pageStateOf(withRepo).kind).toBe("unscanned");
    const scans = new Map([["a", { kind: "scanning" as const }]]);
    expect(pageStateOf({ ...withRepo, scans }).kind).toBe("scanning");
    const failed = new Map([["a", { kind: "failed" as const, message: "boom" }]]);
    expect(pageStateOf({ ...withRepo, scans: failed })).toEqual({
      kind: "failed",
      repo: added[0],
      message: "boom",
    });
    const scanned = { ...withRepo, repos: [repo("a", true)] };
    expect(pageStateOf(scanned).kind).toBe("loading");
    expect(pageStateOf({ ...scanned, load: { kind: "missing", message: "m" } }).kind).toBe(
      "unscanned",
    );
    expect(pageStateOf({ ...scanned, load: { kind: "error", message: "e" } }).kind).toBe("error");
  });

  it("reports an unavailable service before anything else", () => {
    const input = { ...base, repos: [repo("a", true)], activeRepoId: "a", unavailable: true };
    expect(pageStateOf(input).kind).toBe("unavailable");
  });

  it("keeps the graph visible while a ready project scans again", () => {
    const snapshot = atlasSnapshotSchema.parse({
      meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
      units: [],
      modules: [],
      module_edges: [],
      cycles: [],
      arch_violations: [],
      api_edges: [],
      api_contracts: [],
      api_drift: [],
      type_drift: [],
      hotspots: [],
      complexity: [],
      duplicates: [],
      dead_symbols: [],
      config_drift: [],
      doc_drift: [],
    });
    const input: PageInput = {
      ...base,
      repos: [repo("a", true)],
      activeRepoId: "a",
      scans: new Map([["a", { kind: "scanning" }]]),
      load: { kind: "ready", repoId: "a", snapshot },
    };
    expect(pageStateOf(input).kind).toBe("ready");
    const other = { ...input, activeRepoId: "b", repos: [repo("b", true)] };
    const scans = new Map([["b", { kind: "scanning" as const }]]);
    expect(pageStateOf({ ...other, scans }).kind).toBe("scanning");
  });
});

describe("repoStatus", () => {
  it("prefers the scan status over the snapshot flag", () => {
    expect(repoStatus(repo("a", true), { kind: "scanning" })).toBe("scanning");
    expect(repoStatus(repo("a", false), undefined)).toBe("unscanned");
    expect(repoStatus(repo("a", true), undefined)).toBe("ready");
  });
});
