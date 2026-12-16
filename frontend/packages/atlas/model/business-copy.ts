import type {
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasIssueKey,
  AtlasSeverity,
  AtlasWireKind,
  AtlasZoomScale,
} from "../scene/types";
import {
  type FindingsBucket,
  matchingCyclesForEdge,
  matchingHiddenCouplingForEdge,
} from "./findings-index";
import { isRealTypeDrift, issueLabel } from "./labels";
import type { AtlasSnapshot } from "./schema";

export type BusinessGroupKey = "live_risk" | "tangled" | "fragile_core" | "waste";
export type OverviewGroupKey = "complexity" | "untested" | "unused_code" | "outdated";

export type RealIssueKey = Exclude<AtlasIssueKey, "all_issues">;

export interface IssueBusinessMeta {
  readonly key: RealIssueKey;
  readonly label: string;
  readonly tone: AtlasSeverity;
  readonly group: BusinessGroupKey | OverviewGroupKey;
  readonly subtitle: string;
  readonly whyItMatters: string;
  readonly howToSolve: string;
  readonly shortFix: string;
}

export const ISSUE_BUSINESS_META: Readonly<Record<RealIssueKey, IssueBusinessMeta>> = {
  broken_call: {
    key: "broken_call",
    label: "Broken API call",
    tone: "danger",
    group: "live_risk",
    subtitle: "Screen calls a backend route that does not exist",
    whyItMatters: "A screen action can fail for users.",
    howToSolve: "Point the screen request to an active backend route, or restore the absent route.",
    shortFix: "Point to active service or restore.",
  },
  type_drift: {
    key: "type_drift",
    label: "API data mismatch",
    tone: "danger",
    group: "live_risk",
    subtitle: "Frontend and backend disagree on field names or types",
    whyItMatters: "A screen can show blank or wrong data.",
    howToSolve: "Align the field name and type on both sides, then run the contract check.",
    shortFix: "Match field on both sides.",
  },
  public_secret: {
    key: "public_secret",
    label: "Leaked secret env",
    tone: "danger",
    group: "live_risk",
    subtitle: "Private key or secret exposed to browser code",
    whyItMatters: "Anyone inspecting the app can read private credentials.",
    howToSolve: "Move the secret read to a backend service and keep it out of client bundles.",
    shortFix: "Move secret to server.",
  },
  hotspots: {
    key: "hotspots",
    label: "Hotspot",
    tone: "warning",
    group: "fragile_core",
    subtitle: "Edited often with many links and low test coverage",
    whyItMatters: "Frequent edits here carry high regression risk.",
    howToSolve: "Split out one responsibility and add a test for the main user path.",
    shortFix: "Split area and add test.",
  },
  hidden_coupling: {
    key: "hidden_coupling",
    label: "Hidden co-change",
    tone: "warning",
    group: "tangled",
    subtitle: "Two separate files always change together",
    whyItMatters: "An edit in one file can silently break the other file.",
    howToSolve: "Share one contract or helper between both files, or document the link.",
    shortFix: "Share one common helper.",
  },
  untested: {
    key: "untested",
    label: "Untested code",
    tone: "warning",
    group: "fragile_core",
    subtitle: "Code has zero test reach and zero coverage hits",
    whyItMatters: "Edits here have no automated safety check.",
    howToSolve: "Add one user journey test for this flow before the next edit.",
    shortFix: "Add 1 safety test.",
  },
  arch_violations: {
    key: "arch_violations",
    label: "Architecture violation",
    tone: "danger",
    group: "tangled",
    subtitle: "Import crosses a forbidden layer boundary",
    whyItMatters: "Layers become tangled and harder to change safely.",
    howToSolve: "Move the shared logic to a lower layer or pass data through the boundary.",
    shortFix: "Remove direct link.",
  },
  cycles: {
    key: "cycles",
    label: "Dependency cycle",
    tone: "danger",
    group: "tangled",
    subtitle: "Files import each other in a loop",
    whyItMatters: "Small edits can trigger ripple failures across modules.",
    howToSolve: "Move the shared logic into a small third module that both sides import.",
    shortFix: "Extract shared part to break loop.",
  },
  god_modules: {
    key: "god_modules",
    label: "Oversized file",
    tone: "danger",
    group: "fragile_core",
    subtitle: "One file holds too many lines and links",
    whyItMatters: "Changes take longer and can break unrelated features.",
    howToSolve: "Split one cohesive feature into its own smaller file.",
    shortFix: "Split into smaller files.",
  },
  complexity: {
    key: "complexity",
    label: "High complexity",
    tone: "danger",
    group: "fragile_core",
    subtitle: "Long or deeply nested logic that is hard to read",
    whyItMatters: "Complex code slows down reviews and hides edge-case bugs.",
    howToSolve: "Extract small helper functions and return early on invalid cases.",
    shortFix: "Extract small helper functions.",
  },
  duplicates: {
    key: "duplicates",
    label: "Duplicate code",
    tone: "warning",
    group: "waste",
    subtitle: "Same logic block copied across files",
    whyItMatters: "A fix in one copy can miss the other copy.",
    howToSolve: "Extract the shared logic into one helper and reuse it in both places.",
    shortFix: "Merge into 1 shared helper.",
  },
  unused_code: {
    key: "unused_code",
    label: "Unused code",
    tone: "warning",
    group: "waste",
    subtitle: "Dead symbols or code used only in tests",
    whyItMatters: "Unused code adds noise and slows down every scan and edit.",
    howToSolve: "Delete dead code, or move test-only helpers into the test folder.",
    shortFix: "Delete unused item.",
  },
  orphan_endpoint: {
    key: "orphan_endpoint",
    label: "Unused endpoint",
    tone: "warning",
    group: "waste",
    subtitle: "Backend route has no frontend caller",
    whyItMatters: "Unconnected routes expand the surface that the team must maintain.",
    howToSolve: "Connect the intended caller or remove the unused route.",
    shortFix: "Delete or connect endpoint.",
  },
  config_drift: {
    key: "config_drift",
    label: "Configuration drift",
    tone: "warning",
    group: "outdated",
    subtitle: "Config file points to a missing target",
    whyItMatters: "Builds or deploys can fail when config paths fall out of date.",
    howToSolve: "Update the config reference to match the current file or key.",
    shortFix: "Update reference or delete entry.",
  },
  doc_drift: {
    key: "doc_drift",
    label: "Documentation drift",
    tone: "warning",
    group: "outdated",
    subtitle: "Doc link or reference points to a missing target",
    whyItMatters: "Outdated docs mislead engineers and agents.",
    howToSolve: "Update or remove the broken reference in the markdown file.",
    shortFix: "Update reference or delete entry.",
  },
  env_drift: {
    key: "env_drift",
    label: "Environment variable drift",
    tone: "warning",
    group: "outdated",
    subtitle: "Env variable is missing, unused, or exposed to browser code",
    whyItMatters: "Missing or leaked env values can break deploys or expose secrets.",
    howToSolve: "Define missing variables in env config and keep secrets on the backend.",
    shortFix: "Add setting or remove entry.",
  },
  security_issues: {
    key: "security_issues",
    label: "Security and package risk",
    tone: "danger",
    group: "live_risk",
    subtitle: "Hardcoded secret, unsafe code pattern, or unpinned dependency",
    whyItMatters: "Attackers can exploit unsafe patterns or steal exposed credentials.",
    howToSolve: "Move secrets to env config, remove unsafe calls, and pin exact versions.",
    shortFix: "Remove secret or unsafe pattern.",
  },
  prod_errors: {
    key: "prod_errors",
    label: "Production error",
    tone: "danger",
    group: "live_risk",
    subtitle: "Live error log points to failures in this file",
    whyItMatters: "Active production errors directly impact users right now.",
    howToSolve: "Inspect the error message at the reported line and add a regression test.",
    shortFix: "Fix live error and add test.",
  },
  perf_issues: {
    key: "perf_issues",
    label: "Performance and size risk",
    tone: "warning",
    group: "fragile_core",
    subtitle: "Heavy bundle import, large asset, blocking async I/O, or slow SQL",
    whyItMatters: "Slow queries and oversized assets degrade page load and server latency.",
    howToSolve: "Use specific imports, async I/O, explicit SQL columns, or smaller assets.",
    shortFix: "Optimize import, query, or asset.",
  },
  a11y_issues: {
    key: "a11y_issues",
    label: "Accessibility gap",
    tone: "warning",
    group: "fragile_core",
    subtitle: "Missing alt text, missing keyboard support, or focus trap",
    whyItMatters: "Keyboard and screen-reader users cannot navigate affected controls.",
    howToSolve: "Use native interactive elements, add alt attributes, and keep natural tab order.",
    shortFix: "Add alt text or keyboard handler.",
  },
};

