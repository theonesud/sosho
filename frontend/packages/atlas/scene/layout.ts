import { PRIMARY_BUSINESS_KEYS } from "../model/business-copy";
import { isBusinessOrphanEndpoint, isRealTypeDrift } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { layoutPhysicsGraph, type RawNode, type StructuralImpactEdge } from "./physics";
import type {
  AtlasBadge,
  AtlasGraph,
  AtlasGraphEdge,
  AtlasIssueKey,
  AtlasNodeKind,
  AtlasSeverity,
} from "./types";

export const ROOT_ID = "root";

interface MutableNodeMeta {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly isLocal?: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly parentId: string | null;
  readonly lang?: string;
  readonly unit?: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly endLine?: number;
  readonly fanIn?: number;
  readonly fanOut?: number;
  readonly loc?: number;
  readonly symbolId?: string;
  readonly issues: Set<AtlasIssueKey>;
  readonly badges: AtlasBadge[];
  apiTone: AtlasSeverity | null;
  hotspotScore: number;
  isDead: boolean;
  isGod: boolean;
  hasDanger: boolean;
  hasWarning: boolean;
  impactScore: number;
}

function shortPath(path: string): string {
  const parts = path.split("/");
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function shortUnitTitle(unit: string): string {
  if (unit.endsWith(":tests")) return `${shortUnitTitle(unit.slice(0, -":tests".length))} / tests`;
  if (unit.endsWith("/tests")) return `${shortUnitTitle(unit.slice(0, -"/tests".length))} / tests`;
  const slash = unit.lastIndexOf("/");
  return slash >= 0 ? unit.slice(slash + 1) : unit;
}

function parentUnitOf(unit: string): string {
  if (unit.endsWith(":tests")) return unit.slice(0, -":tests".length);
  const slash = unit.lastIndexOf("/");
  if (slash >= 0) return unit.slice(0, slash);
  return ROOT_ID;
}

function dirOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(0, slash) : ROOT_ID;
}

function createMeta(
  base: Omit<
    MutableNodeMeta,
    | "issues"
    | "badges"
    | "apiTone"
    | "hotspotScore"
    | "isDead"
    | "isGod"
    | "hasDanger"
    | "hasWarning"
    | "impactScore"
  >,
): MutableNodeMeta {
  return {
    ...base,
    issues: new Set<AtlasIssueKey>(),
    badges: [],
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
    hasDanger: false,
    hasWarning: false,
    impactScore: 0,
  };
}

function ensureFolderChain(
  folderId: string,
  metaMap: Map<string, MutableNodeMeta>,
  useDocParent: boolean,
): void {
  if (metaMap.has(folderId)) return;
  const parentId = useDocParent ? dirOf(folderId) : parentUnitOf(folderId);
  if (parentId !== folderId) ensureFolderChain(parentId, metaMap, useDocParent);
  metaMap.set(
    folderId,
    createMeta({
      id: folderId,
      kind: "folder",
      title: shortUnitTitle(folderId),
      subtitle: folderId,
      parentId: parentId === folderId ? ROOT_ID : parentId,
    }),
  );
}

