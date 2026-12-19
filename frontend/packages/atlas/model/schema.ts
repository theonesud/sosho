import { z } from "zod";

export const atlasGitInfoSchema = z.object({
  sha: z.string(),
  short_sha: z.string(),
  branch: z.string(),
  subject: z.string(),
  committed_at: z.string(),
  dirty: z.boolean(),
});

export const atlasThresholdsSchema = z.object({
  large_file_loc: z.number().optional(),
  long_function_loc: z.number().optional(),
  complex_function_branches: z.number().optional(),
  deep_nesting_depth: z.number().optional(),
  many_params_count: z.number().optional(),
  hotspot_min_score: z.number().optional(),
  ignore_routes: z.array(z.string()).optional(),
  untested_threshold: z.number().optional(),
  unused_code_threshold: z.number().optional(),
  outdated_threshold: z.number().optional(),
});

export const atlasMetaSchema = z.object({
  generated_at: z.string(),
  deep: z.boolean(),
  repo_name: z.string().optional(),
  git: atlasGitInfoSchema.optional(),
  thresholds: atlasThresholdsSchema.optional(),
  counts: z.record(z.string(), z.number()),
});

export const atlasCommitEntrySchema = z.object({
  id: z.string(),
  short_sha: z.string(),
  subject: z.string(),
  committed_at: z.string(),
  is_head: z.boolean(),
  cached: z.boolean(),
});

export const atlasCommitListSchema = z.object({
  commits: z.array(atlasCommitEntrySchema),
  has_more: z.boolean(),
});

export const atlasUnitSchema = z.object({
  unit: z.string(),
  file_count: z.number(),
  loc: z.number(),
  lang_counts: z.record(z.string(), z.number()),
  god_count: z.number(),
  diagnostic_count: z.number(),
  arch_violation_count: z.number(),
});

export const atlasModuleSchema = z.object({
  path: z.string(),
  unit: z.string(),
  lang: z.string(),
  loc: z.number(),
  fan_in: z.number(),
  fan_out: z.number(),
  instability: z.number(),
  god: z.boolean(),
});

export const atlasModuleEdgeSchema = z.object({
  src: z.string(),
  dst: z.string(),
  lang: z.string(),
  line: z.number(),
});

export const atlasCycleSchema = z.object({
  cycle: z.string(),
  length: z.number(),
});

export const atlasArchViolationSchema = z.object({
  rule: z.string(),
  src: z.string(),
  dst: z.string(),
  line: z.number(),
  detail: z.string(),
});

export const atlasApiEdgeSchema = z.object({
  side: z.string(),
  method: z.string().nullable(),
  path: z.string(),
  path_norm: z.string(),
  file: z.string(),
  line: z.number(),
});

export const atlasApiContractSchema = z.object({
  method: z.string(),
  path_norm: z.string(),
  backend_model: z.string().nullable(),
  frontend_schema: z.string(),
  b_file: z.string(),
  b_line: z.number(),
  f_file: z.string(),
  f_line: z.number(),
  strict: z.boolean(),
});

export const atlasApiDriftSchema = z.object({
  issue: z.string(),
  method: z.string().nullable(),
  path_norm: z.string(),
  file: z.string(),
  line: z.number(),
});

export const atlasTypeDriftSchema = z.object({
  issue: z.string(),
  method: z.string().nullable(),
  path_norm: z.string(),
  field: z.string(),
  detail: z.string(),
  b_file: z.string(),
  b_line: z.number(),
  f_file: z.string(),
  f_line: z.number(),
});

export const atlasHotspotSchema = z.object({
  path: z.string(),
  unit: z.string(),
  commits: z.number(),
  fan_in: z.number(),
  fan_out: z.number(),
  violations: z.number(),
  cov_hits: z.number(),
  score: z.number(),
});

export const atlasComplexitySchema = z.object({
  issue: z.string(),
  lang: z.string(),
  file: z.string(),
  line: z.number(),
  name: z.string(),
  value: z.number(),
});

export const atlasDuplicateSchema = z.object({
  clone_id: z.number(),
  lang: z.string(),
  tokens: z.number(),
  lines: z.number(),
  file_a: z.string(),
  start_a: z.number(),
  end_a: z.number(),
  file_b: z.string(),
  start_b: z.number(),
  end_b: z.number(),
});

export const atlasDeadSymbolSchema = z.object({
  lang: z.string(),
  kind: z.string(),
  name: z.string(),
  file: z.string(),
  line: z.number(),
  symbol: z.string(),
});

export const atlasEnvDriftSchema = z.object({
  issue: z.string(),
  name: z.string(),
  file: z.string(),
  line: z.number(),
});

export const atlasUntestedSchema = z.object({
  lang: z.string(),
  kind: z.string(),
  name: z.string(),
  file: z.string(),
  line: z.number(),
});

export const atlasTestOnlySchema = z.object({
  lang: z.string(),
  kind: z.string(),
  name: z.string(),
  file: z.string(),
  line: z.number(),
});

export const atlasHiddenCouplingSchema = z.object({
  file_a: z.string(),
  file_b: z.string(),
  shared_commits: z.number(),
  coupling_score: z.number(),
});