export interface BusinessGroupDef {
  readonly key: BusinessGroupKey;
  readonly title: string;
  readonly tone: AtlasSeverity;
  readonly items: readonly RealIssueKey[];
}

export const BUSINESS_GROUPS: readonly BusinessGroupDef[] = [
  {
    key: "live_risk",
    title: "Live user and security risks",
    tone: "danger",
    items: ["broken_call", "type_drift", "public_secret", "security_issues", "prod_errors"],
  },
  {
    key: "tangled",
    title: "Tangled connections",
    tone: "danger",
    items: ["arch_violations", "cycles"],
  },
  {
    key: "fragile_core",
    title: "Fragile core",
    tone: "warning",
    items: ["god_modules", "hotspots", "perf_issues", "a11y_issues"],
  },
  {
    key: "waste",
    title: "Waste and duplication",
    tone: "warning",
    items: ["duplicates", "orphan_endpoint"],
  },
];

export interface OverviewGroupDef {
  readonly key: OverviewGroupKey;
  readonly title: string;
  readonly tone: AtlasSeverity;
  readonly items: readonly RealIssueKey[];
}

export const OVERVIEW_GROUPS: readonly OverviewGroupDef[] = [
  {
    key: "complexity",
    title: "High complexity",
    tone: "danger",
    items: ["complexity"],
  },
  {
    key: "untested",
    title: "Untested code",
    tone: "warning",
    items: ["untested"],
  },
  {
    key: "unused_code",
    title: "Unused code",
    tone: "warning",
    items: ["unused_code"],
  },
  {
    key: "outdated",
    title: "Outdated setup and guides",
    tone: "warning",
    items: ["config_drift", "env_drift", "doc_drift"],
  },
];

