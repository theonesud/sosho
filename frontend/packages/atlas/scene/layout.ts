import { isRealTypeDrift, isTestUnit } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { layoutGraph, type RawNode } from "./dagre";
import type { AtlasBadge, AtlasGraph, AtlasGraphEdge, AtlasSeverity } from "./types";

export interface LayoutOptions {
  readonly unit: string | null;
  readonly issuesOnly: boolean;
  readonly query: string;
  readonly showTests?: boolean;
  readonly showHints?: boolean;
}

function matchesQuery(query: string, ...parts: readonly string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return parts.some((part) => part.toLowerCase().includes(needle));
}

function shortPath(path: string): string {
  const parts = path.split("/");
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function addCount(map: Map<string, number>, key: string | undefined, delta = 1): void {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + delta);
}

function unitForFile(file: string, unitOf: ReadonlyMap<string, string>): string | undefined {
  return unitOf.get(file);
}

function buildUnitGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  const showTests = options.showTests === true;
  const showHints = options.showHints === true;
  const unitOf = new Map(snapshot.modules.map((m) => [m.path, m.unit]));

  const mismatchByUnit = new Map<string, number>();
  const hintByUnit = new Map<string, number>();
  const unusedByUnit = new Map<string, number>();
  const hotspotByUnit = new Map<string, number>();
  const cloneByUnit = new Map<string, number>();

  for (const row of snapshot.type_drift) {
    const isReal = isRealTypeDrift(row.issue);
    if (isReal) {
      addCount(mismatchByUnit, unitForFile(row.b_file, unitOf));
      addCount(mismatchByUnit, unitForFile(row.f_file, unitOf));
    } else if (showHints) {
      addCount(hintByUnit, unitForFile(row.b_file, unitOf));
      addCount(hintByUnit, unitForFile(row.f_file, unitOf));
    }
  }
  for (const row of snapshot.api_drift) {
    if (row.issue === "broken_call") addCount(mismatchByUnit, unitForFile(row.file, unitOf));
    if (row.issue === "orphan_endpoint") addCount(unusedByUnit, unitForFile(row.file, unitOf));
  }
  for (const spot of snapshot.hotspots) addCount(hotspotByUnit, spot.unit);
  for (const dup of snapshot.duplicates) {
    addCount(cloneByUnit, unitForFile(dup.file_a, unitOf));
    addCount(cloneByUnit, unitForFile(dup.file_b, unitOf));
  }

  const rawNodes: RawNode[] = [];
  for (const unit of snapshot.units) {
    if (!showTests && isTestUnit(unit.unit)) continue;
    const mismatches = mismatchByUnit.get(unit.unit) ?? 0;
    const hints = hintByUnit.get(unit.unit) ?? 0;
    const unused = unusedByUnit.get(unit.unit) ?? 0;
    const hotspots = hotspotByUnit.get(unit.unit) ?? 0;
    const clones = cloneByUnit.get(unit.unit) ?? 0;

    const hasDanger = mismatches > 0 || unit.god_count > 0 || unit.arch_violation_count > 0;
    const hasWarning =
      unused > 0 || hotspots > 0 || clones > 0 || unit.diagnostic_count > 0 || hints > 0;
    const severity: AtlasSeverity = hasDanger ? "danger" : hasWarning ? "warning" : "ok";
    if (options.issuesOnly && severity === "ok") continue;
    if (!matchesQuery(options.query, unit.unit)) continue;

    const badges: AtlasBadge[] = [];
    if (mismatches > 0) badges.push({ label: `${mismatches} contract`, tone: "danger" });
    if (unit.arch_violation_count > 0) {
      badges.push({ label: `${unit.arch_violation_count} rule`, tone: "danger" });
    }
    if (unit.god_count > 0) badges.push({ label: `${unit.god_count} overloaded`, tone: "danger" });
    if (unused > 0) badges.push({ label: `${unused} unused`, tone: "warning" });
    if (hotspots > 0) badges.push({ label: `${hotspots} hotspot`, tone: "warning" });
    if (clones > 0) badges.push({ label: `${clones} clones`, tone: "warning" });
    if (unit.diagnostic_count > 0) {
      badges.push({ label: `${unit.diagnostic_count} lint`, tone: "warning" });
    }
    if (hints > 0) badges.push({ label: `${hints} hints`, tone: "warning" });

    rawNodes.push({
      id: unit.unit,
      kind: "unit",
      title: unit.unit,
      subtitle: `${unit.file_count} files · ${unit.loc} lines`,
      severity,
      badges,
      unit: unit.unit,
    });
  }

  const violationEdges = new Set(
    snapshot.arch_violations.map((v) => `${unitOf.get(v.src) ?? ""}->${unitOf.get(v.dst) ?? ""}`),
  );
  const importPairs = new Map<string, number>();
  for (const edge of snapshot.module_edges) {
    const srcUnit = unitOf.get(edge.src);
    const dstUnit = unitOf.get(edge.dst);
    if (!srcUnit || !dstUnit || srcUnit === dstUnit) continue;
    addCount(importPairs, `${srcUnit}->${dstUnit}`);
  }

  const rawEdges: AtlasGraphEdge[] = [];
  for (const [key, count] of importPairs) {
    const [from = "", to = ""] = key.split("->");
    rawEdges.push({
      id: `imp:${key}`,
      kind: "import",
      from,
      to,
      label: `${count} imports`,
      severity: violationEdges.has(key) ? "danger" : "ok",
      detail: `${from} -> ${to} (${count} imports)`,
    });
  }

  const driftByRoute = new Map<string, { real: number; hint: number }>();
  for (const row of snapshot.type_drift) {
    const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
    const entry = driftByRoute.get(routeKey) ?? { real: 0, hint: 0 };
    if (isRealTypeDrift(row.issue)) entry.real += 1;
    else if (showHints) entry.hint += 1;
    driftByRoute.set(routeKey, entry);
  }

  const apiPairs = new Map<string, { count: number; real: number; hint: number }>();
  for (const c of snapshot.api_contracts) {
    const from = unitOf.get(c.f_file);
    const to = unitOf.get(c.b_file);
    if (!from || !to || from === to) continue;
    const key = `${from}->${to}`;
    const entry = apiPairs.get(key) ?? { count: 0, real: 0, hint: 0 };
    const drift = driftByRoute.get(`${c.method} ${c.path_norm}`);
    entry.count += 1;
    if (drift) {
      entry.real += drift.real;
      entry.hint += drift.hint;
    }
    apiPairs.set(key, entry);
  }
  for (const [key, info] of apiPairs) {
    const [from = "", to = ""] = key.split("->");
    const severity: AtlasSeverity = info.real > 0 ? "danger" : info.hint > 0 ? "warning" : "ok";
    rawEdges.push({
      id: `api:${key}`,
      kind: "api",
      from,
      to,
      label: `${info.count} API calls`,
      severity,
      detail: `${from} calls ${to} (${info.count} contracts, ${info.real} mismatches)`,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}

function buildFileGraph(snapshot: AtlasSnapshot, unit: string, options: LayoutOptions): AtlasGraph {
  const showTests = options.showTests === true;
  const showHints = options.showHints === true;
  const inUnit = new Set(snapshot.modules.filter((m) => m.unit === unit).map((m) => m.path));
  const neighbors = new Set<string>();
  for (const edge of snapshot.module_edges) {
    if (inUnit.has(edge.src)) neighbors.add(edge.dst);
    if (inUnit.has(edge.dst)) neighbors.add(edge.src);
  }
  for (const c of snapshot.api_contracts) {
    if (inUnit.has(c.f_file)) neighbors.add(c.b_file);
    if (inUnit.has(c.b_file)) neighbors.add(c.f_file);
  }
  const visible = new Set([...inUnit, ...neighbors]);

  const mismatchByFile = new Map<string, number>();
  const hintByFile = new Map<string, number>();
  const unusedByFile = new Map<string, number>();
  const archByFile = new Map<string, number>();
  const compByFile = new Map<string, number>();
  const cloneByFile = new Map<string, number>();
  const diagByFile = new Map<string, number>();
  const hotspotByFile = new Map(snapshot.hotspots.map((h) => [h.path, h]));

  for (const row of snapshot.type_drift) {
    if (isRealTypeDrift(row.issue)) {
      addCount(mismatchByFile, row.b_file);
      addCount(mismatchByFile, row.f_file);
    } else if (showHints) {
      addCount(hintByFile, row.b_file);
      addCount(hintByFile, row.f_file);
    }
  }
  for (const row of snapshot.api_drift) {
    if (row.issue === "broken_call") addCount(mismatchByFile, row.file);
    if (row.issue === "orphan_endpoint") addCount(unusedByFile, row.file);
  }
  for (const row of snapshot.arch_violations) {
    addCount(archByFile, row.src);
    addCount(archByFile, row.dst);
  }
  for (const row of snapshot.complexity) addCount(compByFile, row.file);
  for (const row of snapshot.duplicates) {
    addCount(cloneByFile, row.file_a);
    addCount(cloneByFile, row.file_b);
  }
  for (const row of snapshot.diagnostics) addCount(diagByFile, row.file);

  const rawNodes: RawNode[] = [];
  for (const mod of snapshot.modules) {
    if (!visible.has(mod.path)) continue;
    if (!showTests && !inUnit.has(mod.path) && isTestUnit(mod.unit)) continue;
    const mismatches = mismatchByFile.get(mod.path) ?? 0;
    const hints = hintByFile.get(mod.path) ?? 0;
    const unused = unusedByFile.get(mod.path) ?? 0;
    const arch = archByFile.get(mod.path) ?? 0;
    const comp = compByFile.get(mod.path) ?? 0;
    const clones = cloneByFile.get(mod.path) ?? 0;
    const lint = diagByFile.get(mod.path) ?? 0;
    const spot = hotspotByFile.get(mod.path);

    const hasDanger = mismatches > 0 || mod.god || arch > 0 || comp > 0;
    const hasWarning = unused > 0 || clones > 0 || lint > 0 || hints > 0 || spot !== undefined;
    const severity: AtlasSeverity = hasDanger ? "danger" : hasWarning ? "warning" : "ok";
    if (options.issuesOnly && severity === "ok") continue;
    if (!matchesQuery(options.query, mod.path, mod.unit)) continue;

    const badges: AtlasBadge[] = [];
    if (mismatches > 0) badges.push({ label: `${mismatches} contract`, tone: "danger" });
    if (mod.god) badges.push({ label: "overloaded", tone: "danger" });
    if (arch > 0) badges.push({ label: `${arch} rule`, tone: "danger" });
    if (comp > 0) badges.push({ label: `${comp} complex`, tone: "danger" });
    if (unused > 0) badges.push({ label: `${unused} unused`, tone: "warning" });
    if (clones > 0) badges.push({ label: `${clones} clones`, tone: "warning" });
    if (lint > 0) badges.push({ label: `${lint} lint`, tone: "warning" });
    if (spot) badges.push({ label: `priority ${Math.round(spot.score)}`, tone: "warning" });
    if (hints > 0) badges.push({ label: `${hints} hints`, tone: "warning" });

    rawNodes.push({
      id: mod.path,
      kind: "module",
      title: shortPath(mod.path),
      subtitle: `${mod.unit} · ${mod.loc} lines`,
      severity,
      badges,
      unit: mod.unit,
      filePath: mod.path,
    });
  }

  const badPairs = new Set(snapshot.arch_violations.map((v) => `${v.src}->${v.dst}`));
  const seen = new Set<string>();
  const rawEdges: AtlasGraphEdge[] = [];
  for (const edge of snapshot.module_edges) {
    const key = `${edge.src}->${edge.dst}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rawEdges.push({
      id: `mod:${key}`,
      kind: "import",
      from: edge.src,
      to: edge.dst,
      label: edge.lang,
      severity: badPairs.has(key) ? "danger" : "ok",
      detail: `${edge.src}:${edge.line} -> ${edge.dst}`,
    });
  }

  const driftByRoute = new Map<string, { real: number; hint: number }>();
  for (const row of snapshot.type_drift) {
    const routeKey = `${row.method ?? "ANY"} ${row.path_norm}`;
    const entry = driftByRoute.get(routeKey) ?? { real: 0, hint: 0 };
    if (isRealTypeDrift(row.issue)) entry.real += 1;
    else if (showHints) entry.hint += 1;
    driftByRoute.set(routeKey, entry);
  }
  for (const c of snapshot.api_contracts) {
    const routeKey = `${c.method} ${c.path_norm}`;
    const drift = driftByRoute.get(routeKey);
    const severity: AtlasSeverity =
      drift && drift.real > 0 ? "danger" : drift && drift.hint > 0 ? "warning" : "ok";
    rawEdges.push({
      id: `api:${c.f_file}->${c.b_file}:${c.f_line}`,
      kind: "api",
      from: c.f_file,
      to: c.b_file,
      label: routeKey,
      severity,
      detail: `${routeKey} (${c.frontend_schema} -> ${c.backend_model ?? "untyped"})`,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}

export function buildUnifiedGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  return options.unit
    ? buildFileGraph(snapshot, options.unit, options)
    : buildUnitGraph(snapshot, options);
}
