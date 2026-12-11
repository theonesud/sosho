import { isRealTypeDrift } from "../model/labels";
import type { AtlasSnapshot } from "../model/schema";
import { layoutGraph, layoutTreeGraph, type RawNode } from "./dagre";
import type { AtlasBadge, AtlasGraph, AtlasGraphEdge, AtlasSeverity } from "./types";

export interface LayoutOptions {
  readonly unit: string | null;
  readonly query: string;
}

const ROOT_ID = "root:sosho";
const TOOLS_ID = "group:tools";

function matchesQuery(query: string, ...parts: readonly string[]): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return parts.some((part) => part.toLowerCase().includes(needle));
}

function shortPath(path: string): string {
  const parts = path.split("/");
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function shortUnitTitle(unit: string): string {
  if (unit.endsWith(":tests")) return "tests";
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

function addCount(map: Map<string, number>, key: string | undefined, delta = 1): void {
  if (!key) return;
  map.set(key, (map.get(key) ?? 0) + delta);
}

function unitForFile(file: string, unitOf: ReadonlyMap<string, string>): string | undefined {
  return unitOf.get(file);
}

function sortUnitIds(ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => {
    const aTest = a.endsWith(":tests") || a.endsWith("/tests");
    const bTest = b.endsWith(":tests") || b.endsWith("/tests");
    if (aTest !== bTest) return aTest ? 1 : -1;
    return a.localeCompare(b);
  });
}

function buildUnitGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  const unitOf = new Map(snapshot.modules.map((m) => [m.path, m.unit]));

  const mismatchByUnit = new Map<string, number>();
  const hintByUnit = new Map<string, number>();
  const unusedByUnit = new Map<string, number>();
  const hotspotByUnit = new Map<string, number>();
  const cloneByUnit = new Map<string, number>();

  for (const row of snapshot.type_drift) {
    if (isRealTypeDrift(row.issue)) {
      addCount(mismatchByUnit, unitForFile(row.b_file, unitOf));
      addCount(mismatchByUnit, unitForFile(row.f_file, unitOf));
    } else {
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

  const nodeMap = new Map<string, RawNode>();
  const totalFiles = snapshot.units.reduce((sum, u) => sum + u.file_count, 0);
  const totalLoc = snapshot.units.reduce((sum, u) => sum + u.loc, 0);
  nodeMap.set(ROOT_ID, {
    id: ROOT_ID,
    kind: "group",
    title: "sosho",
    subtitle: `${totalFiles} files · ${totalLoc} lines`,
    severity: "ok",
    badges: [],
  });

  const matchingUnits = snapshot.units.filter((u) => matchesQuery(options.query, u.unit));
  for (const unit of matchingUnits) {
    const mismatches = mismatchByUnit.get(unit.unit) ?? 0;
    const hints = hintByUnit.get(unit.unit) ?? 0;
    const unused = unusedByUnit.get(unit.unit) ?? 0;
    const hotspots = hotspotByUnit.get(unit.unit) ?? 0;
    const clones = cloneByUnit.get(unit.unit) ?? 0;

    const hasDanger = mismatches > 0 || unit.god_count > 0 || unit.arch_violation_count > 0;
    const hasWarning =
      unused > 0 || hotspots > 0 || clones > 0 || unit.diagnostic_count > 0 || hints > 0;
    const severity: AtlasSeverity = hasDanger ? "danger" : hasWarning ? "warning" : "ok";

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

    nodeMap.set(unit.unit, {
      id: unit.unit,
      kind: "unit",
      title: shortUnitTitle(unit.unit),
      subtitle: `${unit.file_count} files · ${unit.loc} lines`,
      severity,
      badges,
      unit: unit.unit,
    });
  }

  const ensureParent = (id: string): void => {
    if (nodeMap.has(id)) return;
    if (id === TOOLS_ID) {
      nodeMap.set(TOOLS_ID, {
        id: TOOLS_ID,
        kind: "group",
        title: "tools",
        subtitle: "scripts and containers",
        severity: "ok",
        badges: [],
      });
      return;
    }
    nodeMap.set(id, {
      id,
      kind: "group",
      title: shortUnitTitle(id),
      subtitle: id,
      severity: "ok",
      badges: [],
    });
    const above = parentUnitOf(id);
    if (above !== id) ensureParent(above);
  };

  for (const unit of matchingUnits) {
    const parent = parentUnitOf(unit.unit);
    if (parent !== unit.unit) ensureParent(parent);
  }

  const orderedIds = sortUnitIds([...nodeMap.keys()].filter((id) => id !== ROOT_ID));
  const rootNode = nodeMap.get(ROOT_ID);
  const rawNodes: RawNode[] = rootNode ? [rootNode] : [];
  const treeEdges: AtlasGraphEdge[] = [];
  for (const id of orderedIds) {
    const node = nodeMap.get(id);
    if (!node) continue;
    rawNodes.push(node);
    const parent = parentUnitOf(id);
    if (nodeMap.has(parent)) {
      treeEdges.push({
        id: `tree:${parent}->${id}`,
        kind: "tree",
        from: parent,
        to: id,
        label: "",
        severity: "ok",
        detail: `${parent} / ${id}`,
      });
    }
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

  const depEdges: AtlasGraphEdge[] = [];
  for (const [key, count] of importPairs) {
    const [from = "", to = ""] = key.split("->");
    depEdges.push({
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
    else entry.hint += 1;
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
    depEdges.push({
      id: `api:${key}`,
      kind: "api",
      from,
      to,
      label: `${info.count} API calls`,
      severity,
      detail: `${from} calls ${to} (${info.count} contracts, ${info.real} mismatches)`,
    });
  }
  return layoutTreeGraph(rawNodes, treeEdges, depEdges);
}

function buildFileGraph(snapshot: AtlasSnapshot, unit: string, options: LayoutOptions): AtlasGraph {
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
    } else {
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
  const depEdges: AtlasGraphEdge[] = [];
  for (const edge of snapshot.module_edges) {
    const key = `${edge.src}->${edge.dst}`;
    if (seen.has(key)) continue;
    seen.add(key);
    depEdges.push({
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
    else entry.hint += 1;
    driftByRoute.set(routeKey, entry);
  }
  for (const c of snapshot.api_contracts) {
    const routeKey = `${c.method} ${c.path_norm}`;
    const drift = driftByRoute.get(routeKey);
    const severity: AtlasSeverity =
      drift && drift.real > 0 ? "danger" : drift && drift.hint > 0 ? "warning" : "ok";
    depEdges.push({
      id: `api:${c.f_file}->${c.b_file}:${c.f_line}`,
      kind: "api",
      from: c.f_file,
      to: c.b_file,
      label: routeKey,
      severity,
      detail: `${routeKey} (${c.frontend_schema} -> ${c.backend_model ?? "untyped"})`,
    });
  }
  return layoutGraph(rawNodes, depEdges);
}

export function buildUnifiedGraph(snapshot: AtlasSnapshot, options: LayoutOptions): AtlasGraph {
  return options.unit
    ? buildFileGraph(snapshot, options.unit, options)
    : buildUnitGraph(snapshot, options);
}