export const PRIMARY_BUSINESS_KEYS: readonly RealIssueKey[] = BUSINESS_GROUPS.flatMap(
  (g) => g.items,
);

const GROUP_BY_KEY = new Map<BusinessGroupKey, BusinessGroupDef>(
  BUSINESS_GROUPS.map((g) => [g.key, g]),
);

const OVERVIEW_BY_KEY = new Map<OverviewGroupKey, OverviewGroupDef>(
  OVERVIEW_GROUPS.map((g) => [g.key, g]),
);

export function categoryByKey(key: BusinessGroupKey): BusinessGroupDef {
  return (
    GROUP_BY_KEY.get(key) ??
    BUSINESS_GROUPS[0] ?? {
      key: "live_risk",
      title: "Live user and security risks",
      tone: "danger",
      items: [],
    }
  );
}

export function overviewByKey(key: OverviewGroupKey): OverviewGroupDef {
  return (
    OVERVIEW_BY_KEY.get(key) ??
    OVERVIEW_GROUPS[0] ?? {
      key: "complexity",
      title: "High complexity",
      tone: "danger",
      items: ["complexity"],
    }
  );
}

export function issueKeysForOverview(key: OverviewGroupKey | null): ReadonlySet<AtlasIssueKey> {
  if (!key) return new Set();
  return new Set(overviewByKey(key).items);
}

export function categoryForIssueKey(key: RealIssueKey): BusinessGroupDef {
  const grp = ISSUE_BUSINESS_META[key].group;
  return categoryByKey(
    grp === "complexity" || grp === "untested" || grp === "unused_code" || grp === "outdated"
      ? "fragile_core"
      : grp,
  );
}

export function issueKeysForCategory(key: BusinessGroupKey | null): ReadonlySet<AtlasIssueKey> {
  if (!key) return new Set();
  return new Set(categoryByKey(key).items);
}

export function categoryIssueCounts(
  counts: Readonly<Record<AtlasIssueKey, number>>,
): Readonly<Record<BusinessGroupKey, number>> {
  return {
    live_risk:
      counts.broken_call +
      counts.type_drift +
      counts.public_secret +
      counts.security_issues +
      counts.prod_errors,
    tangled: counts.arch_violations + counts.cycles,
    fragile_core: counts.god_modules + counts.hotspots + counts.perf_issues + counts.a11y_issues,
    waste: counts.duplicates + counts.orphan_endpoint,
  };
}

