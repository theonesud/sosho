import type { AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { isRealTypeDrift } from "./labels";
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
  readonly hiddenCoupling: readonly HiddenCouplingRow[];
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
  hiddenCoupling: HiddenCouplingRow[];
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
  hiddenCoupling: [],
  configDrift: [],
  docDrift: [],
  securityIssues: [],
  perfIssues: [],
  a11yIssues: [],
  prodErrors: [],
};

export interface FindingsIndex {
  readonly byFile: ReadonlyMap<string, FindingsBucket>;
  readonly byUnit: ReadonlyMap<string, FindingsBucket>;
  readonly moduleByFile: ReadonlyMap<string, ModuleRow>;
}

function getOrCreate(map: Map<string, MutableBucket>, key: string): MutableBucket {
  let b = map.get(key);
  if (!b) {
    b = {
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
      hiddenCoupling: [],
      configDrift: [],
      docDrift: [],
      securityIssues: [],
      perfIssues: [],
      a11yIssues: [],
      prodErrors: [],
    };
    map.set(key, b);
  }
  return b;
}

function addToFileAndUnit(
  byFile: Map<string, MutableBucket>,
  byUnit: Map<string, MutableBucket>,
  unitByFile: ReadonlyMap<string, string>,
  file: string,
  push: (b: MutableBucket) => void,
  seenUnits?: Set<string>,
): void {
  if (!file) return;
  push(getOrCreate(byFile, file));
  const unit = unitByFile.get(file);
  if (unit && !seenUnits?.has(unit)) {
    seenUnits?.add(unit);
    push(getOrCreate(byUnit, unit));
  }
}