function addFoldersAndFiles(snapshot: AtlasSnapshot, metaMap: Map<string, MutableNodeMeta>): void {
  const totalFiles = snapshot.units.reduce((sum, u) => sum + u.file_count, 0);
  const totalLoc = snapshot.units.reduce((sum, u) => sum + u.loc, 0);
  metaMap.set(
    ROOT_ID,
    createMeta({
      id: ROOT_ID,
      kind: "folder",
      title: snapshot.meta.repo_name?.trim() || "Repository",
      subtitle: `${totalFiles} files · ${totalLoc} lines`,
      parentId: null,
    }),
  );

  for (const unit of snapshot.units) {
    if (unit.unit.endsWith(":tests")) continue;
    const parentId = parentUnitOf(unit.unit);
    if (parentId !== unit.unit) ensureFolderChain(parentId, metaMap, false);
    metaMap.set(
      unit.unit,
      createMeta({
        id: unit.unit,
        kind: "folder",
        title: shortUnitTitle(unit.unit),
        subtitle: `${unit.file_count} files · ${unit.loc} lines`,
        parentId: parentId === unit.unit ? ROOT_ID : parentId,
        unit: unit.unit,
      }),
    );
  }

  for (const mod of snapshot.modules) {
    const folderId = dirOf(mod.path);
    if (folderId !== ROOT_ID) ensureFolderChain(folderId, metaMap, false);
    metaMap.set(
      mod.path,
      createMeta({
        id: mod.path,
        kind: "file",
        title: shortPath(mod.path),
        subtitle: `${mod.loc} lines`,
        parentId: folderId,
        lang: mod.lang,
        unit: mod.unit,
        filePath: mod.path,
        loc: mod.loc,
        fanIn: mod.fan_in,
        fanOut: mod.fan_out,
      }),
    );
  }

  const ensureExtraFile = (filePath: string, subtitle: string, lang: string) => {
    if (!filePath || metaMap.has(filePath)) return;
    const parentId = dirOf(filePath);
    ensureFolderChain(parentId, metaMap, true);
    metaMap.set(
      filePath,
      createMeta({
        id: filePath,
        kind: "file",
        title: shortPath(filePath),
        subtitle,
        parentId,
        lang,
        filePath,
      }),
    );
  };

  for (const doc of snapshot.doc_drift) ensureExtraFile(doc.doc, "markdown doc", "md");
  for (const cfg of snapshot.config_drift) ensureExtraFile(cfg.source, "config file", "cfg");
  for (const env of snapshot.env_drift) ensureExtraFile(env.file, "env config", "env");
  for (const sec of snapshot.security_issues) {
    ensureExtraFile(sec.file, "project file", "cfg");
  }
  for (const perf of snapshot.perf_issues) ensureExtraFile(perf.file, "asset file", "asset");
  for (const a11y of snapshot.a11y_issues) ensureExtraFile(a11y.file, "markup file", "html");
  for (const prod of snapshot.prod_errors) ensureExtraFile(prod.file, "source file", "log");
}

interface FileSymbolRef {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly line: number;
  readonly endLine: number;
  readonly name: string;
}

function enclosingSymbolId(
  containers: readonly FileSymbolRef[],
  line: number,
  endLine: number,
  selfId: string,
  fallback: string,
): string {
  let parentId = fallback;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const c of containers) {
    if (
      c.id !== selfId &&
      c.line <= line &&
      endLine <= c.endLine &&
      (c.line < line || endLine < c.endLine)
    ) {
      const span = c.endLine - c.line;
      if (span < bestSpan) {
        bestSpan = span;
        parentId = c.id;
      }
    }
  }
  return parentId;
}

function canonicalSymbolKind(rawKind: string): AtlasNodeKind {
  if (rawKind === "type" || rawKind === "class" || rawKind === "interface" || rawKind === "enum") {
    return "type";
  }
  if (rawKind === "function" || rawKind === "method") return "function";
  return "variable";
}