export function healthVerdict(
  errors: number,
  warnings: number,
): { readonly label: string; readonly tone: AtlasSeverity } {
  if (errors > 0) return { label: "Needs fix before release", tone: "danger" };
  if (warnings > 0) return { label: "Watch closely", tone: "warning" };
  return { label: "Healthy", tone: "ok" };
}

export function zoomStageLabel(scale: AtlasZoomScale): string {
  if (scale === "overview") return "System";
  if (scale === "mid") return "Modules";
  if (scale === "close") return "Details";
  return "Code";
}

export function summarizeNodeIssues(bucket: FindingsBucket, isGod: boolean): string {
  const parts: string[] = [];
  const broken = bucket.brokenCalls.length + bucket.typeDrift.length;
  if (broken > 0) parts.push(`${broken} API contract ${broken === 1 ? "issue" : "issues"}`);
  const liveRisk = bucket.securityIssues.length + bucket.prodErrors.length;
  if (liveRisk > 0)
    parts.push(`${liveRisk} security or live ${liveRisk === 1 ? "issue" : "issues"}`);
  const struct = bucket.archViolations.length + bucket.cycles.length + (isGod ? 1 : 0);
  if (struct > 0) parts.push(`${struct} structure ${struct === 1 ? "problem" : "problems"}`);
  if (bucket.complexity.length > 0) {
    parts.push(
      `${bucket.complexity.length} complex ${bucket.complexity.length === 1 ? "block" : "blocks"}`,
    );
  }
  const changeRisk =
    bucket.hotspots.length +
    bucket.hiddenCoupling.length +
    bucket.untested.length +
    bucket.perfIssues.length +
    bucket.a11yIssues.length;
  if (changeRisk > 0)
    parts.push(`${changeRisk} change-risk ${changeRisk === 1 ? "flag" : "flags"}`);
  const cleanup =
    bucket.duplicates.length +
    bucket.deadSymbols.length +
    bucket.testOnly.length +
    bucket.orphanEndpoints.length +
    bucket.configDrift.length +
    bucket.docDrift.length +
    bucket.envDrift.length;
  if (cleanup > 0) parts.push(`${cleanup} cleanup ${cleanup === 1 ? "item" : "items"}`);
  if (parts.length === 0) return "No automatic issues detected in this area.";
  return `This area has ${parts.join(", ")}.`;
}

export function plainEdgeLabel(edge: AtlasGraphEdge): string {
  const n = edge.count ?? 1;
  if (edge.kind === "api_drift") return n === 1 ? "1 data mismatch" : `${n} data mismatches`;
  if (edge.kind === "violation") return n === 1 ? "1 rule break" : `${n} rule breaks`;
  if (edge.kind === "cycle") return n === 1 ? "Dependency loop" : `${n} dependency loops`;
  if (edge.kind === "duplicate") return n === 1 ? "Copied logic" : `${n} copied blocks`;
  return n === 1 ? "Changes together" : `${n} co-changes`;
}

export function edgeRoleTags(kind: AtlasWireKind): { readonly from: string; readonly to: string } {
  if (kind === "api_drift") return { from: "Caller", to: "Service" };
  if (kind === "violation") return { from: "Source", to: "Target" };
  if (kind === "cycle") return { from: "Loop start", to: "Loop next" };
  if (kind === "duplicate") return { from: "Copy A", to: "Copy B" };
  return { from: "File A", to: "File B" };
}

export function plainEdgeStory(edge: AtlasGraphEdge, fromTitle: string, toTitle: string): string {
  if (edge.kind === "api_drift") {
    return `${fromTitle} and ${toTitle} disagree on API fields or types.`;
  }
  if (edge.kind === "violation") {
    return `${fromTitle} imports ${toTitle} across a forbidden layer rule.`;
  }
  if (edge.kind === "cycle") {
    return `${fromTitle} and ${toTitle} are part of a circular import loop.`;
  }
  if (edge.kind === "duplicate") {
    return `${fromTitle} and ${toTitle} share copied code blocks.`;
  }
  return `${fromTitle} and ${toTitle} frequently change together without a direct link.`;
}

export function edgeIssueKey(kind: AtlasWireKind): RealIssueKey {
  if (kind === "api_drift") return "type_drift";
  if (kind === "violation") return "arch_violations";
  if (kind === "cycle") return "cycles";
  if (kind === "duplicate") return "duplicates";
  return "hidden_coupling";
}