export function buildFindingsIndex(snapshot: AtlasSnapshot): FindingsIndex {
  const byFile = new Map<string, MutableBucket>();
  const byUnit = new Map<string, MutableBucket>();
  const moduleByFile = new Map<string, ModuleRow>();
  const unitByFile = new Map<string, string>();

  for (const mod of snapshot.modules) {
    moduleByFile.set(mod.path, mod);
    unitByFile.set(mod.path, mod.unit);
  }

  for (const t of snapshot.type_drift) {
    const seen = new Set<string>();
    addToFileAndUnit(byFile, byUnit, unitByFile, t.b_file, (b) => b.typeDrift.push(t), seen);
    if (t.f_file !== t.b_file) {
      addToFileAndUnit(byFile, byUnit, unitByFile, t.f_file, (b) => b.typeDrift.push(t), seen);
    }
  }
  for (const d of snapshot.api_drift) {
    if (d.issue === "broken_call") {
      addToFileAndUnit(byFile, byUnit, unitByFile, d.file, (b) => b.brokenCalls.push(d));
    } else if (d.issue === "orphan_endpoint") {
      addToFileAndUnit(byFile, byUnit, unitByFile, d.file, (b) => b.orphanEndpoints.push(d));
    }
  }
  for (const a of snapshot.arch_violations) {
    const seen = new Set<string>();
    addToFileAndUnit(byFile, byUnit, unitByFile, a.src, (b) => b.archViolations.push(a), seen);
    if (a.dst !== a.src) {
      addToFileAndUnit(byFile, byUnit, unitByFile, a.dst, (b) => b.archViolations.push(a), seen);
    }
  }
  for (const cy of snapshot.cycles) {
    const seenFiles = new Set<string>();
    const seenUnits = new Set<string>();
    for (const part of cy.cycle.split(/\s*(?:->|→|,)\s*/)) {
      const target = part.trim();
      if (!target || seenFiles.has(target)) continue;
      seenFiles.add(target);
      addToFileAndUnit(byFile, byUnit, unitByFile, target, (b) => b.cycles.push(cy), seenUnits);
    }
  }
  for (const h of snapshot.hotspots) {
    addToFileAndUnit(byFile, byUnit, unitByFile, h.path, (b) => b.hotspots.push(h));
  }
  for (const c of snapshot.complexity) {
    addToFileAndUnit(byFile, byUnit, unitByFile, c.file, (b) => b.complexity.push(c));
  }
  for (const d of snapshot.duplicates) {
    const seen = new Set<string>();
    addToFileAndUnit(byFile, byUnit, unitByFile, d.file_a, (b) => b.duplicates.push(d), seen);
    if (d.file_b !== d.file_a) {
      addToFileAndUnit(byFile, byUnit, unitByFile, d.file_b, (b) => b.duplicates.push(d), seen);
    }
  }
  for (const s of snapshot.dead_symbols) {
    addToFileAndUnit(byFile, byUnit, unitByFile, s.file, (b) => b.deadSymbols.push(s));
  }
  for (const e of snapshot.env_drift) {
    addToFileAndUnit(byFile, byUnit, unitByFile, e.file, (b) => b.envDrift.push(e));
  }
  for (const u of snapshot.untested) {
    addToFileAndUnit(byFile, byUnit, unitByFile, u.file, (b) => b.untested.push(u));
  }
  for (const t of snapshot.test_only) {
    addToFileAndUnit(byFile, byUnit, unitByFile, t.file, (b) => b.testOnly.push(t));
  }
  for (const h of snapshot.hidden_coupling) {
    const seen = new Set<string>();
    addToFileAndUnit(byFile, byUnit, unitByFile, h.file_a, (b) => b.hiddenCoupling.push(h), seen);
    if (h.file_b !== h.file_a) {
      addToFileAndUnit(byFile, byUnit, unitByFile, h.file_b, (b) => b.hiddenCoupling.push(h), seen);
    }
  }
  for (const c of snapshot.config_drift) {
    addToFileAndUnit(byFile, byUnit, unitByFile, c.source, (b) => b.configDrift.push(c));
  }
  for (const d of snapshot.doc_drift) {
    addToFileAndUnit(byFile, byUnit, unitByFile, d.doc, (b) => b.docDrift.push(d));
  }
  for (const s of snapshot.security_issues) {
    addToFileAndUnit(byFile, byUnit, unitByFile, s.file, (b) => b.securityIssues.push(s));
  }
  for (const p of snapshot.perf_issues) {
    addToFileAndUnit(byFile, byUnit, unitByFile, p.file, (b) => b.perfIssues.push(p));
  }
  for (const a of snapshot.a11y_issues) {
    addToFileAndUnit(byFile, byUnit, unitByFile, a.file, (b) => b.a11yIssues.push(a));
  }
  for (const pe of snapshot.prod_errors) {
    addToFileAndUnit(byFile, byUnit, unitByFile, pe.file, (b) => b.prodErrors.push(pe));
  }

  return { byFile, byUnit, moduleByFile };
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

export function countBucketErrors(bucket: FindingsBucket, isGod: boolean): number {
  return (
    bucket.typeDrift.filter((t) => isRealTypeDrift(t.issue)).length +
    bucket.brokenCalls.length +
    bucket.envDrift.filter((e) => e.issue === "public_secret").length +
    bucket.securityIssues.filter((s) => s.severity === "danger").length +
    bucket.prodErrors.length +
    bucket.archViolations.length +
    bucket.cycles.length +
    bucket.complexity.length +
    (isGod ? 1 : 0)
  );
}

export function countBucketFindings(b: FindingsBucket): number {
  return (
    b.typeDrift.length +
    b.brokenCalls.length +
    b.orphanEndpoints.length +
    b.archViolations.length +
    b.cycles.length +
    b.hotspots.length +
    b.complexity.length +
    b.duplicates.length +
    b.deadSymbols.length +
    b.envDrift.length +
    b.untested.length +
    b.testOnly.length +
    b.hiddenCoupling.length +
    b.configDrift.length +
    b.docDrift.length +
    b.securityIssues.length +
    b.perfIssues.length +
    b.a11yIssues.length +
    b.prodErrors.length
  );
}

export function bucketHasIssueKey(b: FindingsBucket, key: AtlasIssueKey): boolean {
  if (key === "type_drift") return b.typeDrift.length > 0;
  if (key === "broken_call") return b.brokenCalls.length > 0;
  if (key === "orphan_endpoint") return b.orphanEndpoints.length > 0;
  if (key === "arch_violations") return b.archViolations.length > 0;
  if (key === "cycles") return b.cycles.length > 0;
  if (key === "hotspots") return b.hotspots.length > 0;
  if (key === "complexity") return b.complexity.length > 0;
  if (key === "duplicates") return b.duplicates.length > 0;
  if (key === "unused_code") return b.deadSymbols.length > 0 || b.testOnly.length > 0;
  if (key === "public_secret") return b.envDrift.some((e) => e.issue === "public_secret");
  if (key === "env_drift") return b.envDrift.length > 0;
  if (key === "untested") return b.untested.length > 0;
  if (key === "hidden_coupling") return b.hiddenCoupling.length > 0;
  if (key === "config_drift") return b.configDrift.length > 0;
  if (key === "doc_drift") return b.docDrift.length > 0;
  if (key === "security_issues") return b.securityIssues.length > 0;
  if (key === "perf_issues") return b.perfIssues.length > 0;
  if (key === "a11y_issues") return b.a11yIssues.length > 0;
  if (key === "prod_errors") return b.prodErrors.length > 0;
  return false;
}

export function findingsForNode(
  index: FindingsIndex,
  node: AtlasGraphNode,
): { readonly primary: FindingsBucket; readonly otherFile: FindingsBucket | null } {
  if (node.kind === "folder") {
    const primary = index.byUnit.get(node.unit ?? node.id) ?? EMPTY_FINDINGS_BUCKET;
    return { primary, otherFile: null };
  }
  const file = node.filePath ?? node.id;
  const bucket = index.byFile.get(file) ?? EMPTY_FINDINGS_BUCKET;
  if (node.kind === "file" || node.line === undefined) {
    return { primary: bucket, otherFile: null };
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
  const cx = splitBy(bucket.complexity, (c) => inSpan(c.line, start, end) || c.name === node.title);
  const dup = splitBy(
    bucket.duplicates,
    (d) =>
      (d.file_a === file && d.start_a <= end && d.end_a >= start) ||
      (d.file_b === file && d.start_b <= end && d.end_b >= start),
  );
  const dead = splitBy(
    bucket.deadSymbols,
    (s) => s.line === start || (node.symbolId !== undefined && s.symbol === node.symbolId),
  );
  const env = splitBy(bucket.envDrift, (e) => inSpan(e.line, start, end));
  const unt = splitBy(bucket.untested, (u) => u.line === start);
  const to = splitBy(bucket.testOnly, (t) => t.line === start);
  const sec = splitBy(bucket.securityIssues, (s) => inSpan(s.line, start, end));
  const perf = splitBy(bucket.perfIssues, (p) => inSpan(p.line, start, end));
  const a11y = splitBy(bucket.a11yIssues, (a) => inSpan(a.line, start, end));
  const prod = splitBy(bucket.prodErrors, (pe) => inSpan(pe.line, start, end));

  const primary: FindingsBucket = {
    typeDrift: td.match,
    brokenCalls: bc.match,
    orphanEndpoints: oe.match,
    archViolations: av.match,
    cycles: [],
    hotspots: [],
    complexity: cx.match,
    duplicates: dup.match,
    deadSymbols: dead.match,
    envDrift: env.match,
    untested: unt.match,
    testOnly: to.match,
    hiddenCoupling: [],
    configDrift: [],
    docDrift: [],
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
    hiddenCoupling: bucket.hiddenCoupling,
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
  };
}

export function matchingCyclesForEdge(
  snapshot: AtlasSnapshot,
  fromFile: string,
  toFile: string,
): readonly CycleRow[] {
  return snapshot.cycles.filter((c) => {
    const parts = c.cycle
      .split(/\s*(?:->|→|,)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (let i = 0; i + 1 < parts.length; i += 1) {
      if (
        (parts[i] === fromFile && parts[i + 1] === toFile) ||
        (parts[i] === toFile && parts[i + 1] === fromFile)
      ) {
        return true;
      }
    }
    return false;
  });
}

export function matchingHiddenCouplingForEdge(
  snapshot: AtlasSnapshot,
  fromFile: string,
  toFile: string,
): readonly HiddenCouplingRow[] {
  return snapshot.hidden_coupling.filter(
    (h) =>
      (h.file_a === fromFile && h.file_b === toFile) ||
      (h.file_b === fromFile && h.file_a === toFile),
  );
}
