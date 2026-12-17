import type { AtlasSnapshot } from "./schema";

export interface AtlasThresholds {
  readonly large_file_loc: number;
  readonly long_function_loc: number;
  readonly complex_function_branches: number;
  readonly deep_nesting_depth: number;
  readonly many_params_count: number;
  readonly hotspot_min_score: number;
  readonly ignore_routes: readonly string[];
  readonly untested_threshold: number;
  readonly unused_code_threshold: number;
  readonly outdated_threshold: number;
}

export const DEFAULT_ATLAS_THRESHOLDS: AtlasThresholds = {
  large_file_loc: 1000,
  long_function_loc: 350,
  complex_function_branches: 55,
  deep_nesting_depth: 6,
  many_params_count: 6,
  hotspot_min_score: 300,
  ignore_routes: ["/health"],
  untested_threshold: 500,
  unused_code_threshold: 100,
  outdated_threshold: 100,
};

export function resolveAtlasThresholds(snapshot: AtlasSnapshot): AtlasThresholds {
  const o = snapshot.meta.thresholds;
  if (!o) return DEFAULT_ATLAS_THRESHOLDS;
  return {
    large_file_loc: o.large_file_loc ?? DEFAULT_ATLAS_THRESHOLDS.large_file_loc,
    long_function_loc: o.long_function_loc ?? DEFAULT_ATLAS_THRESHOLDS.long_function_loc,
    complex_function_branches:
      o.complex_function_branches ?? DEFAULT_ATLAS_THRESHOLDS.complex_function_branches,
    deep_nesting_depth: o.deep_nesting_depth ?? DEFAULT_ATLAS_THRESHOLDS.deep_nesting_depth,
    many_params_count: o.many_params_count ?? DEFAULT_ATLAS_THRESHOLDS.many_params_count,
    hotspot_min_score: o.hotspot_min_score ?? DEFAULT_ATLAS_THRESHOLDS.hotspot_min_score,
    ignore_routes: o.ignore_routes ?? DEFAULT_ATLAS_THRESHOLDS.ignore_routes,
    untested_threshold: o.untested_threshold ?? DEFAULT_ATLAS_THRESHOLDS.untested_threshold,
    unused_code_threshold:
      o.unused_code_threshold ?? DEFAULT_ATLAS_THRESHOLDS.unused_code_threshold,
    outdated_threshold: o.outdated_threshold ?? DEFAULT_ATLAS_THRESHOLDS.outdated_threshold,
  };
}

function complexityLimit(issue: string, t: AtlasThresholds): number | null {
  switch (issue) {
    case "large_file":
      return t.large_file_loc;
    case "long_function":
      return t.long_function_loc;
    case "complex_function":
      return t.complex_function_branches;
    case "deep_nesting":
      return t.deep_nesting_depth;
    case "many_params":
      return t.many_params_count;
    default:
      return null;
  }
}

export function applyAtlasThresholds(snapshot: AtlasSnapshot): AtlasSnapshot {
  const t = resolveAtlasThresholds(snapshot);
  const ignoredRoutes = new Set(t.ignore_routes);

  const complexity = snapshot.complexity.filter((c) => {
    const limit = complexityLimit(c.issue, t);
    return limit === null || c.value >= limit;
  });
  const hotspots = snapshot.hotspots.filter((h) => h.score >= t.hotspot_min_score);
  const api_drift = snapshot.api_drift.filter(
    (d) => !(d.issue === "orphan_endpoint" && ignoredRoutes.has(d.path_norm)),
  );

  const untested = snapshot.untested.length < t.untested_threshold ? [] : snapshot.untested;

  const unusedTotal = snapshot.dead_symbols.length + snapshot.test_only.length;
  const dead_symbols = unusedTotal < t.unused_code_threshold ? [] : snapshot.dead_symbols;
  const test_only = unusedTotal < t.unused_code_threshold ? [] : snapshot.test_only;

  const secretEnv = snapshot.env_drift.filter((e) => e.issue === "public_secret");
  const nonSecretEnvCount = snapshot.env_drift.length - secretEnv.length;
  const outdatedTotal =
    nonSecretEnvCount + snapshot.config_drift.length + snapshot.doc_drift.length;
  const keepOutdated = outdatedTotal >= t.outdated_threshold;

  return {
    ...snapshot,
    complexity,
    hotspots,
    api_drift,
    untested,
    dead_symbols,
    test_only,
    env_drift: keepOutdated ? snapshot.env_drift : secretEnv,
    config_drift: keepOutdated ? snapshot.config_drift : [],
    doc_drift: keepOutdated ? snapshot.doc_drift : [],
  };
}
