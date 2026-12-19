import type { AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { isBusinessOrphanEndpoint, isRealTypeDrift } from "./labels";
import type { AtlasSnapshot } from "./schema";

type TypeDriftRow = AtlasSnapshot["type_drift"][number];
type ApiDriftRow = AtlasSnapshot["api_drift"][number];
type ArchViolationRow = AtlasSnapshot["arch_violations"][number];
type CycleRow = AtlasSnapshot["cycles"][number];
type HotspotRow = AtlasSnapshot["hotspots"][number];
type ComplexityRow = AtlasSnapshot["complexity"][number];
type DuplicateRow = AtlasSnapshot["duplicates"][number];
type DeadSymbolRow = AtlasSnapshot["dead_symbols"][number];
type EnvDriftRow = AtlasSnapshot["env_drift"][number];
type UntestedRow = AtlasSnapshot["untested"][number];
type TestOnlyRow = AtlasSnapshot["test_only"][number];
type HiddenCouplingRow = AtlasSnapshot["hidden_coupling"][number];
type ConfigDriftRow = AtlasSnapshot["config_drift"][number];
type DocDriftRow = AtlasSnapshot["doc_drift"][number];
type SecurityIssueRow = AtlasSnapshot["security_issues"][number];
type PerfIssueRow = AtlasSnapshot["perf_issues"][number];
type A11yIssueRow = AtlasSnapshot["a11y_issues"][number];
type ProdErrorRow = AtlasSnapshot["prod_errors"][number];
type ModuleRow = AtlasSnapshot["modules"][number];

export interface FindingsBucket {
  readonly typeDrift: readonly TypeDriftRow[];
  readonly brokenCalls: readonly ApiDriftRow[];
  readonly orphanEndpoints: readonly ApiDriftRow[];
  readonly archViolations: readonly ArchViolationRow[];
  readonly cycles: readonly CycleRow[];
  readonly hotspots: readonly HotspotRow[];
  readonly complexity: readonly ComplexityRow[];
  readonly duplicates: readonly DuplicateRow[];
  readonly deadSymbols: readonly DeadSymbolRow[];
  readonly envDrift: readonly EnvDriftRow[];
  readonly untested: readonly UntestedRow[];
  readonly testOnly: readonly TestOnlyRow[];
  readonly configDrift: readonly ConfigDriftRow[];
  readonly docDrift: readonly DocDriftRow[];
  readonly securityIssues: readonly SecurityIssueRow[];
  readonly perfIssues: readonly PerfIssueRow[];
  readonly a11yIssues: readonly A11yIssueRow[];
  readonly prodErrors: readonly ProdErrorRow[];
}

interface MutableBucket {
  typeDrift: TypeDriftRow[];
  brokenCalls: ApiDriftRow[];
  orphanEndpoints: ApiDriftRow[];
  archViolations: ArchViolationRow[];
  cycles: CycleRow[];
  hotspots: HotspotRow[];
  complexity: ComplexityRow[];
  duplicates: DuplicateRow[];
  deadSymbols: DeadSymbolRow[];
  envDrift: EnvDriftRow[];
  untested: UntestedRow[];
  testOnly: TestOnlyRow[];
  configDrift: ConfigDriftRow[];
  docDrift: DocDriftRow[];
  securityIssues: SecurityIssueRow[];
  perfIssues: PerfIssueRow[];
  a11yIssues: A11yIssueRow[];
  prodErrors: ProdErrorRow[];
}

export const EMPTY_FINDINGS_BUCKET: FindingsBucket = {
  typeDrift: [],
  brokenCalls: [],
  orphanEndpoints: [],
  archViolations: [],
  cycles: [],
  hotspots: [],
  complexity: [],
  duplicates: [],
  deadSymbols: [],
  envDrift: [],
  untested: [],
  testOnly: [],
  configDrift: [],
  docDrift: [],
  securityIssues: [],
  perfIssues: [],
  a11yIssues: [],
  prodErrors: [],
};

export interface FindingsIndex {
  readonly byFile: ReadonlyMap<string, FindingsBucket>;
  readonly moduleByFile: ReadonlyMap<string, ModuleRow>;
  readonly coChange: readonly HiddenCouplingRow[];
  readonly scopeCache: Map<string, ScopeFindings>;
}

export interface ScopeFindings {
  readonly bucket: FindingsBucket;
  readonly god: number;
}

function newBucket(): MutableBucket {
  return {
    typeDrift: [],
    brokenCalls: [],
    orphanEndpoints: [],
    archViolations: [],
    cycles: [],
    hotspots: [],
    complexity: [],
    duplicates: [],
    deadSymbols: [],
    envDrift: [],
    untested: [],
    testOnly: [],
    configDrift: [],
    docDrift: [],
    securityIssues: [],
    perfIssues: [],
    a11yIssues: [],
    prodErrors: [],
  };
}

function cycleParts(text: string): string[] {
  return text
    .split(/\s*(?:->|→|,)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function buildFindingsIndex(snapshot: AtlasSnapshot): FindingsIndex {
  const byFile = new Map<string, MutableBucket>();
  const moduleByFile = new Map<string, ModuleRow>();
  for (const mod of snapshot.modules) moduleByFile.set(mod.path, mod);

  const add = (files: readonly string[], push: (b: MutableBucket) => void): void => {
    for (const file of new Set(files)) {
      if (!file) continue;
      let bucket = byFile.get(file);
      if (!bucket) {
        bucket = newBucket();
        byFile.set(file, bucket);
      }
      push(bucket);
    }
  };

  for (const t of snapshot.type_drift) {
    if (isRealTypeDrift(t.issue)) add([t.b_file, t.f_file], (b) => b.typeDrift.push(t));
  }
  for (const d of snapshot.api_drift) {
    if (d.issue === "broken_call") add([d.file], (b) => b.brokenCalls.push(d));
    else if (d.issue === "orphan_endpoint" && isBusinessOrphanEndpoint(d.path_norm)) {
      add([d.file], (b) => b.orphanEndpoints.push(d));
    }
  }
  for (const a of snapshot.arch_violations) add([a.src, a.dst], (b) => b.archViolations.push(a));
  for (const cy of snapshot.cycles) add(cycleParts(cy.cycle), (b) => b.cycles.push(cy));
  for (const h of snapshot.hotspots) add([h.path], (b) => b.hotspots.push(h));
  for (const c of snapshot.complexity) add([c.file], (b) => b.complexity.push(c));
  for (const d of snapshot.duplicates) add([d.file_a, d.file_b], (b) => b.duplicates.push(d));
  for (const s of snapshot.dead_symbols) add([s.file], (b) => b.deadSymbols.push(s));
  for (const e of snapshot.env_drift) add([e.file], (b) => b.envDrift.push(e));
  for (const u of snapshot.untested) add([u.file], (b) => b.untested.push(u));
  for (const t of snapshot.test_only) add([t.file], (b) => b.testOnly.push(t));
  for (const c of snapshot.config_drift) add([c.source], (b) => b.configDrift.push(c));
  for (const d of snapshot.doc_drift) add([d.doc], (b) => b.docDrift.push(d));
  for (const s of snapshot.security_issues) add([s.file], (b) => b.securityIssues.push(s));
  for (const p of snapshot.perf_issues) add([p.file], (b) => b.perfIssues.push(p));
  for (const a of snapshot.a11y_issues) add([a.file], (b) => b.a11yIssues.push(a));
  for (const pe of snapshot.prod_errors) add([pe.file], (b) => b.prodErrors.push(pe));

  return { byFile, moduleByFile, coChange: snapshot.hidden_coupling, scopeCache: new Map() };
}

function uniqueBy<T>(rows: readonly T[], key: (row: T) => unknown): T[] {
  const seen = new Set<unknown>();
  const out: T[] = [];
  for (const row of rows) {
    const k = key(row);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(row);
  }
  return out;
}

const same = <T>(rows: readonly T[]): T[] => uniqueBy(rows, (row) => row);

function mergeBuckets(list: readonly FindingsBucket[]): FindingsBucket {
  return {
    typeDrift: same(list.flatMap((b) => b.typeDrift)),
    brokenCalls: same(list.flatMap((b) => b.brokenCalls)),
    orphanEndpoints: same(list.flatMap((b) => b.orphanEndpoints)),
    archViolations: same(list.flatMap((b) => b.archViolations)),
    cycles: uniqueBy(
      list.flatMap((b) => b.cycles),
      (c) => c.cycle,
    ),
    hotspots: same(list.flatMap((b) => b.hotspots)),
    complexity: same(list.flatMap((b) => b.complexity)),
    duplicates: uniqueBy(
      list.flatMap((b) => b.duplicates),
      (d) => d.clone_id,
    ),
    deadSymbols: same(list.flatMap((b) => b.deadSymbols)),
    envDrift: same(list.flatMap((b) => b.envDrift)),
    untested: same(list.flatMap((b) => b.untested)),
    testOnly: same(list.flatMap((b) => b.testOnly)),
    configDrift: same(list.flatMap((b) => b.configDrift)),
    docDrift: same(list.flatMap((b) => b.docDrift)),
    securityIssues: same(list.flatMap((b) => b.securityIssues)),
    perfIssues: same(list.flatMap((b) => b.perfIssues)),
    a11yIssues: same(list.flatMap((b) => b.a11yIssues)),
    prodErrors: same(list.flatMap((b) => b.prodErrors)),
  };
}
export function findingsUnder(index: FindingsIndex, folderId: string | null): ScopeFindings {
  const scope = folderId === null || folderId === "root" ? "" : folderId;
  const cached = index.scopeCache.get(scope);
  if (cached) return cached;
  const prefix = `${scope}/`;
  const inScope = (file: string): boolean =>
    scope === "" || file === scope || file.startsWith(prefix);
  const buckets: FindingsBucket[] = [];
  for (const [file, bucket] of index.byFile) if (inScope(file)) buckets.push(bucket);
  let god = 0;
  for (const [file, mod] of index.moduleByFile) if (mod.god && inScope(file)) god += 1;
  const result = { bucket: mergeBuckets(buckets), god };
  index.scopeCache.set(scope, result);
  return result;
}

function inSpan(line: number, start: number, end: number): boolean {
  return line >= start && line <= end;
}

function splitBy<T>(
  items: readonly T[],
  pred: (item: T) => boolean,
): { readonly match: readonly T[]; readonly rest: readonly T[] } {
  const match: T[] = [];
  const rest: T[] = [];
  for (const item of items) {
    if (pred(item)) match.push(item);
    else rest.push(item);
  }
  return { match, rest };
}

export interface KeyCount {
  readonly total: number;
  readonly errors: number;
}
export function countsByKey(b: FindingsBucket, god: number): ReadonlyMap<AtlasIssueKey, KeyCount> {
  const out = new Map<AtlasIssueKey, KeyCount>();
  const put = (key: AtlasIssueKey, total: number, errors: number): void => {
    if (total > 0) out.set(key, { total, errors });
  };
  const danger = (rows: readonly { readonly severity: string }[]): number =>
    rows.filter((r) => r.severity === "danger").length;
  const secrets = b.envDrift.filter((e) => e.issue === "public_secret").length;
  put("type_drift", b.typeDrift.length, b.typeDrift.length);
  put("broken_call", b.brokenCalls.length, b.brokenCalls.length);
  put("orphan_endpoint", b.orphanEndpoints.length, 0);
  put("arch_violations", b.archViolations.length, b.archViolations.length);
  put("cycles", b.cycles.length, b.cycles.length);
  put("god_modules", god, god);
  put("hotspots", b.hotspots.length, 0);
  put("complexity", b.complexity.length, b.complexity.length);
  put("duplicates", b.duplicates.length, 0);
  put("unused_code", b.deadSymbols.length + b.testOnly.length, 0);
  put("public_secret", secrets, secrets);
  put("env_drift", b.envDrift.length - secrets, 0);
  put("untested", b.untested.length, 0);
  put("config_drift", b.configDrift.length, 0);
  put("doc_drift", b.docDrift.length, 0);
  put("security_issues", b.securityIssues.length, danger(b.securityIssues));
  put("perf_issues", b.perfIssues.length, danger(b.perfIssues));
  put("a11y_issues", b.a11yIssues.length, danger(b.a11yIssues));
  put("prod_errors", b.prodErrors.length, b.prodErrors.length);
  return out;
}

export interface FindingTotals {
  readonly total: number;
  readonly errors: number;
  readonly warnings: number;
}

export function totalsOf(counts: ReadonlyMap<AtlasIssueKey, KeyCount>): FindingTotals {
  let total = 0;
  let errors = 0;
  for (const c of counts.values()) {
    total += c.total;
    errors += c.errors;
  }
  return { total, errors, warnings: total - errors };
}

export function countBucketErrors(bucket: FindingsBucket, god: number): number {
  return totalsOf(countsByKey(bucket, god)).errors;
}

export function countBucketFindings(b: FindingsBucket, god = 0): number {
  return totalsOf(countsByKey(b, god)).total;
}

export function sumKeys(
  counts: ReadonlyMap<AtlasIssueKey, KeyCount>,
  keys: ReadonlySet<AtlasIssueKey>,
): number {
  let sum = 0;
  for (const [key, c] of counts) if (keys.has(key)) sum += c.total;
  return sum;
}

export function repoCounts(index: FindingsIndex): ReadonlyMap<AtlasIssueKey, KeyCount> {
  const { bucket, god } = findingsUnder(index, null);
  return countsByKey(bucket, god);
}

export interface NodeFindings {
  readonly primary: FindingsBucket;
  readonly otherFile: FindingsBucket | null;
  readonly god: number;
}
export type FindingsNode = Pick<AtlasGraphNode, "id" | "kind" | "filePath" | "line" | "endLine">;

export function findingsForNode(index: FindingsIndex, node: FindingsNode): NodeFindings {
  if (node.kind === "folder") {
    const scope = findingsUnder(index, node.id);
    return { primary: scope.bucket, otherFile: null, god: scope.god };
  }
  const file = node.filePath ?? node.id;
  const scope = findingsUnder(index, file);
  const bucket = scope.bucket;
  if (node.kind === "file" || node.line === undefined) {
    return { primary: bucket, otherFile: null, god: scope.god };
  }

  const start = node.line;
  const end = node.endLine ?? node.line;
  const td = splitBy(
    bucket.typeDrift,
    (t) =>
      (t.b_file === file && inSpan(t.b_line, start, end)) ||
      (t.f_file === file && inSpan(t.f_line, start, end)),
  );
  const bc = splitBy(bucket.brokenCalls, (d) => inSpan(d.line, start, end));
  const oe = splitBy(bucket.orphanEndpoints, (d) => inSpan(d.line, start, end));
  const av = splitBy(bucket.archViolations, (a) => a.src === file && inSpan(a.line, start, end));
  const cx = splitBy(bucket.complexity, (c) => inSpan(c.line, start, end));
  const dup = splitBy(
    bucket.duplicates,
    (d) =>
      (d.file_a === file && d.start_a <= end && d.end_a >= start) ||
      (d.file_b === file && d.start_b <= end && d.end_b >= start),
  );
  const dead = splitBy(bucket.deadSymbols, (s) => inSpan(s.line, start, end));
  const env = splitBy(bucket.envDrift, (e) => inSpan(e.line, start, end));
  const unt = splitBy(bucket.untested, (u) => inSpan(u.line, start, end));
  const to = splitBy(bucket.testOnly, (t) => inSpan(t.line, start, end));
  const sec = splitBy(bucket.securityIssues, (s) => inSpan(s.line, start, end));
  const perf = splitBy(bucket.perfIssues, (p) => inSpan(p.line, start, end));
  const a11y = splitBy(bucket.a11yIssues, (a) => inSpan(a.line, start, end));
  const prod = splitBy(bucket.prodErrors, (pe) => inSpan(pe.line, start, end));

  const primary: FindingsBucket = {
    ...EMPTY_FINDINGS_BUCKET,
    typeDrift: td.match,
    brokenCalls: bc.match,
    orphanEndpoints: oe.match,
    archViolations: av.match,
    complexity: cx.match,
    duplicates: dup.match,
    deadSymbols: dead.match,
    envDrift: env.match,
    untested: unt.match,
    testOnly: to.match,
    securityIssues: sec.match,
    perfIssues: perf.match,
    a11yIssues: a11y.match,
    prodErrors: prod.match,
  };
  const otherFile: FindingsBucket = {
    typeDrift: td.rest,
    brokenCalls: bc.rest,
    orphanEndpoints: oe.rest,
    archViolations: av.rest,
    cycles: bucket.cycles,
    hotspots: bucket.hotspots,
    complexity: cx.rest,
    duplicates: dup.rest,
    deadSymbols: dead.rest,
    envDrift: env.rest,
    untested: unt.rest,
    testOnly: to.rest,
    configDrift: bucket.configDrift,
    docDrift: bucket.docDrift,
    securityIssues: sec.rest,
    perfIssues: perf.rest,
    a11yIssues: a11y.rest,
    prodErrors: prod.rest,
  };
  return {
    primary,
    otherFile: countBucketFindings(otherFile) > 0 ? otherFile : null,
    god: 0,
  };
}

export interface EdgeFindings {
  readonly typeDrift: readonly TypeDriftRow[];
  readonly archViolations: readonly ArchViolationRow[];
  readonly cycles: readonly CycleRow[];
  readonly duplicates: readonly DuplicateRow[];
  readonly coChange: readonly HiddenCouplingRow[];
}

export function edgeFile(id: string): string {
  return id.startsWith("sym:") ? (id.split(":")[1] ?? id) : id;
}

export function findingsForEdge(index: FindingsIndex, fromId: string, toId: string): EdgeFindings {
  const from = edgeFile(fromId);
  const to = edgeFile(toId);
  const both = mergeBuckets(
    [from, to].flatMap((file) => {
      const b = index.byFile.get(file);
      return b ? [b] : [];
    }),
  );
  const pair = (a: string, b: string): boolean =>
    (a === from && b === to) || (a === to && b === from);
  return {
    typeDrift: both.typeDrift.filter((t) => pair(t.f_file, t.b_file)),
    archViolations: both.archViolations.filter((a) => a.src === from && a.dst === to),
    cycles: both.cycles.filter((c) => {
      const parts = cycleParts(c.cycle);
      return parts.some((part, i) => i + 1 < parts.length && pair(part, parts[i + 1] ?? ""));
    }),
    duplicates: same([from, to].flatMap((file) => index.byFile.get(file)?.duplicates ?? [])).filter(
      (d) => pair(d.file_a, d.file_b),
    ),
    coChange: index.coChange.filter((h) => pair(h.file_a, h.file_b)),
  };
}

export interface IssueCountItem {
  readonly key: AtlasIssueKey;
  readonly label: string;
  readonly count: number;
  readonly isError: boolean;
}

const ISSUE_LABELS: readonly (readonly [AtlasIssueKey, string])[] = [
  ["prod_errors", "Production errors"],
  ["public_secret", "Leaked secret env"],
  ["security_issues", "Security risks"],
  ["broken_call", "Broken API calls"],
  ["type_drift", "API data mismatches"],
  ["arch_violations", "Architecture violations"],
  ["cycles", "Dependency cycles"],
  ["god_modules", "Oversized files"],
  ["complexity", "High complexity"],
  ["hotspots", "Hotspots"],
  ["perf_issues", "Performance risks"],
  ["a11y_issues", "Accessibility gaps"],
  ["duplicates", "Duplicate code"],
  ["orphan_endpoint", "Unused endpoints"],
  ["unused_code", "Unused code"],
  ["untested", "Untested code"],
  ["config_drift", "Configuration drift"],
  ["env_drift", "Environment variable drift"],
  ["doc_drift", "Documentation drift"],
];

export function issueBreakdownForNode(
  index: FindingsIndex,
  node: FindingsNode,
): readonly IssueCountItem[] {
  const found = findingsForNode(index, node);
  const counts = countsByKey(found.primary, found.god);
  const items: IssueCountItem[] = [];
  for (const [key, label] of ISSUE_LABELS) {
    const c = counts.get(key);
    if (c) items.push({ key, label, count: c.total, isError: c.errors > 0 });
  }
  return items.sort((a, b) => {
    if (a.isError !== b.isError) return a.isError ? -1 : 1;
    if (a.count !== b.count) return b.count - a.count;
    return a.label.localeCompare(b.label);
  });
}

export function nodeTotals(index: FindingsIndex, node: FindingsNode): FindingTotals {
  const found = findingsForNode(index, node);
  return totalsOf(countsByKey(found.primary, found.god));
}

export function findingsLine(totals: FindingTotals): string {
  const noun = totals.total === 1 ? "finding" : "findings";
  return `${totals.total} ${noun}: ${totals.errors} must fix, ${totals.warnings} to watch`;
}
