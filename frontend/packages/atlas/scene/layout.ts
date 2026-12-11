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
  readonly hotspotLimit?: number;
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

function edgeSeverity(
  src: string,
  dst: string,
  violations: ReadonlySet<string>,
  cycles: ReadonlySet<string>,
): AtlasSeverity {
  if (violations.has(`${src}->${dst}`) || cycles.has(`${src}->${dst}`)) return "danger";
  return "ok";
}

function countByFile<T extends { readonly file: string }>(
  items: readonly T[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.file, (counts.get(item.file) ?? 0) + 1);
  }
  return counts;
}

function buildUnitNodes(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  const showTests = options.showTests === true;
  const rawNodes: RawNode[] = [];
  for (const unit of snapshot.units) {
    if (!showTests && isTestUnit(unit.unit)) continue;
    const hasIssues = unit.god_count > 0 || unit.arch_violation_count > 0;
    if (options.issuesOnly && !hasIssues && unit.diagnostic_count === 0) continue;
    if (!matchesQuery(options.query, unit.unit)) continue;
    const badges: AtlasBadge[] = [];
    if (unit.god_count > 0) badges.push({ label: `${unit.god_count} overloaded`, tone: "danger" });
    if (unit.arch_violation_count > 0) {
      badges.push({ label: `${unit.arch_violation_count} rule`, tone: "danger" });
    }
    if (unit.diagnostic_count > 0) {
      badges.push({ label: `${unit.diagnostic_count} lint`, tone: "warning" });
    }
    const severity: AtlasSeverity =
      unit.god_count > 0 || unit.arch_violation_count > 0
        ? "danger"
        : unit.diagnostic_count > 0
          ? "warning"
          : "ok";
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

  const unitOf = new Map(snapshot.modules.map((m) => [m.path, m.unit]));
  const violationEdges = new Set(
    snapshot.arch_violations.map((v) => `${unitOf.get(v.src) ?? ""}->${unitOf.get(v.dst) ?? ""}`),
  );
  const pairCounts = new Map<string, number>();
  for (const edge of snapshot.module_edges) {
    const srcUnit = unitOf.get(edge.src);
    const dstUnit = unitOf.get(edge.dst);
    if (!srcUnit || !dstUnit || srcUnit === dstUnit) continue;
    const key = `${srcUnit}->${dstUnit}`;
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
  }
  const rawEdges: AtlasGraphEdge[] = [];
  for (const [key, count] of pairCounts) {
    const [from = "", to = ""] = key.split("->");
    const severity: AtlasSeverity = violationEdges.has(key) ? "danger" : "ok";
    rawEdges.push({
      id: `unit:${key}`,
      from,
      to,
      label: `${count} imports`,
      severity,
      detail: `${from} -> ${to} (${count} imports)`,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}

function buildFileNodes(snapshot: AtlasSnapshot, unit: string, options: LayoutOptions): AtlasGraph {
  const showTests = options.showTests === true;
  const diagCounts = countByFile(snapshot.diagnostics);
  const complexCounts = countByFile(snapshot.complexity);
  const inUnit = new Set(snapshot.modules.filter((m) => m.unit === unit).map((m) => m.path));
  const neighbors = new Set<string>();
  for (const edge of snapshot.module_edges) {
    if (inUnit.has(edge.src)) neighbors.add(edge.dst);
    if (inUnit.has(edge.dst)) neighbors.add(edge.src);
  }
  const visible = new Set([...inUnit, ...neighbors]);

  const rawNodes: RawNode[] = [];
  for (const mod of snapshot.modules) {
    if (!visible.has(mod.path)) continue;
    if (!showTests && !inUnit.has(mod.path) && isTestUnit(mod.unit)) continue;
    const lint = diagCounts.get(mod.path) ?? 0;
    const comp = complexCounts.get(mod.path) ?? 0;
    const isIssue = mod.god || lint > 0 || comp > 0;
    if (options.issuesOnly && !isIssue) continue;
    if (!matchesQuery(options.query, mod.path, mod.unit)) continue;
    const badges: AtlasBadge[] = [];
    if (mod.god) badges.push({ label: "overloaded", tone: "danger" });
    if (lint > 0) badges.push({ label: `${lint} lint`, tone: "warning" });
    if (comp > 0) badges.push({ label: `${comp} complex`, tone: "warning" });
    const severity: AtlasSeverity = mod.god ? "danger" : lint > 0 || comp > 0 ? "warning" : "ok";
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
    const severity = edgeSeverity(edge.src, edge.dst, badPairs, badPairs);
    rawEdges.push({
      id: `mod:${key}`,
      from: edge.src,
      to: edge.dst,
      label: edge.lang,
      severity,
      detail: `${edge.src}:${edge.line} -> ${edge.dst}`,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}

export function buildArchitectureGraph(
  snapshot: AtlasSnapshot,
  options: LayoutOptions,
): AtlasGraph {
  return options.unit
    ? buildFileNodes(snapshot, options.unit, options)
    : buildUnitNodes(snapshot, options);
}

export function buildDriftGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  const showHints = options.showHints === true;
  const visibleDrift = showHints
    ? snapshot.type_drift
    : snapshot.type_drift.filter((row) => isRealTypeDrift(row.issue));
  const driftByRoute = new Map<string, number>();
  const dangerByRoute = new Map<string, number>();
  for (const row of visibleDrift) {
    const key = `${row.method ?? "ANY"} ${row.path_norm}`;
    driftByRoute.set(key, (driftByRoute.get(key) ?? 0) + 1);
    if (isRealTypeDrift(row.issue)) {
      dangerByRoute.set(key, (dangerByRoute.get(key) ?? 0) + 1);
    }
  }
  const orphanKeys = new Set(
    snapshot.api_drift
      .filter((d) => d.issue === "orphan_endpoint")
      .map((d) => `${d.method ?? "ANY"} ${d.path_norm}`),
  );

  const rawNodes: RawNode[] = [];
  const rawEdges: AtlasGraphEdge[] = [];
  const addedNodes = new Set<string>();

  const addNode = (node: RawNode) => {
    if (addedNodes.has(node.id)) return;
    addedNodes.add(node.id);
    rawNodes.push(node);
  };

  for (const contract of snapshot.api_contracts) {
    const routeKey = `${contract.method} ${contract.path_norm}`;
    const driftCount = driftByRoute.get(routeKey) ?? 0;
    const dangerCount = dangerByRoute.get(routeKey) ?? 0;
    if (options.issuesOnly && driftCount === 0) continue;
    const backendModel = contract.backend_model ?? "untyped";
    if (
      !matchesQuery(
        options.query,
        routeKey,
        contract.frontend_schema,
        backendModel,
        contract.f_file,
        contract.b_file,
      )
    ) {
      continue;
    }

    const feId = `fe:${contract.f_file}:${contract.frontend_schema}`;
    const beId = `be:${routeKey}`;
    const severity: AtlasSeverity = dangerCount > 0 ? "danger" : driftCount > 0 ? "warning" : "ok";
    const badgeLabel = dangerCount > 0 ? `${driftCount} mismatch` : `${driftCount} hint`;

    addNode({
      id: feId,
      kind: "frontend",
      title: contract.frontend_schema,
      subtitle: shortPath(contract.f_file),
      severity,
      badges: driftCount > 0 ? [{ label: badgeLabel, tone: severity }] : [],
      filePath: contract.f_file,
      routeKey,
    });
    addNode({
      id: beId,
      kind: "backend",
      title: routeKey,
      subtitle: `${backendModel} · ${shortPath(contract.b_file)}`,
      severity,
      badges: driftCount > 0 ? [{ label: badgeLabel, tone: severity }] : [],
      filePath: contract.b_file,
      routeKey,
    });
    rawEdges.push({
      id: `contract:${feId}->${beId}:${contract.f_line}`,
      from: feId,
      to: beId,
      label: routeKey,
      severity,
      detail: `${contract.frontend_schema} -> ${backendModel} (${driftCount} issues)`,
    });
  }

  for (const edge of snapshot.api_edges) {
    if (edge.side !== "backend") continue;
    const routeKey = `${edge.method ?? "ANY"} ${edge.path_norm}`;
    if (!orphanKeys.has(routeKey)) continue;
    if (!matchesQuery(options.query, routeKey, edge.file)) continue;
    addNode({
      id: `be:${routeKey}`,
      kind: "backend",
      title: routeKey,
      subtitle: shortPath(edge.file),
      severity: "warning",
      badges: [{ label: "unused endpoint", tone: "warning" }],
      filePath: edge.file,
      routeKey,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}

export function buildHotspotsGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  const showTests = options.showTests === true;
  const diagCounts = countByFile(snapshot.diagnostics);
  const complexCounts = countByFile(snapshot.complexity);
  const dupCounts = new Map<string, number>();
  for (const dup of snapshot.duplicates) {
    dupCounts.set(dup.file_a, (dupCounts.get(dup.file_a) ?? 0) + 1);
    dupCounts.set(dup.file_b, (dupCounts.get(dup.file_b) ?? 0) + 1);
  }

  const limit = options.hotspotLimit ?? 25;
  const rawNodes: RawNode[] = [];
  for (const spot of snapshot.hotspots) {
    if (rawNodes.length >= limit) break;
    if (!showTests && isTestUnit(spot.unit)) continue;
    if (options.unit && spot.unit !== options.unit) continue;
    const lint = diagCounts.get(spot.path) ?? 0;
    const comp = complexCounts.get(spot.path) ?? 0;
    const dups = dupCounts.get(spot.path) ?? 0;
    if (options.issuesOnly && lint === 0 && comp === 0 && dups === 0) continue;
    if (!matchesQuery(options.query, spot.path, spot.unit)) continue;

    const badges: AtlasBadge[] = [{ label: `priority ${Math.round(spot.score)}`, tone: "warning" }];
    if (lint > 0) badges.push({ label: `${lint} lint`, tone: "warning" });
    if (comp > 0) badges.push({ label: `${comp} complex`, tone: "danger" });
    if (dups > 0) badges.push({ label: `${dups} clones`, tone: "warning" });

    const severity: AtlasSeverity = comp > 0 || spot.score >= 150 ? "danger" : "warning";
    rawNodes.push({
      id: spot.path,
      kind: "hotspot",
      title: shortPath(spot.path),
      subtitle: `${spot.commits} commits · ${spot.fan_in + spot.fan_out} connections`,
      severity,
      badges,
      unit: spot.unit,
      filePath: spot.path,
    });
  }

  const seen = new Set<string>();
  const rawEdges: AtlasGraphEdge[] = [];
  for (const edge of snapshot.module_edges) {
    const key = `${edge.src}->${edge.dst}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rawEdges.push({
      id: `hot:${key}`,
      from: edge.src,
      to: edge.dst,
      label: edge.lang,
      severity: "ok",
      detail: `${edge.src}:${edge.line} -> ${edge.dst}`,
    });
  }
  return layoutGraph(rawNodes, rawEdges);
}