function addFileSymbols(
  file: string,
  unit: string | undefined,
  syms: readonly AtlasSnapshot["symbols"][number][],
  metaMap: Map<string, MutableNodeMeta>,
): FileSymbolRef[] {
  const containers: FileSymbolRef[] = [];
  const refs: FileSymbolRef[] = [];

  for (const sym of syms) {
    if (sym.is_local) continue;
    const kind = canonicalSymbolKind(sym.kind);
    if (kind !== "type" && kind !== "function") continue;
    const id = `sym:${file}:${sym.line}:${sym.name}`;
    containers.push({ id, kind, line: sym.line, endLine: sym.end_line, name: sym.name });
  }

  for (const sym of syms) {
    const id = `sym:${file}:${sym.line}:${sym.name}`;
    if (metaMap.has(id)) continue;
    const kind = canonicalSymbolKind(sym.kind);
    const parentId = sym.is_local
      ? enclosingSymbolId(
          containers.filter((c) => c.kind === "function"),
          sym.line,
          sym.end_line,
          id,
          file,
        )
      : enclosingSymbolId(containers, sym.line, sym.end_line, id, file);
    metaMap.set(
      id,
      createMeta({
        id,
        kind,
        ...(sym.is_local ? { isLocal: true } : {}),
        title: sym.name,
        subtitle: `${sym.is_local ? "local variable" : kind} · lines ${sym.line}-${sym.end_line}`,
        parentId,
        lang: sym.lang,
        ...(unit ? { unit } : {}),
        filePath: file,
        line: sym.line,
        endLine: sym.end_line,
        fanIn: sym.fan_in ?? 0,
        fanOut: sym.fan_out ?? 0,
        ...(sym.symbol ? { symbolId: sym.symbol } : {}),
      }),
    );
    refs.push({ id, kind, line: sym.line, endLine: sym.end_line, name: sym.name });
  }
  return refs;
}

function addSymbols(
  snapshot: AtlasSnapshot,
  metaMap: Map<string, MutableNodeMeta>,
): Map<string, FileSymbolRef[]> {
  const unitByFile = new Map(snapshot.modules.map((m) => [m.path, m.unit]));
  const byFile = new Map<string, AtlasSnapshot["symbols"][number][]>();
  for (const sym of snapshot.symbols) {
    if (!metaMap.has(sym.file)) continue;
    const list = byFile.get(sym.file) ?? [];
    list.push(sym);
    byFile.set(sym.file, list);
  }

  const refsByFile = new Map<string, FileSymbolRef[]>();
  for (const [file, syms] of byFile) {
    refsByFile.set(file, addFileSymbols(file, unitByFile.get(file), syms, metaMap));
  }
  return refsByFile;
}

function findSymbolAtLine(
  refsByFile: ReadonlyMap<string, readonly FileSymbolRef[]>,
  file: string,
  line: number,
): string | null {
  const refs = refsByFile.get(file);
  if (!refs) return null;
  let bestId: string | null = null;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const ref of refs) {
    if (ref.line <= line && line <= ref.endLine) {
      const span = ref.endLine - ref.line;
      if (span < bestSpan) {
        bestSpan = span;
        bestId = ref.id;
      }
    }
  }
  return bestId;
}

function escalateApiTone(meta: MutableNodeMeta, tone: AtlasSeverity): void {
  if (meta.apiTone === "danger") return;
  if (tone === "danger" || meta.apiTone === null) {
    meta.apiTone = tone;
    return;
  }
  if (tone === "warning" && meta.apiTone === "ok") meta.apiTone = "warning";
}

function markNodeIssue(
  metaMap: Map<string, MutableNodeMeta>,
  id: string | null,
  issue: AtlasIssueKey,
  tone: AtlasSeverity,
  apiTone?: AtlasSeverity,
): void {
  if (!id) return;
  const meta = metaMap.get(id);
  if (!meta) return;
  meta.issues.add(issue);
  if (tone === "danger") meta.hasDanger = true;
  if (tone === "warning") meta.hasWarning = true;
  if (apiTone) escalateApiTone(meta, apiTone);
}