export interface AgentIssueInput {
  readonly issueKey: RealIssueKey;
  readonly title?: string;
  readonly severity: "Error" | "Warning";
  readonly locations: readonly string[];
  readonly detail: string;
}

export function formatIssueForAgent(input: AgentIssueInput): string {
  const meta = ISSUE_BUSINESS_META[input.issueKey];
  const heading = input.title ?? meta.label;
  const locText = input.locations.length > 0 ? input.locations.join(", ") : "see snapshot";
  return [
    `### Fix: ${heading} (${input.severity})`,
    `- Impact: ${meta.whyItMatters}`,
    `- Locations: ${locText}`,
    `- Detail: ${input.detail}`,
    `- Suggested fix: ${meta.howToSolve}`,
    "- Verify: make test FAST=1",
  ].join("\n");
}

function collectBucketIssueBlocks(
  bucket: FindingsBucket,
  file: string | undefined,
  isGod: boolean,
  locCount: number | undefined,
): string[] {
  const blocks: string[] = [];
  for (const t of bucket.typeDrift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "type_drift",
        title: issueLabel(t.issue),
        severity: isRealTypeDrift(t.issue) ? "Error" : "Warning",
        locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
        detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
      }),
    );
  }
  for (const b of bucket.brokenCalls) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "broken_call",
        severity: "Error",
        locations: [`${b.file}:${b.line}`],
        detail: `${b.method ?? "ANY"} ${b.path_norm}`,
      }),
    );
  }
  for (const a of bucket.archViolations) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "arch_violations",
        title: issueLabel(a.rule),
        severity: "Error",
        locations: [`${a.src}:${a.line}`, a.dst],
        detail: a.detail,
      }),
    );
  }
  for (const c of bucket.cycles) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "cycles",
        severity: "Error",
        locations: file ? [file] : [],
        detail: c.cycle,
      }),
    );
  }
  if (isGod && file) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "god_modules",
        severity: "Error",
        locations: [file],
        detail: `Oversized file (${locCount ?? 0} lines)`,
      }),
    );
  }
  for (const c of bucket.complexity) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "complexity",
        title: issueLabel(c.issue),
        severity: "Error",
        locations: [`${c.file}:${c.line}`],
        detail: `${c.name} (${c.value})`,
      }),
    );
  }
  for (const u of bucket.orphanEndpoints) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "orphan_endpoint",
        severity: "Warning",
        locations: [`${u.file}:${u.line}`],
        detail: `${u.method ?? "ANY"} ${u.path_norm}`,
      }),
    );
  }
  for (const h of bucket.hotspots) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "hotspots",
        severity: "Warning",
        locations: [h.path],
        detail: `${h.commits} commits, ${h.cov_hits} coverage hits`,
      }),
    );
  }
  for (const d of bucket.duplicates) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "duplicates",
        severity: "Warning",
        locations: [`${d.file_a}:${d.start_a}-${d.end_a}`, `${d.file_b}:${d.start_b}-${d.end_b}`],
        detail: `${d.lines} duplicated lines`,
      }),
    );
  }
  for (const s of bucket.deadSymbols) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "unused_code",
        severity: "Warning",
        locations: [`${s.file}:${s.line}`],
        detail: `${s.kind} ${s.name}`,
      }),
    );
  }
  for (const t of bucket.testOnly) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "unused_code",
        title: "Unused code (tests only)",
        severity: "Warning",
        locations: [`${t.file}:${t.line}`],
        detail: `${t.kind} ${t.name}`,
      }),
    );
  }
  return blocks;
}

