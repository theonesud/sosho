import type { AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import type { AtlasSnapshot } from "./schema";

type TypeDriftRow = AtlasSnapshot["type_drift"][number];
type ApiDriftRow = AtlasSnapshot["api_drift"][number];
type ArchViolationRow = AtlasSnapshot["arch_violations"][number];
type CycleRow = AtlasSnapshot["cycles"][number];
type HotspotRow = AtlasSnapshot["hotspots"][number];
type ComplexityRow = AtlasSnapshot["complexity"][number];
type DuplicateRow = AtlasSnapshot["duplicates"][number];
type DiagnosticRow = AtlasSnapshot["diagnostics"][number];
type DeadSymbolRow = AtlasSnapshot["dead_symbols"][number];
type ConfigDriftRow = AtlasSnapshot["config_drift"][number];
type DocDriftRow = AtlasSnapshot["doc_drift"][number];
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
  readonly diagnostics: readonly DiagnosticRow[];
  readonly deadSymbols: readonly DeadSymbolRow[];
  readonly configDrift: readonly ConfigDriftRow[];
  readonly docDrift: readonly DocDriftRow[];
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
  diagnostics: DiagnosticRow[];
  deadSymbols: DeadSymbolRow[];
  configDrift: ConfigDriftRow[];
  docDrift: DocDriftRow[];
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
  diagnostics: [],
  deadSymbols: [],
  configDrift: [],
  docDrift: [],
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
      diagnostics: [],
      deadSymbols: [],
      configDrift: [],
      docDrift: [],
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
  for (const d of snapshot.diagnostics) {
    addToFileAndUnit(byFile, byUnit, unitByFile, d.file, (b) => b.diagnostics.push(d));
  }
  for (const s of snapshot.dead_symbols) {
    addToFileAndUnit(byFile, byUnit, unitByFile, s.file, (b) => b.deadSymbols.push(s));
  }
  for (const c of snapshot.config_drift) {
    addToFileAndUnit(byFile, byUnit, unitByFile, c.source, (b) => b.configDrift.push(c));
  }
  for (const d of snapshot.doc_drift) {
    addToFileAndUnit(byFile, byUnit, unitByFile, d.doc, (b) => b.docDrift.push(d));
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
    b.diagnostics.length +
    b.deadSymbols.length +
    b.configDrift.length +
    b.docDrift.length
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
  if (key === "diagnostics") return b.diagnostics.length > 0;
  if (key === "dead_symbols") return b.deadSymbols.length > 0;
  if (key === "config_drift") return b.configDrift.length > 0;
  if (key === "doc_drift") return b.docDrift.length > 0;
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
  const diag = splitBy(bucket.diagnostics, (d) => inSpan(d.line, start, end));
  const dead = splitBy(
    bucket.deadSymbols,
    (s) => s.line === start || (node.symbolId !== undefined && s.symbol === node.symbolId),
  );

  const primary: FindingsBucket = {
    typeDrift: td.match,
    brokenCalls: bc.match,
    orphanEndpoints: oe.match,
    archViolations: av.match,
    cycles: [],
    hotspots: [],
    complexity: cx.match,
    duplicates: dup.match,
    diagnostics: diag.match,
    deadSymbols: dead.match,
    configDrift: [],
    docDrift: [],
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
    diagnostics: diag.rest,
    deadSymbols: dead.rest,
    configDrift: bucket.configDrift,
    docDrift: bucket.docDrift,
  };
  return {
    primary,
    otherFile: countBucketFindings(otherFile) > 0 ? otherFile : null,
  };
}