function annotateApiAndDriftIssues(
  snapshot: AtlasSnapshot,
  metaMap: Map<string, MutableNodeMeta>,
  refsByFile: ReadonlyMap<string, readonly FileSymbolRef[]>,
): void {
  for (const t of snapshot.type_drift) {
    if (!isRealTypeDrift(t.issue)) continue;
    markNodeIssue(metaMap, t.b_file, "type_drift", "danger", "danger");
    markNodeIssue(metaMap, t.f_file, "type_drift", "danger", "danger");
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, t.b_file, t.b_line),
      "type_drift",
      "danger",
      "danger",
    );
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, t.f_file, t.f_line),
      "type_drift",
      "danger",
      "danger",
    );
  }
  for (const d of snapshot.api_drift) {
    const symId = findSymbolAtLine(refsByFile, d.file, d.line);
    if (d.issue === "broken_call") {
      markNodeIssue(metaMap, d.file, "broken_call", "danger", "danger");
      markNodeIssue(metaMap, symId, "broken_call", "danger", "danger");
    } else if (d.issue === "orphan_endpoint" && isBusinessOrphanEndpoint(d.path_norm)) {
      markNodeIssue(metaMap, d.file, "orphan_endpoint", "warning", "warning");
      markNodeIssue(metaMap, symId, "orphan_endpoint", "warning", "warning");
    }
  }
}