function collectTailBucketBlocks(bucket: FindingsBucket): string[] {
  const blocks: string[] = [];
  for (const e of bucket.envDrift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "env_drift",
        title: issueLabel(e.issue),
        severity: "Warning",
        locations: [`${e.file}:${e.line}`],
        detail: e.name,
      }),
    );
  }
  for (const u of bucket.untested) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "untested",
        severity: "Warning",
        locations: [`${u.file}:${u.line}`],
        detail: `${u.kind} ${u.name}`,
      }),
    );
  }
  for (const h of bucket.hiddenCoupling) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "hidden_coupling",
        severity: "Warning",
        locations: [h.file_a, h.file_b],
        detail: `${h.shared_commits} shared commits (${Math.round(h.coupling_score * 100)}%)`,
      }),
    );
  }
  for (const c of bucket.configDrift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "config_drift",
        severity: "Warning",
        locations: [`${c.source}:${c.line}`],
        detail: `${c.kind} -> ${c.target}`,
      }),
    );
  }
  for (const d of bucket.docDrift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "doc_drift",
        severity: "Warning",
        locations: [`${d.doc}:${d.line}`],
        detail: `${d.kind} -> ${d.target}`,
      }),
    );
  }
  for (const s of bucket.securityIssues) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "security_issues",
        title: issueLabel(s.rule),
        severity: s.severity === "danger" ? "Error" : "Warning",
        locations: [`${s.file}:${s.line}`],
        detail: s.detail,
      }),
    );
  }
  for (const pe of bucket.prodErrors) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "prod_errors",
        severity: "Error",
        locations: [`${pe.file}:${pe.line}`],
        detail: `${pe.count}x: ${pe.message}`,
      }),
    );
  }
  for (const p of bucket.perfIssues) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "perf_issues",
        title: issueLabel(p.rule),
        severity: "Warning",
        locations: [`${p.file}:${p.line}`],
        detail: p.detail,
      }),
    );
  }
  for (const a of bucket.a11yIssues) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "a11y_issues",
        title: issueLabel(a.rule),
        severity: "Warning",
        locations: [`${a.file}:${a.line}`],
        detail: a.detail,
      }),
    );
  }
  return blocks;
}

export function formatNodeFindingsForAgent(
  node: AtlasGraphNode,
  bucket: FindingsBucket,
  isGod: boolean,
): string {
  const blocks = [
    ...collectBucketIssueBlocks(bucket, node.filePath, isGod, node.loc),
    ...collectTailBucketBlocks(bucket),
  ];
  const header = `# Atlas Fix Brief: ${node.title}`;
  if (blocks.length === 0) return `${header}\n\nNo issues in this item.`;
  return `${header}\n\n${blocks.join("\n\n")}`;
}

export function formatEdgeFindingsForAgent(
  edge: AtlasGraphEdge,
  snapshot: AtlasSnapshot,
  fromTitle: string,
  toTitle: string,
): string {
  const fromFile = edge.from.startsWith("sym:")
    ? (edge.from.split(":")[1] ?? edge.from)
    : edge.from;
  const toFile = edge.to.startsWith("sym:") ? (edge.to.split(":")[1] ?? edge.to) : edge.to;
  const blocks: string[] = [];

  for (const t of snapshot.type_drift) {
    if (
      (t.f_file === fromFile && t.b_file === toFile) ||
      (t.b_file === fromFile && t.f_file === toFile)
    ) {
      blocks.push(
        formatIssueForAgent({
          issueKey: "type_drift",
          title: issueLabel(t.issue),
          severity: isRealTypeDrift(t.issue) ? "Error" : "Warning",
          locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
          detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
        }),
      );
    }
  }
  for (const a of snapshot.arch_violations) {
    if (a.src === fromFile && a.dst === toFile) {
      blocks.push(
        formatIssueForAgent({
          issueKey: "arch_violations",
          title: issueLabel(a.rule),
          severity: "Error",
          locations: [`${a.src}:${a.line}`, a.dst],
          detail: a.detail,
        }),
      );
    }
  }
  for (const c of matchingCyclesForEdge(snapshot, fromFile, toFile)) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "cycles",
        severity: "Error",
        locations: [fromFile, toFile],
        detail: c.cycle,
      }),
    );
  }
  for (const d of snapshot.duplicates) {
    if (
      (d.file_a === fromFile && d.file_b === toFile) ||
      (d.file_b === fromFile && d.file_a === toFile)
    ) {
      blocks.push(
        formatIssueForAgent({
          issueKey: "duplicates",
          severity: "Warning",
          locations: [`${d.file_a}:${d.start_a}-${d.end_a}`, `${d.file_b}:${d.start_b}-${d.end_b}`],
          detail: `${d.lines} duplicated lines`,
        }),
      );
    }
  }
  for (const h of matchingHiddenCouplingForEdge(snapshot, fromFile, toFile)) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "hidden_coupling",
        severity: "Warning",
        locations: [h.file_a, h.file_b],
        detail: `${h.shared_commits} shared commits (${Math.round(h.coupling_score * 100)}%)`,
      }),
    );
  }
  if (blocks.length === 0) {
    blocks.push(
      formatIssueForAgent({
        issueKey: edgeIssueKey(edge.kind),
        severity: edge.severity === "danger" ? "Error" : "Warning",
        locations: [fromFile, toFile],
        detail: edge.detail,
      }),
    );
  }
  return `# Atlas Link Fix Brief: ${fromTitle} -> ${toTitle}\n\n${blocks.join("\n\n")}`;
}