export const atlasConfigDriftSchema = z.object({
  source: z.string(),
  line: z.number(),
  kind: z.string(),
  target: z.string(),
});

export const atlasDocDriftSchema = z.object({
  doc: z.string(),
  line: z.number(),
  kind: z.string(),
  target: z.string(),
});

export const atlasSecurityIssueSchema = z.object({
  rule: z.string(),
  severity: z.string(),
  file: z.string(),
  line: z.number(),
  detail: z.string(),
});

export const atlasPerfIssueSchema = z.object({
  rule: z.string(),
  severity: z.string(),
  file: z.string(),
  line: z.number(),
  detail: z.string(),
});

export const atlasA11yIssueSchema = z.object({
  rule: z.string(),
  severity: z.string(),
  file: z.string(),
  line: z.number(),
  detail: z.string(),
});

export const atlasProdErrorSchema = z.object({
  source: z.string(),
  file: z.string(),
  line: z.number(),
  count: z.number(),
  message: z.string(),
  last_seen: z.string(),
});

export const atlasRepoSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  data_dir: z.string(),
  graph_path: z.string(),
  is_default: z.boolean(),
  has_snapshot: z.boolean(),
  generated_at: z.string().nullable(),
});

export const atlasBrowseSchema = z.object({
  path: z.string(),
  parent: z.string().nullable(),
  entries: z.array(z.object({ name: z.string(), path: z.string(), is_repo: z.boolean() })),
});

export const atlasRepoListSchema = z.object({
  repos: z.array(atlasRepoSchema),
});

export const atlasSymbolSchema = z.object({
  symbol: z.string().optional(),
  lang: z.string(),
  kind: z.string(),
  name: z.string(),
  file: z.string(),
  line: z.number(),
  end_line: z.number(),
  fan_in: z.number().optional(),
  fan_out: z.number().optional(),
  is_local: z.boolean().optional(),
});

export const atlasSymbolEdgeSchema = z.object({
  lang: z.string(),
  src: z.union([z.number(), z.string()]),
  dst: z.union([z.number(), z.string()]),
  role: z.string(),
  line: z.number(),
  count: z.number(),
});

export const atlasSnapshotSchema = z.object({
  meta: atlasMetaSchema,
  units: z.array(atlasUnitSchema),
  modules: z.array(atlasModuleSchema),
  module_edges: z.array(atlasModuleEdgeSchema),
  cycles: z.array(atlasCycleSchema),
  arch_violations: z.array(atlasArchViolationSchema),
  api_edges: z.array(atlasApiEdgeSchema),
  api_contracts: z.array(atlasApiContractSchema),
  api_drift: z.array(atlasApiDriftSchema),
  type_drift: z.array(atlasTypeDriftSchema),
  hotspots: z.array(atlasHotspotSchema),
  complexity: z.array(atlasComplexitySchema),
  duplicates: z.array(atlasDuplicateSchema),
  dead_symbols: z.array(atlasDeadSymbolSchema),
  env_drift: z.array(atlasEnvDriftSchema).default([]),
  untested: z.array(atlasUntestedSchema).default([]),
  test_only: z.array(atlasTestOnlySchema).default([]),
  hidden_coupling: z.array(atlasHiddenCouplingSchema).default([]),
  config_drift: z.array(atlasConfigDriftSchema),
  doc_drift: z.array(atlasDocDriftSchema),
  security_issues: z.array(atlasSecurityIssueSchema).default([]),
  perf_issues: z.array(atlasPerfIssueSchema).default([]),
  a11y_issues: z.array(atlasA11yIssueSchema).default([]),
  prod_errors: z.array(atlasProdErrorSchema).default([]),
  symbols: z.array(atlasSymbolSchema).default([]),
  symbol_edges: z.array(atlasSymbolEdgeSchema).optional(),
});

export type AtlasSnapshot = z.infer<typeof atlasSnapshotSchema>;
export type AtlasUnit = z.infer<typeof atlasUnitSchema>;
export type AtlasModule = z.infer<typeof atlasModuleSchema>;
export type AtlasModuleEdge = z.infer<typeof atlasModuleEdgeSchema>;
export type AtlasApiContract = z.infer<typeof atlasApiContractSchema>;
export type AtlasApiDrift = z.infer<typeof atlasApiDriftSchema>;
export type AtlasTypeDrift = z.infer<typeof atlasTypeDriftSchema>;
export type AtlasHotspot = z.infer<typeof atlasHotspotSchema>;
export type AtlasSymbolEdge = z.infer<typeof atlasSymbolEdgeSchema>;
export type AtlasGitInfo = z.infer<typeof atlasGitInfoSchema>;
export type AtlasThresholdsOverrides = z.infer<typeof atlasThresholdsSchema>;
export type AtlasCommitPage = z.infer<typeof atlasCommitListSchema>;
export type AtlasCommitEntry = z.infer<typeof atlasCommitEntrySchema>;
export type AtlasRepo = z.infer<typeof atlasRepoSchema>;
export type AtlasBrowse = z.infer<typeof atlasBrowseSchema>;