function parseCycleTargets(cycleText: string): string[] {
  return cycleText
    .split(/\s*(?:->|→|,)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function annotateCodeHealthIssues(
  snapshot: AtlasSnapshot,
  metaMap: Map<string, MutableNodeMeta>,
): void {
  for (const a of snapshot.arch_violations) {
    markNodeIssue(metaMap, a.src, "arch_violations", "danger");
    markNodeIssue(metaMap, a.dst, "arch_violations", "danger");
  }
  for (const cy of snapshot.cycles) {
    for (const target of parseCycleTargets(cy.cycle)) {
      markNodeIssue(metaMap, target, "cycles", "danger");
    }
  }
  for (const mod of snapshot.modules) {
    if (!mod.god) continue;
    markNodeIssue(metaMap, mod.path, "god_modules", "danger");
    const meta = metaMap.get(mod.path);
    if (meta) meta.isGod = true;
  }
  for (const spot of snapshot.hotspots) {
    markNodeIssue(metaMap, spot.path, "hotspots", "warning");
    const meta = metaMap.get(spot.path);
    if (meta) meta.hotspotScore = spot.score;
  }
  for (const c of snapshot.complexity) {
    markNodeIssue(metaMap, c.file, "complexity", "danger");
    markNodeIssue(metaMap, `sym:${c.file}:${c.line}:${c.name}`, "complexity", "danger");
  }
  for (const d of snapshot.duplicates) {
    markNodeIssue(metaMap, d.file_a, "duplicates", "warning");
    markNodeIssue(metaMap, d.file_b, "duplicates", "warning");
  }
  for (const s of snapshot.dead_symbols) {
    markNodeIssue(metaMap, s.file, "unused_code", "warning");
    const symId = `sym:${s.file}:${s.line}:${s.name}`;
    markNodeIssue(metaMap, symId, "unused_code", "warning");
    const symMeta = metaMap.get(symId);
    if (symMeta) symMeta.isDead = true;
  }
  for (const t of snapshot.test_only) {
    markNodeIssue(metaMap, t.file, "unused_code", "warning");
    markNodeIssue(metaMap, `sym:${t.file}:${t.line}:${t.name}`, "unused_code", "warning");
  }
  for (const e of snapshot.env_drift) {
    if (e.issue === "public_secret") {
      markNodeIssue(metaMap, e.file, "public_secret", "danger");
    } else {
      markNodeIssue(metaMap, e.file, "env_drift", "warning");
    }
  }
  for (const u of snapshot.untested) {
    markNodeIssue(metaMap, u.file, "untested", "warning");
    markNodeIssue(metaMap, `sym:${u.file}:${u.line}:${u.name}`, "untested", "warning");
  }
  for (const h of snapshot.hidden_coupling) {
    markNodeIssue(metaMap, h.file_a, "hidden_coupling", "warning");
    markNodeIssue(metaMap, h.file_b, "hidden_coupling", "warning");
  }
  for (const c of snapshot.config_drift)
    markNodeIssue(metaMap, c.source, "config_drift", "warning");
  for (const d of snapshot.doc_drift) markNodeIssue(metaMap, d.doc, "doc_drift", "warning");
  for (const s of snapshot.security_issues) {
    markNodeIssue(
      metaMap,
      s.file,
      "security_issues",
      s.severity === "danger" ? "danger" : "warning",
    );
  }
  for (const p of snapshot.perf_issues) {
    markNodeIssue(metaMap, p.file, "perf_issues", p.severity === "danger" ? "danger" : "warning");
  }
  for (const a of snapshot.a11y_issues) {
    markNodeIssue(metaMap, a.file, "a11y_issues", a.severity === "danger" ? "danger" : "warning");
  }
  for (const pe of snapshot.prod_errors) {
    markNodeIssue(metaMap, pe.file, "prod_errors", "danger");
  }
}

function computeImpactScores(
  snapshot: AtlasSnapshot,
  metaMap: Map<string, MutableNodeMeta>,
): StructuralImpactEdge[] {
  const revAdj = new Map<string, Set<string>>();
  const impactEdges: StructuralImpactEdge[] = [];
  const seenEdges = new Set<string>();

  const link = (src: string, dst: string) => {
    if (src === dst || !metaMap.has(src) || !metaMap.has(dst)) return;
    let set = revAdj.get(dst);
    if (!set) {
      set = new Set();
      revAdj.set(dst, set);
    }
    set.add(src);
    const key = `${src}\0${dst}`;
    if (!seenEdges.has(key)) {
      seenEdges.add(key);
      impactEdges.push({ from: src, to: dst });
    }
  };

  for (const e of snapshot.module_edges) {
    link(e.src, e.dst);
  }

  const beByPath = new Map<string, string[]>();
  const feByPath = new Map<string, string[]>();
  for (const e of snapshot.api_edges) {
    const map = e.side === "backend" ? beByPath : feByPath;
    const list = map.get(e.path_norm) ?? [];
    list.push(e.file);
    map.set(e.path_norm, list);
  }
  for (const [pathNorm, beFiles] of beByPath) {
    const feFiles = feByPath.get(pathNorm);
    if (!feFiles) continue;
    for (const fe of feFiles) {
      for (const be of beFiles) {
        link(fe, be);
      }
    }
  }

  const hopWeights = [0, 1.0, 0.6, 0.35, 0.2];
  for (const mod of snapshot.modules) {
    const meta = metaMap.get(mod.path);
    if (!meta) continue;
    const visited = new Set<string>([mod.path]);
    const queue: [string, number][] = [[mod.path, 0]];
    let score = mod.fan_in * 0.5;
    let head = 0;
    while (head < queue.length) {
      const item = queue[head];
      head += 1;
      if (!item) continue;
      const [cur, depth] = item;
      if (depth >= 4) continue;
      const nextDepth = depth + 1;
      const w = hopWeights[nextDepth] ?? 0.2;
      for (const caller of revAdj.get(cur) ?? []) {
        if (visited.has(caller)) continue;
        visited.add(caller);
        score += w;
        queue.push([caller, nextDepth]);
      }
    }
    meta.impactScore = score;
  }

  for (const meta of metaMap.values()) {
    if (meta.kind === "type" || meta.kind === "function" || meta.kind === "variable") {
      meta.impactScore = (meta.fanIn ?? 0) * 1.2;
    }
  }

  return impactEdges;
}

function buildDependencyEdges(
  snapshot: AtlasSnapshot,
  metaMap: ReadonlyMap<string, MutableNodeMeta>,
  refsByFile: ReadonlyMap<string, readonly FileSymbolRef[]>,
): AtlasGraphEdge[] {
  const depEdges: AtlasGraphEdge[] = [];
  const seenViolations = new Set<string>();
  for (const v of snapshot.arch_violations) {
    const key = `${v.src}->${v.dst}:${v.rule}`;
    if (seenViolations.has(key)) continue;
    seenViolations.add(key);
    depEdges.push({
      id: `vio:${key}`,
      kind: "violation",
      from: v.src,
      to: v.dst,
      label: "Architecture violation",
      severity: "danger",
      detail: `${v.src}:${v.line} -> ${v.dst}`,
    });
  }

  for (let i = 0; i < snapshot.cycles.length; i += 1) {
    const parts = parseCycleTargets(snapshot.cycles[i]?.cycle ?? "");
    for (let j = 0; j + 1 < parts.length; j += 1) {
      const from = parts[j];
      const to = parts[j + 1];
      if (!from || !to || !metaMap.has(from) || !metaMap.has(to)) continue;
      depEdges.push({
        id: `cyc:${i}:${j}:${from}->${to}`,
        kind: "cycle",
        from,
        to,
        label: "Dependency cycle",
        severity: "danger",
        detail: `${from} -> ${to}`,
      });
    }
  }

  const seenApiDrift = new Set<string>();
  for (const row of snapshot.type_drift) {
    if (!isRealTypeDrift(row.issue)) continue;
    const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
    const from = findSymbolAtLine(refsByFile, row.f_file, row.f_line) ?? row.f_file;
    const to = findSymbolAtLine(refsByFile, row.b_file, row.b_line) ?? row.b_file;
    const key = `${from}->${to}:${routeKey}`;
    if (seenApiDrift.has(key)) continue;
    seenApiDrift.add(key);
    depEdges.push({
      id: `api_drift:${key}`,
      kind: "api_drift",
      from,
      to,
      label: routeKey,
      severity: "danger",
      detail: `${routeKey} (${row.field}: ${row.detail})`,
    });
  }

  for (const d of snapshot.duplicates) {
    const from = findSymbolAtLine(refsByFile, d.file_a, d.start_a) ?? d.file_a;
    const to = findSymbolAtLine(refsByFile, d.file_b, d.start_b) ?? d.file_b;
    depEdges.push({
      id: `dup:${d.clone_id}`,
      kind: "duplicate",
      from,
      to,
      label: `${d.lines} lines`,
      severity: "warning",
      detail: `${d.file_a}:${d.start_a}-${d.end_a} <-> ${d.file_b}:${d.start_b}-${d.end_b}`,
    });
  }

  for (const h of snapshot.hidden_coupling) {
    if (!metaMap.has(h.file_a) || !metaMap.has(h.file_b)) continue;
    depEdges.push({
      id: `hc:${h.file_a}->${h.file_b}`,
      kind: "hidden_coupling",
      from: h.file_a,
      to: h.file_b,
      label: `${h.shared_commits} co-changes`,
      severity: "warning",
      detail: `${h.file_a} <-> ${h.file_b} (${h.shared_commits} shared commits)`,
    });
  }

  return depEdges;
}

function toRawNode(meta: MutableNodeMeta): RawNode {
  const severity: AtlasSeverity = meta.hasDanger ? "danger" : meta.hasWarning ? "warning" : "ok";
  return {
    id: meta.id,
    kind: meta.kind,
    ...(meta.isLocal ? { isLocal: true } : {}),
    title: meta.title,
    subtitle: meta.subtitle,
    severity,
    badges: meta.badges,
    parentId: meta.parentId,
    issues: meta.issues,
    apiTone: meta.apiTone,
    hotspotScore: meta.hotspotScore,
    isDead: meta.isDead,
    isGod: meta.isGod,
    impactScore: meta.impactScore,
    ...(meta.lang ? { lang: meta.lang } : {}),
    ...(meta.unit ? { unit: meta.unit } : {}),
    ...(meta.filePath ? { filePath: meta.filePath } : {}),
    ...(meta.line !== undefined ? { line: meta.line } : {}),
    ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
    ...(meta.fanIn !== undefined ? { fanIn: meta.fanIn } : {}),
    ...(meta.fanOut !== undefined ? { fanOut: meta.fanOut } : {}),
    ...(meta.loc !== undefined ? { loc: meta.loc } : {}),
    ...(meta.symbolId ? { symbolId: meta.symbolId } : {}),
  };
}

export interface RawAtlasData {
  readonly rawNodes: readonly RawNode[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly impactEdges: readonly StructuralImpactEdge[];
}

export function buildRawAtlasData(snapshot: AtlasSnapshot): RawAtlasData {
  const metaMap = new Map<string, MutableNodeMeta>();
  addFoldersAndFiles(snapshot, metaMap);
  const refsByFile = addSymbols(snapshot, metaMap);
  annotateApiAndDriftIssues(snapshot, metaMap, refsByFile);
  annotateCodeHealthIssues(snapshot, metaMap);
  const impactEdges = computeImpactScores(snapshot, metaMap);

  const rawNodes: RawNode[] = [];
  for (const meta of metaMap.values()) {
    rawNodes.push(toRawNode(meta));
  }

  const depEdges = buildDependencyEdges(snapshot, metaMap, refsByFile);
  return { rawNodes, depEdges, impactEdges };
}

export function buildUnifiedGraph(snapshot: AtlasSnapshot): AtlasGraph {
  const { rawNodes, depEdges, impactEdges } = buildRawAtlasData(snapshot);
  return layoutPhysicsGraph(rawNodes, depEdges, impactEdges);
}

export interface IssueCountsSummary {
  readonly counts: Readonly<Record<AtlasIssueKey, number>>;
  readonly errors: number;
  readonly warnings: number;
}

export function collectIssueCounts(snapshot: AtlasSnapshot): IssueCountsSummary {
  const brokenCall = snapshot.api_drift.filter((d) => d.issue === "broken_call").length;
  const orphanEndpoint = snapshot.api_drift.filter(
    (d) => d.issue === "orphan_endpoint" && isBusinessOrphanEndpoint(d.path_norm),
  ).length;
  const godModules = snapshot.modules.filter((m) => m.god).length;
  const unusedCode = snapshot.dead_symbols.length + snapshot.test_only.length;
  const realTypeDrift = snapshot.type_drift.filter((t) => isRealTypeDrift(t.issue)).length;
  const publicSecret = snapshot.env_drift.filter((e) => e.issue === "public_secret").length;
  const envDrift = snapshot.env_drift.length - publicSecret;
  const secErrors = snapshot.security_issues.filter((s) => s.severity === "danger").length;
  const secWarnings = snapshot.security_issues.length - secErrors;

  const errors =
    realTypeDrift +
    brokenCall +
    publicSecret +
    secErrors +
    snapshot.prod_errors.length +
    snapshot.arch_violations.length +
    snapshot.cycles.length +
    godModules;

  const warnings =
    orphanEndpoint +
    snapshot.hotspots.length +
    snapshot.duplicates.length +
    unusedCode +
    secWarnings +
    snapshot.perf_issues.length +
    snapshot.a11y_issues.length;

  return {
    counts: {
      all_issues: errors + warnings,
      type_drift: realTypeDrift,
      broken_call: brokenCall,
      orphan_endpoint: orphanEndpoint,
      arch_violations: snapshot.arch_violations.length,
      cycles: snapshot.cycles.length,
      god_modules: godModules,
      hotspots: snapshot.hotspots.length,
      complexity: snapshot.complexity.length,
      duplicates: snapshot.duplicates.length,
      unused_code: unusedCode,
      public_secret: publicSecret,
      config_drift: snapshot.config_drift.length,
      doc_drift: snapshot.doc_drift.length,
      env_drift: envDrift,
      untested: snapshot.untested.length,
      hidden_coupling: snapshot.hidden_coupling.length,
      security_issues: snapshot.security_issues.length,
      perf_issues: snapshot.perf_issues.length,
      a11y_issues: snapshot.a11y_issues.length,
      prod_errors: snapshot.prod_errors.length,
    },
    errors,
    warnings,
  };
}

export function hasRealIssue(issues: ReadonlySet<AtlasIssueKey>): boolean {
  return PRIMARY_BUSINESS_KEYS.some((key) => issues.has(key));
}
