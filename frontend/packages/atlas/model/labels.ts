const ISSUE_LABELS: Readonly<Record<string, string>> = {
  unknown_in_backend: "Missing in backend",
  broken_call: "Broken call",
  kind_mismatch: "Type mismatch",
  missing_in_frontend: "Missing in frontend",
  ignored_by_frontend: "Ignored by frontend",
  optional_mismatch: "Optionality hint",
  orphan_endpoint: "Unused endpoint",
  mutual: "Mutual import",
  against_flow: "Layer violation",
  unit_cycle: "Import cycle",
  complex_function: "Complex function",
  long_function: "Long function",
  large_file: "Large file",
  many_params: "Too many parameters",
};

export function issueLabel(code: string): string {
  return ISSUE_LABELS[code] ?? code.replace(/_/g, " ");
}

export function isRealTypeDrift(issue: string): boolean {
  return (
    issue === "unknown_in_backend" || issue === "kind_mismatch" || issue === "missing_in_frontend"
  );
}

export function isTestUnit(unit: string): boolean {
  return unit === "tests" || unit.endsWith("/tests") || unit.includes("/tests/");
}