const DEFAULT_EXPORT_KEYS: readonly RealIssueKey[] = [
  "broken_call",
  "type_drift",
  "public_secret",
  "arch_violations",
  "cycles",
  "god_modules",
];

function includesQuery(needle: string, ...fields: readonly (string | null | undefined)[]): boolean {
  if (!needle) return true;
  return fields.some((f) => (f ? f.toLowerCase().includes(needle) : false));
}

export function formatFilteredIssuesForAgent(
  snapshot: AtlasSnapshot,
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): string {
  const needle = query.trim().toLowerCase();
  const keys: ReadonlySet<AtlasIssueKey> =
    activeIssues.size > 0 && !activeIssues.has("all_issues")
      ? activeIssues
      : new Set(
          activeIssues.has("all_issues")
            ? (Object.keys(ISSUE_BUSINESS_META) as RealIssueKey[])
            : DEFAULT_EXPORT_KEYS,
        );

  const blocks: string[] = [];
  if (keys.has("type_drift")) {
    for (const t of snapshot.type_drift) {
      if (!includesQuery(needle, t.b_file, t.f_file, t.path_norm, t.field)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "type_drift",
          title: issueLabel(t.issue),
          severity: isRealTypeDrift(t.issue) ? "Error" : "Warning",
          locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
          detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field}`,
        }),
      );
    }
  }
  if (keys.has("broken_call")) {
    for (const b of snapshot.api_drift) {
      if (b.issue !== "broken_call" || !includesQuery(needle, b.file, b.path_norm)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "broken_call",
          severity: "Error",
          locations: [`${b.file}:${b.line}`],
          detail: `${b.method ?? "ANY"} ${b.path_norm}`,
        }),
      );
    }
  }
  if (keys.has("arch_violations")) {
    for (const a of snapshot.arch_violations) {
      if (!includesQuery(needle, a.src, a.dst, a.detail)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "arch_violations",
          title: issueLabel(a.rule),
          severity: "Error",
          locations: [`${a.src}:${a.line}`, a.dst],
          detail: a.detail,
        }),
      );
    }
  }
  if (keys.has("cycles")) {
    for (const c of snapshot.cycles) {
      if (!includesQuery(needle, c.cycle)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "cycles",
          severity: "Error",
          locations: [],
          detail: c.cycle,
        }),
      );
    }
  }
  if (keys.has("god_modules")) {
    for (const m of snapshot.modules) {
      if (!m.god || !includesQuery(needle, m.path)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "god_modules",
          severity: "Error",
          locations: [m.path],
          detail: `${m.loc} lines`,
        }),
      );
    }
  }
  if (keys.has("complexity")) {
    for (const c of snapshot.complexity) {
      if (!includesQuery(needle, c.file, c.name)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "complexity",
          title: issueLabel(c.issue),
          severity: "Error",
          locations: [`${c.file}:${c.line}`],
          detail: `${c.name} (${c.value})`,
        }),
      );
    }
  }
  if (keys.has("hotspots")) {
    for (const h of snapshot.hotspots) {
      if (!includesQuery(needle, h.path)) continue;
      blocks.push(
        formatIssueForAgent({
          issueKey: "hotspots",
          severity: "Warning",
          locations: [h.path],
          detail: `${h.commits} commits`,
        }),
      );
    }
  }
  const shown = blocks.slice(0, 30);
  const title = activeIssues.size > 0 ? "Filtered Atlas Fix Brief" : "Atlas Priority Fix Brief";
  if (shown.length === 0) return `# ${title}\n\nNo matching issues.`;
  const suffix =
    blocks.length > shown.length
      ? `\n\n_Showing first ${shown.length} of ${blocks.length} issues._`
      : "";
  return `# ${title}\n\n${shown.join("\n\n")}${suffix}`;
}
