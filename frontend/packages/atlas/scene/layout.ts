import { isRealTypeDrift } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { layoutPhysicsGraph, type RawNode } from "./physics";
import type {
  AtlasBadge,
  AtlasGraph,
  AtlasGraphEdge,
  AtlasIssueKey,
  AtlasNodeKind,
  AtlasNodeSubtype,
  AtlasSeverity,
} from "./types";

const ROOT_ID = "root:sosho";
const TOOLS_ID = "group:tools";

interface MutableNodeMeta {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly subtype: AtlasNodeSubtype;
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
  if (unit === TOOLS_ID) return ROOT_ID;
  if (unit.endsWith(":tests")) return unit.slice(0, -":tests".length);
  const slash = unit.lastIndexOf("/");
  if (slash >= 0) return unit.slice(0, slash);
  if (unit === "frontend" || unit === "backend") return ROOT_ID;
  return TOOLS_ID;
}

function docFolderOf(docPath: string): string {
  const slash = docPath.lastIndexOf("/");
  return slash >= 0 ? docPath.slice(0, slash) : ROOT_ID;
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
  };
}

function ensureFolderChain(
  folderId: string,
  metaMap: Map<string, MutableNodeMeta>,
  useDocParent: boolean,
): void {
  if (metaMap.has(folderId)) return;
  if (folderId === TOOLS_ID) {
    metaMap.set(
      TOOLS_ID,
      createMeta({
        id: TOOLS_ID,
        kind: "folder",
        subtype: null,
        title: "tools",
        subtitle: "scripts and containers",
        parentId: ROOT_ID,
      }),
    );
    return;
  }
  const parentId = useDocParent ? docFolderOf(folderId) : parentUnitOf(folderId);
  if (parentId !== folderId) ensureFolderChain(parentId, metaMap, useDocParent);
  metaMap.set(
    folderId,
    createMeta({
      id: folderId,
      kind: "folder",
      subtype: null,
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
      subtype: null,
      title: "sosho",
      subtitle: `${totalFiles} files · ${totalLoc} lines`,
      parentId: null,
    }),
  );

  for (const unit of snapshot.units) {
    const parentId = parentUnitOf(unit.unit);
    if (parentId !== unit.unit) ensureFolderChain(parentId, metaMap, false);
    metaMap.set(
      unit.unit,
      createMeta({
        id: unit.unit,
        kind: "folder",
        subtype: null,
        title: shortUnitTitle(unit.unit),
        subtitle: `${unit.file_count} files · ${unit.loc} lines`,
        parentId: parentId === unit.unit ? ROOT_ID : parentId,
        unit: unit.unit,
      }),
    );
  }

  for (const mod of snapshot.modules) {
    ensureFolderChain(mod.unit, metaMap, false);
    metaMap.set(
      mod.path,
      createMeta({
        id: mod.path,
        kind: "file",
        subtype: null,
        title: shortPath(mod.path),
        subtitle: `${mod.loc} lines`,
        parentId: mod.unit,
        lang: mod.lang,
        unit: mod.unit,
        filePath: mod.path,
        loc: mod.loc,
        fanIn: mod.fan_in,
        fanOut: mod.fan_out,
      }),
    );
  }

  for (const doc of snapshot.doc_drift) {
    if (metaMap.has(doc.doc)) continue;
    const parentId = docFolderOf(doc.doc);
    ensureFolderChain(parentId, metaMap, true);
    metaMap.set(
      doc.doc,
      createMeta({
        id: doc.doc,
        kind: "file",
        subtype: "doc",
        title: shortPath(doc.doc),
        subtitle: "markdown doc",
        parentId,
        lang: "md",
        filePath: doc.doc,
      }),
    );
  }
}

interface FileSymbolRef {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly line: number;
  readonly endLine: number;
  readonly name: string;
}

