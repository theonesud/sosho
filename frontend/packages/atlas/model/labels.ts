import type { AtlasNodeKind } from "../scene/types";

const ISSUE_LABELS: Readonly<Record<string, string>> = {
  unknown_in_backend: "API data mismatch",
  broken_call: "Broken API call",
  kind_mismatch: "API data mismatch",
  missing_in_frontend: "API data mismatch",
  ignored_by_frontend: "Minor API data hint",
  optional_mismatch: "Minor API data hint",
  orphan_endpoint: "Unused endpoint",
  mutual: "Dependency cycle",
  against_flow: "Architecture violation",
  unit_cycle: "Dependency cycle",
  complex_function: "High complexity",
  long_function: "High complexity",
  deep_nesting: "High complexity",
  large_file: "High complexity",
  many_params: "High complexity",
  god_modules: "Oversized file",
  dead_symbols: "Unused code",
  test_only: "Unused code",
  unused_code: "Unused code",
  hotspots: "Hotspot",
  duplicates: "Duplicate code",
  config_drift: "Configuration drift",
  doc_drift: "Documentation drift",
  env_drift: "Environment variable drift",
  missing_in_infra: "Missing env definition",
  dead_in_infra: "Unused env definition",
  public_secret: "Leaked secret env",
  untested: "Untested code",
  hidden_coupling: "Hidden co-change",
  security_issues: "Security risk",
  hardcoded_secret: "Hardcoded secret",
  unsafe_code: "Unsafe code pattern",
  unpinned_dependency: "Unpinned dependency",
  perf_issues: "Performance risk",
  large_asset: "Large asset",
  blocking_async_io: "Blocking call in async code",
  wildcard_bundle_import: "Heavy bundle import",
  unsafe_sql_query: "Unbounded or dynamic SQL",
  a11y_issues: "Accessibility gap",
  img_missing_alt: "Image missing alt text",
  clickable_non_interactive: "Clickable non-interactive element",
  positive_tabindex: "Positive tabIndex",
  autofocus_usage: "Auto-focus usage",
  prod_errors: "Production error",
};

const KIND_LABELS: Readonly<Record<AtlasNodeKind, string>> = {
  folder: "Folder",
  file: "File",
  type: "Type",
  function: "Function",
  variable: "Variable",
};

export function canonicalKindLabel(kind: AtlasNodeKind): string {
  return KIND_LABELS[kind];
}

export function issueLabel(code: string): string {
  return ISSUE_LABELS[code] ?? code.replace(/_/g, " ");
}

export function isRealTypeDrift(issue: string): boolean {
  return (
    issue === "unknown_in_backend" || issue === "kind_mismatch" || issue === "missing_in_frontend"
  );
}

export function isBusinessOrphanEndpoint(pathNorm: string): boolean {
  return pathNorm !== "/health";
}

export function isTestUnit(unit: string): boolean {
  return unit === "tests" || unit.endsWith("/tests") || unit.includes("/tests/");
}