function enclosingClassId(
  classes: readonly FileSymbolRef[],
  line: number,
  endLine: number,
  fallback: string,
): string {
  let parentId = fallback;
  let bestSpan = Number.POSITIVE_INFINITY;
  for (const cls of classes) {
    if (cls.line <= line && endLine <= cls.endLine) {
      const span = cls.endLine - cls.line;
      if (span < bestSpan) {
        bestSpan = span;
        parentId = cls.id;
      }
    }
  }
  return parentId;
}

function addFileSymbols(
  file: string,
  unit: string | undefined,
  syms: readonly AtlasSnapshot["symbols"][number][],
  metaMap: Map<string, MutableNodeMeta>,
): FileSymbolRef[] {
  const classes: FileSymbolRef[] = [];
  const refs: FileSymbolRef[] = [];

  for (const sym of syms) {
    if (sym.kind !== "class" && sym.kind !== "interface") continue;
    const id = `sym:${file}:${sym.line}:${sym.name}`;
    if (metaMap.has(id)) continue;
    metaMap.set(
      id,
      createMeta({
        id,
        kind: "class",
        subtype: sym.kind === "interface" ? "interface" : null,
        title: sym.name,
        subtitle: `${sym.kind} · lines ${sym.line}-${sym.end_line}`,
        parentId: file,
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
    const ref: FileSymbolRef = {
      id,
      kind: "class",
      line: sym.line,
      endLine: sym.end_line,
      name: sym.name,
    };
    classes.push(ref);
    refs.push(ref);
  }

  for (const sym of syms) {
    if (sym.kind === "class" || sym.kind === "interface") continue;
    const id = `sym:${file}:${sym.line}:${sym.name}`;
    if (metaMap.has(id)) continue;
    const kind: AtlasNodeKind = sym.kind === "variable" ? "variable" : "function";
    const subtype: AtlasNodeSubtype = sym.kind === "method" ? "method" : null;
    const parentId =
      sym.kind === "method" ? enclosingClassId(classes, sym.line, sym.end_line, file) : file;
    metaMap.set(
      id,
      createMeta({
        id,
        kind,
        subtype,
        title: sym.name,
        subtitle: `${sym.kind} · lines ${sym.line}-${sym.end_line}`,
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
  for (const c of snapshot.api_contracts) {
    markNodeIssue(metaMap, c.b_file, "api_contracts", "ok", "ok");
    markNodeIssue(metaMap, c.f_file, "api_contracts", "ok", "ok");
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, c.b_file, c.b_line),
      "api_contracts",
      "ok",
      "ok",
    );
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, c.f_file, c.f_line),
      "api_contracts",
      "ok",
      "ok",
    );
  }
  for (const t of snapshot.type_drift) {
    const tone: AtlasSeverity = isRealTypeDrift(t.issue) ? "danger" : "warning";
    markNodeIssue(metaMap, t.b_file, "type_drift", tone, tone);
    markNodeIssue(metaMap, t.f_file, "type_drift", tone, tone);
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, t.b_file, t.b_line),
      "type_drift",
      tone,
      tone,
    );
    markNodeIssue(
      metaMap,
      findSymbolAtLine(refsByFile, t.f_file, t.f_line),
      "type_drift",
      tone,
      tone,
    );
  }
  for (const d of snapshot.api_drift) {
    const symId = findSymbolAtLine(refsByFile, d.file, d.line);
    if (d.issue === "broken_call") {
      markNodeIssue(metaMap, d.file, "broken_call", "danger", "danger");
      markNodeIssue(metaMap, symId, "broken_call", "danger", "danger");
    } else if (d.issue === "orphan_endpoint") {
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
  for (const d of snapshot.diagnostics) markNodeIssue(metaMap, d.file, "diagnostics", "warning");
  for (const s of snapshot.dead_symbols) {
    markNodeIssue(metaMap, s.file, "dead_symbols", "warning");
    const symId = `sym:${s.file}:${s.line}:${s.name}`;
    markNodeIssue(metaMap, symId, "dead_symbols", "warning");
    const symMeta = metaMap.get(symId);
    if (symMeta) symMeta.isDead = true;
  }
  for (const c of snapshot.config_drift)
    markNodeIssue(metaMap, c.source, "config_drift", "warning");
  for (const d of snapshot.doc_drift) markNodeIssue(metaMap, d.doc, "doc_drift", "warning");
}

function buildImportEdges(snapshot: AtlasSnapshot): AtlasGraphEdge[] {
  const depEdges: AtlasGraphEdge[] = [];
  const badPairs = new Set(snapshot.arch_violations.map((v) => `${v.src}->${v.dst}`));
  const seenImports = new Set<string>();

  for (const edge of snapshot.module_edges) {
    const key = `${edge.src}->${edge.dst}`;
    if (seenImports.has(key)) continue;
    seenImports.add(key);
    const isViolation = badPairs.has(key);
    depEdges.push({
      id: `${isViolation ? "vio" : "imp"}:${key}`,
      kind: isViolation ? "violation" : "import",
      from: edge.src,
      to: edge.dst,
      label: isViolation ? "rule violation" : edge.lang,
      severity: isViolation ? "danger" : "ok",
      detail: `${edge.src}:${edge.line} -> ${edge.dst}`,
    });
  }
  return depEdges;
}

function buildApiEdges(
  snapshot: AtlasSnapshot,
  refsByFile: ReadonlyMap<string, readonly FileSymbolRef[]>,
): AtlasGraphEdge[] {
  const driftByRoute = new Map<string, { real: number; hint: number }>();
  for (const row of snapshot.type_drift) {
    const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
    const entry = driftByRoute.get(routeKey) ?? { real: 0, hint: 0 };
    if (isRealTypeDrift(row.issue)) entry.real += 1;
    else entry.hint += 1;
    driftByRoute.set(routeKey, entry);
  }

  return snapshot.api_contracts.map((c) => {
    const routeKey = `${c.method} ${c.path_norm}`;
    const drift = driftByRoute.get(routeKey);
    const severity: AtlasSeverity =
      drift && drift.real > 0 ? "danger" : drift && drift.hint > 0 ? "warning" : "ok";
    const from = findSymbolAtLine(refsByFile, c.f_file, c.f_line) ?? c.f_file;
    const to = findSymbolAtLine(refsByFile, c.b_file, c.b_line) ?? c.b_file;
    return {
      id: `api:${c.f_file}:${c.f_line}->${c.b_file}:${c.b_line}:${routeKey}`,
      kind: "api",
      from,
      to,
      label: routeKey,
      severity,
      detail: `${routeKey} (${c.frontend_schema} -> ${c.backend_model ?? "untyped"})`,
    };
  });
}

function buildSymbolCallEdges(
  snapshot: AtlasSnapshot,
  metaMap: ReadonlyMap<string, MutableNodeMeta>,
): AtlasGraphEdge[] {
  const scipToId = new Map<string, string>();
  for (const meta of metaMap.values()) {
    if (meta.symbolId) scipToId.set(meta.symbolId, meta.id);
  }
  const result: AtlasGraphEdge[] = [];
  const seen = new Set<string>();
  for (const edge of snapshot.symbol_edges ?? []) {
    const from = scipToId.get(edge.src);
    const to = scipToId.get(edge.dst);
    if (!from || !to || from === to) continue;
    const key = `${edge.role}:${from}->${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      id: `sym:${key}`,
      kind: edge.role === "import" ? "import" : "call",
      from,
      to,
      label: edge.role,
      severity: "ok",
      detail: `${from} -> ${to} (${edge.count})`,
    });
  }
  return result;
}

function buildDependencyEdges(
  snapshot: AtlasSnapshot,
  metaMap: ReadonlyMap<string, MutableNodeMeta>,
  refsByFile: ReadonlyMap<string, readonly FileSymbolRef[]>,
): AtlasGraphEdge[] {
  const depEdges = [
    ...buildImportEdges(snapshot),
    ...buildApiEdges(snapshot, refsByFile),
    ...buildSymbolCallEdges(snapshot, metaMap),
  ];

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
        label: "cycle",
        severity: "danger",
        detail: `${from} -> ${to}`,
      });
    }
  }
  return depEdges;
}

function toRawNode(meta: MutableNodeMeta): RawNode {
  const severity: AtlasSeverity = meta.hasDanger ? "danger" : meta.hasWarning ? "warning" : "ok";
  return {
    id: meta.id,
    kind: meta.kind,
    subtype: meta.subtype,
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

export function buildUnifiedGraph(snapshot: AtlasSnapshot): AtlasGraph {
  const metaMap = new Map<string, MutableNodeMeta>();
  addFoldersAndFiles(snapshot, metaMap);
  const refsByFile = addSymbols(snapshot, metaMap);
  annotateApiAndDriftIssues(snapshot, metaMap, refsByFile);
  annotateCodeHealthIssues(snapshot, metaMap);

  const rawNodes: RawNode[] = [];
  for (const meta of metaMap.values()) {
    rawNodes.push(toRawNode(meta));
  }

  const depEdges = buildDependencyEdges(snapshot, metaMap, refsByFile);
  return layoutPhysicsGraph(rawNodes, depEdges);
}

export function collectIssueCounts(
  snapshot: AtlasSnapshot,
): Readonly<Record<AtlasIssueKey, number>> {
  const brokenCall = snapshot.api_drift.filter((d) => d.issue === "broken_call").length;
  const orphanEndpoint = snapshot.api_drift.filter((d) => d.issue === "orphan_endpoint").length;
  const godModules = snapshot.modules.filter((m) => m.god).length;
  const allIssues =
    snapshot.type_drift.length +
    brokenCall +
    orphanEndpoint +
    snapshot.arch_violations.length +
    snapshot.cycles.length +
    godModules +
    snapshot.hotspots.length +
    snapshot.complexity.length +
    snapshot.duplicates.length +
    snapshot.diagnostics.length +
    snapshot.dead_symbols.length +
    snapshot.config_drift.length +
    snapshot.doc_drift.length;

  return {
    all_issues: allIssues,
    api_contracts: snapshot.api_contracts.length,
    type_drift: snapshot.type_drift.length,
    broken_call: brokenCall,
    orphan_endpoint: orphanEndpoint,
    arch_violations: snapshot.arch_violations.length,
    cycles: snapshot.cycles.length,
    god_modules: godModules,
    hotspots: snapshot.hotspots.length,
    complexity: snapshot.complexity.length,
    duplicates: snapshot.duplicates.length,
    diagnostics: snapshot.diagnostics.length,
    dead_symbols: snapshot.dead_symbols.length,
    config_drift: snapshot.config_drift.length,
    doc_drift: snapshot.doc_drift.length,
  };
}

export function matchingNodeIds(
  graph: AtlasGraph,
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): ReadonlySet<string> | null {
  const needle = query.trim().toLowerCase();
  const hasFilter = activeIssues.size > 0;
  if (!hasFilter && !needle) return null;

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const matched = new Set<string>();

  for (const node of graph.nodes) {
    const queryOk =
      !needle ||
      node.title.toLowerCase().includes(needle) ||
      node.id.toLowerCase().includes(needle) ||
      (node.filePath?.toLowerCase().includes(needle) ?? false);
    if (!queryOk) continue;

    let issueOk = !hasFilter;
    if (hasFilter) {
      if (activeIssues.has("all_issues") && node.issues.size > 0) issueOk = true;
      for (const key of activeIssues) {
        if (key !== "all_issues" && node.issues.has(key)) {
          issueOk = true;
          break;
        }
      }
    }
    if (!issueOk) continue;

    let current: string | null = node.id;
    while (current && !matched.has(current)) {
      matched.add(current);
      current = byId.get(current)?.parentId ?? null;
    }
  }
  return matched;
}
