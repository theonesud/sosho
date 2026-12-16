import type { AtlasGraph, AtlasIssueKey } from "../scene/types";
import {
  type BusinessGroupKey,
  categoryByKey,
  formatIssueForAgent,
  ISSUE_BUSINESS_META,
  issueKeysForCategory,
  type OverviewGroupKey,
  overviewByKey,
} from "./business-copy";
import { isBusinessOrphanEndpoint, isRealTypeDrift, issueLabel } from "./labels";
import type { AtlasSnapshot } from "./schema";
import {
  areaLabel,
  connGroupKey,
  findEdgeId,
  type IssueStory,
  type IssueStoryItem,
  type IssueVisual,
  makeItem,
  type RawEntry,
} from "./tour-types";

export type { IssueStory, IssueStoryItem, IssueVisual };

const EMPTY_TITLES: ReadonlyMap<string, string> = new Map();
const MAX_STOPS_PER_CATEGORY = 10;

function folderBucket(filePath: string): string {
  const parts = filePath.split("/").filter(Boolean);
  if (parts.length >= 3) return `${parts[0]}/${parts[1]}`;
  if (parts.length === 2) return parts[0] ?? filePath;
  return filePath;
}

function appendUserRiskEntries(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph | null,
  titles: ReadonlyMap<string, string>,
  entries: RawEntry[],
): void {
  const seenBroken = new Set<string>();
  for (const d of snapshot.api_drift) {
    if (d.issue !== "broken_call") continue;
    const dedupe = `${d.file}:${d.method ?? "ANY"}:${d.path_norm}`;
    if (seenBroken.has(dedupe)) continue;
    seenBroken.add(dedupe);
    const area = areaLabel(d.file, titles);
    const bucket = folderBucket(d.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Broken action in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `The ${area} area calls a server action that does not exist.`,
      nodeIds: [d.file],
      edgeId: null,
      frameKind: "file",
      impact: 950,
      item: makeItem({
        id: `broken_call:${dedupe}`,
        issueKey: "broken_call",
        severity: "danger",
        visual: {
          kind: "broken_link",
          left: area,
          right: `${d.method ?? "ANY"} ${d.path_norm}`,
          tag: "Missing service",
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "broken_call",
          severity: "Error",
          locations: [`${d.file}:${d.line}`],
          detail: `${d.method ?? "ANY"} ${d.path_norm}`,
        }),
      }),
    });
  }

  const seenType = new Set<string>();
  for (const t of snapshot.type_drift) {
    if (!isRealTypeDrift(t.issue)) continue;
    const key = `${t.b_file}->${t.f_file}:${t.field}:${t.detail}`;
    if (seenType.has(key)) continue;
    seenType.add(key);
    const feArea = areaLabel(t.f_file, titles);
    const beArea = areaLabel(t.b_file, titles);
    const feBucket = folderBucket(t.f_file);
    const beBucket = folderBucket(t.b_file);
    entries.push({
      groupKey: connGroupKey(feBucket, beBucket),
      singleTitle: `Data mismatch: ${feArea} and ${beArea}`,
      areaTitle: `${feBucket} & ${beBucket}`,
      whatIsWrong: `The ${feArea} screen and ${beArea} service disagree on required data fields.`,
      nodeIds: [t.f_file, t.b_file],
      edgeId: findEdgeId(graph, "api_drift", t.f_file, t.b_file),
      frameKind: "connection",
      impact: 900,
      item: makeItem({
        id: `type_drift:${key}`,
        issueKey: "type_drift",
        severity: "danger",
        visual: {
          kind: "mismatch",
          leftLabel: feArea,
          leftValue: t.field,
          rightLabel: beArea,
          rightValue: t.detail || issueLabel(t.issue),
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "type_drift",
          title: issueLabel(t.issue),
          severity: "Error",
          locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
          detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
        }),
      }),
    });
  }

  const seenSecret = new Set<string>();
  for (const e of snapshot.env_drift) {
    if (e.issue !== "public_secret") continue;
    const dedupe = `${e.file}:${e.name}`;
    if (seenSecret.has(dedupe)) continue;
    seenSecret.add(dedupe);
    const area = areaLabel(e.file, titles);
    const bucket = folderBucket(e.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Exposed secret in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `The ${area} area exposes a private secret setting to browser code.`,
      nodeIds: [e.file],
      edgeId: null,
      frameKind: "file",
      impact: 1000,
      item: makeItem({
        id: `public_secret:${dedupe}`,
        issueKey: "public_secret",
        severity: "danger",
        visual: { kind: "secret", keyName: e.name, target: "Browser (Public)" },
        agentPrompt: formatIssueForAgent({
          issueKey: "public_secret",
          severity: "Error",
          locations: [`${e.file}:${e.line}`],
          detail: e.name,
        }),
      }),
    });
  }

  for (const s of snapshot.security_issues) {
    const area = areaLabel(s.file, titles);
    const bucket = folderBucket(s.file);
    const tone = s.severity === "danger" ? "danger" : "warning";
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `${issueLabel(s.rule)} in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} has a ${issueLabel(s.rule).toLowerCase()} (${s.detail}).`,
      nodeIds: [s.file],
      edgeId: null,
      frameKind: "file",
      impact: tone === "danger" ? 980 : 620,
      item: makeItem({
        id: `sec:${s.rule}:${s.file}:${s.line}`,
        issueKey: "security_issues",
        severity: tone,
        visual: { kind: "status", item: s.detail, badge: issueLabel(s.rule), tone },
        agentPrompt: formatIssueForAgent({
          issueKey: "security_issues",
          title: issueLabel(s.rule),
          severity: tone === "danger" ? "Error" : "Warning",
          locations: [`${s.file}:${s.line}`],
          detail: s.detail,
        }),
      }),
    });
  }

  for (const pe of snapshot.prod_errors) {
    const area = areaLabel(pe.file, titles);
    const bucket = folderBucket(pe.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Live error in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} reported ${pe.count} production errors: ${pe.message}.`,
      nodeIds: [pe.file],
      edgeId: null,
      frameKind: "file",
      impact: 990 + Math.min(100, pe.count),
      item: makeItem({
        id: `prod:${pe.source}:${pe.file}:${pe.line}:${pe.message}`,
        issueKey: "prod_errors",
        severity: "danger",
        visual: {
          kind: "stats",
          stats: [
            { label: "Source", value: pe.source },
            { label: "Errors", value: `${pe.count}`, risky: true },
          ],
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "prod_errors",
          severity: "Error",
          locations: [`${pe.file}:${pe.line}`],
          detail: `${pe.count}x: ${pe.message}`,
        }),
      }),
    });
  }
}

function appendStructureEntries(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph | null,
  titles: ReadonlyMap<string, string>,
  entries: RawEntry[],
): void {
  const seenArch = new Set<string>();
  for (const a of snapshot.arch_violations) {
    const key = `${a.src}->${a.dst}:${a.rule}`;
    if (seenArch.has(key)) continue;
    seenArch.add(key);
    const srcArea = areaLabel(a.src, titles);
    const dstArea = areaLabel(a.dst, titles);
    const srcBucket = folderBucket(a.src);
    const dstBucket = folderBucket(a.dst);
    entries.push({
      groupKey: connGroupKey(srcBucket, dstBucket),
      singleTitle: `Layer breach: ${srcArea} to ${dstArea}`,
      areaTitle: `${srcBucket} & ${dstBucket}`,
      whatIsWrong: `${srcArea} reaches directly into ${dstArea} across a forbidden boundary.`,
      nodeIds: [a.src, a.dst],
      edgeId: findEdgeId(graph, "violation", a.src, a.dst),
      frameKind: "connection",
      impact: 800,
      item: makeItem({
        id: `arch:${key}`,
        issueKey: "arch_violations",
        severity: "danger",
        visual: { kind: "broken_link", left: srcArea, right: dstArea, tag: issueLabel(a.rule) },
        agentPrompt: formatIssueForAgent({
          issueKey: "arch_violations",
          title: issueLabel(a.rule),
          severity: "Error",
          locations: [`${a.src}:${a.line}`, a.dst],
          detail: a.detail,
        }),
      }),
    });
  }

  const nodeSet = graph ? new Set(graph.nodes.map((n) => n.id)) : null;
  for (let i = 0; i < snapshot.cycles.length; i += 1) {
    const cy = snapshot.cycles[i];
    if (!cy) continue;
    const parts = cy.cycle
      .split(/\s*(?:->|→|,)\s*/)
      .map((p) => p.trim())
      .filter((p) => p && (!nodeSet || nodeSet.has(p)));
    const uniqueParts = [...new Set(parts)];
    if (uniqueParts.length === 0) continue;
    const first = areaLabel(uniqueParts[0] ?? "", titles);
    const edgeId =
      uniqueParts.length >= 2
        ? findEdgeId(graph, "cycle", uniqueParts[0] ?? "", uniqueParts[1] ?? "")
        : null;
    entries.push({
      groupKey: `cycle:${[...uniqueParts].sort().join(",")}`,
      singleTitle: `Circular loop around ${first}`,
      areaTitle: `Circular loop around ${first}`,
      whatIsWrong: `${uniqueParts.length} modules around ${first} depend on each other in a loop.`,
      nodeIds: uniqueParts,
      edgeId,
      frameKind: "connection",
      impact: 750 + cy.length * 10,
      item: makeItem({
        id: `cycle:${i}:${cy.cycle}`,
        issueKey: "cycles",
        severity: "danger",
        visual: { kind: "loop", steps: uniqueParts.map((p) => areaLabel(p, titles)) },
        agentPrompt: formatIssueForAgent({
          issueKey: "cycles",
          severity: "Error",
          locations: uniqueParts,
          detail: cy.cycle,
        }),
      }),
    });
  }
}

function appendCoreAndWasteEntries(
  snapshot: AtlasSnapshot,
  titles: ReadonlyMap<string, string>,
  entries: RawEntry[],
): void {
  for (const mod of snapshot.modules) {
    if (!mod.god) continue;
    const area = areaLabel(mod.path, titles);
    const bucket = folderBucket(mod.path);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Oversized core in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} has grown too large and carries too many connections across the app.`,
      nodeIds: [mod.path],
      edgeId: null,
      frameKind: "file",
      impact: 700 + mod.loc,
      item: makeItem({
        id: `god:${mod.path}`,
        issueKey: "god_modules",
        severity: "danger",
        visual: {
          kind: "stats",
          stats: [
            { label: "Size", value: `${mod.loc}`, risky: true },
            { label: "Inbound", value: `${mod.fan_in}`, risky: mod.fan_in > 8 },
            { label: "Outbound", value: `${mod.fan_out}`, risky: mod.fan_out > 8 },
          ],
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "god_modules",
          severity: "Error",
          locations: [mod.path],
          detail: `Oversized file (${mod.loc} lines, fan-in ${mod.fan_in}, fan-out ${mod.fan_out})`,
        }),
      }),
    });
  }

  const sortedSpots = [...snapshot.hotspots].sort((a, b) => b.score - a.score).slice(0, 10);
  for (const h of sortedSpots) {
    const area = areaLabel(h.path, titles);
    const bucket = folderBucket(h.path);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Fragile hotspot in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} changes often and has low automated test coverage.`,
      nodeIds: [h.path],
      edgeId: null,
      frameKind: "file",
      impact: 600 + Math.round(h.score),
      item: makeItem({
        id: `hotspot:${h.path}`,
        issueKey: "hotspots",
        severity: "warning",
        visual: {
          kind: "stats",
          stats: [
            { label: "Edits", value: `${h.commits}`, risky: true },
            { label: "Links", value: `${h.fan_in + h.fan_out}` },
            { label: "Tests", value: `${h.cov_hits}`, risky: h.cov_hits === 0 },
          ],
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "hotspots",
          severity: "Warning",
          locations: [h.path],
          detail: `Score ${Math.round(h.score)}, ${h.commits} commits, ${h.cov_hits} coverage hits`,
        }),
      }),
    });
  }

  for (const d of snapshot.duplicates) {
    const aArea = areaLabel(d.file_a, titles);
    const bArea = areaLabel(d.file_b, titles);
    const aBucket = folderBucket(d.file_a);
    const bBucket = folderBucket(d.file_b);
    const sameFile = d.file_a === d.file_b;
    const sameBucket = aBucket === bBucket;
    entries.push({
      groupKey: sameBucket ? `area:${aBucket}` : connGroupKey(aBucket, bBucket),
      singleTitle: `Copied logic: ${aArea} and ${bArea}`,
      areaTitle: sameBucket ? aBucket : `${aBucket} & ${bBucket}`,
      whatIsWrong: `${aArea} and ${bArea} repeat the same logic block.`,
      nodeIds: sameFile ? [d.file_a] : [d.file_a, d.file_b],
      edgeId: `dup:${d.clone_id}`,
      frameKind: sameFile ? "file" : "connection",
      impact: 500 + d.lines,
      item: makeItem({
        id: `dup:${d.clone_id}`,
        issueKey: "duplicates",
        severity: "warning",
        visual: {
          kind: "pair",
          left: aArea,
          right: bArea,
          badge: `${d.lines} lines`,
          symbol: "≡",
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "duplicates",
          severity: "Warning",
          locations: [`${d.file_a}:${d.start_a}-${d.end_a}`, `${d.file_b}:${d.start_b}-${d.end_b}`],
          detail: `${d.lines} duplicated lines`,
        }),
      }),
    });
  }

  const seenOrphan = new Set<string>();
  for (const d of snapshot.api_drift) {
    if (d.issue !== "orphan_endpoint" || !isBusinessOrphanEndpoint(d.path_norm)) continue;
    const dedupe = `${d.file}:${d.method ?? "ANY"}:${d.path_norm}`;
    if (seenOrphan.has(dedupe)) continue;
    seenOrphan.add(dedupe);
    const area = areaLabel(d.file, titles);
    const bucket = folderBucket(d.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `Unused endpoint in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} exposes a server route that no screen calls.`,
      nodeIds: [d.file],
      edgeId: null,
      frameKind: "file",
      impact: 450,
      item: makeItem({
        id: `orphan:${dedupe}`,
        issueKey: "orphan_endpoint",
        severity: "warning",
        visual: {
          kind: "status",
          item: `${d.method ?? "ANY"} ${d.path_norm}`,
          badge: "0 callers",
          tone: "warning",
        },
        agentPrompt: formatIssueForAgent({
          issueKey: "orphan_endpoint",
          severity: "Warning",
          locations: [`${d.file}:${d.line}`],
          detail: `${d.method ?? "ANY"} ${d.path_norm}`,
        }),
      }),
    });
  }

  for (const p of snapshot.perf_issues) {
    const area = areaLabel(p.file, titles);
    const bucket = folderBucket(p.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `${issueLabel(p.rule)} in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} has a performance or size issue: ${p.detail}.`,
      nodeIds: [p.file],
      edgeId: null,
      frameKind: "file",
      impact: 480,
      item: makeItem({
        id: `perf:${p.rule}:${p.file}:${p.line}`,
        issueKey: "perf_issues",
        severity: "warning",
        visual: { kind: "status", item: p.detail, badge: issueLabel(p.rule), tone: "warning" },
        agentPrompt: formatIssueForAgent({
          issueKey: "perf_issues",
          title: issueLabel(p.rule),
          severity: "Warning",
          locations: [`${p.file}:${p.line}`],
          detail: p.detail,
        }),
      }),
    });
  }

  for (const a of snapshot.a11y_issues) {
    const area = areaLabel(a.file, titles);
    const bucket = folderBucket(a.file);
    entries.push({
      groupKey: `area:${bucket}`,
      singleTitle: `${issueLabel(a.rule)} in ${area}`,
      areaTitle: bucket,
      whatIsWrong: `${area} has an accessibility gap: ${a.detail}.`,
      nodeIds: [a.file],
      edgeId: null,
      frameKind: "file",
      impact: 420,
      item: makeItem({
        id: `a11y:${a.rule}:${a.file}:${a.line}`,
        issueKey: "a11y_issues",
        severity: "warning",
        visual: { kind: "status", item: a.detail, badge: issueLabel(a.rule), tone: "warning" },
        agentPrompt: formatIssueForAgent({
          issueKey: "a11y_issues",
          title: issueLabel(a.rule),
          severity: "Warning",
          locations: [`${a.file}:${a.line}`],
          detail: a.detail,
        }),
      }),
    });
  }
}

function collectRawEntries(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph | null,
  titles: ReadonlyMap<string, string>,
): RawEntry[] {
  const entries: RawEntry[] = [];
  appendUserRiskEntries(snapshot, graph, titles, entries);
  appendStructureEntries(snapshot, graph, titles, entries);
  appendCoreAndWasteEntries(snapshot, titles, entries);

  const mappedPaths = new Set(snapshot.modules.map((m) => m.path));
  if (graph) {
    for (const node of graph.nodes) mappedPaths.add(node.id);
  }
  return entries.map((entry) => {
    if (entry.nodeIds.length === 0 || entry.nodeIds.some((id) => mappedPaths.has(id))) {
      return entry;
    }
    const label = `Off-map ${ISSUE_BUSINESS_META[entry.item.issueKey].label.toLowerCase()}`;
    return {
      ...entry,
      groupKey: `offmap:${entry.item.issueKey}`,
      singleTitle: label,
      areaTitle: label,
    };
  });
}

function compareEntries(a: RawEntry, b: RawEntry): number {
  const aSev = a.item.severity === "danger" ? 0 : 1;
  const bSev = b.item.severity === "danger" ? 0 : 1;
  if (aSev !== bSev) return aSev - bSev;
  if (a.impact !== b.impact) return b.impact - a.impact;
  return a.item.id.localeCompare(b.item.id);
}

function groupEntries(entries: readonly RawEntry[]): IssueStory[] {
  const groups = new Map<string, RawEntry[]>();
  for (const entry of entries) {
    const key = `${entry.item.categoryKey}:${entry.groupKey}`;
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }

  const ranked: {
    readonly story: IssueStory;
    readonly maxImpact: number;
    readonly sumImpact: number;
  }[] = [];

  for (const [key, rawList] of groups) {
    const list = [...rawList].sort(compareEntries);
    const first = list[0];
    if (!first) continue;
    const items = list.map((e) => e.item);
    const meta = ISSUE_BUSINESS_META[first.item.issueKey];
    const nodeIds = [...new Set(list.flatMap((e) => e.nodeIds))];
    const edgeId = list.find((e) => e.edgeId !== null)?.edgeId ?? null;
    const frameKind = list.some((e) => e.frameKind === "connection")
      ? "connection"
      : nodeIds.length > 1 || list.some((e) => e.frameKind === "folder")
        ? "folder"
        : list.some((e) => e.frameKind === "file")
          ? "file"
          : "symbol";
    const severity = items.some((i) => i.severity === "danger") ? "danger" : "warning";
    let maxImpact = 0;
    let sumImpact = 0;
    for (const e of list) {
      if (e.impact > maxImpact) maxImpact = e.impact;
      sumImpact += e.impact;
    }
    ranked.push({
      maxImpact,
      sumImpact,
      story: {
        id: key,
        issueKey: first.item.issueKey,
        categoryKey: first.item.categoryKey,
        categoryLabel: categoryByKey(first.item.categoryKey).title,
        severity,
        title: list.length === 1 ? first.singleTitle : first.areaTitle,
        whatIsWrong: first.whatIsWrong,
        whyItMatters: meta.whyItMatters,
        shortFix: first.item.shortFix,
        visual: first.item.visual,
        items,
        nodeIds,
        edgeId,
        frameKind,
        agentPrompt: items.map((i) => i.agentPrompt).join("\n\n"),
      },
    });
  }

  ranked.sort((a, b) => {
    const aSev = a.story.severity === "danger" ? 0 : 1;
    const bSev = b.story.severity === "danger" ? 0 : 1;
    if (aSev !== bSev) return aSev - bSev;
    if (a.sumImpact !== b.sumImpact) return b.sumImpact - a.sumImpact;
    if (a.maxImpact !== b.maxImpact) return b.maxImpact - a.maxImpact;
    return a.story.title.localeCompare(b.story.title);
  });

  const perCategory = new Map<BusinessGroupKey, number>();
  const capped: IssueStory[] = [];
  for (const r of ranked) {
    const count = perCategory.get(r.story.categoryKey) ?? 0;
    if (count >= MAX_STOPS_PER_CATEGORY) continue;
    perCategory.set(r.story.categoryKey, count + 1);
    capped.push(r.story);
  }
  return capped;
}

export function buildIssueStories(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph,
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): readonly IssueStory[] {
  const titles = new Map(graph.nodes.map((n) => [n.id, n.title]));
  const hasFilter = activeIssues.size > 0 && !activeIssues.has("all_issues");
  const needle = query.trim().toLowerCase();
  const filtered = collectRawEntries(snapshot, graph, titles).filter((entry) => {
    if (hasFilter && !activeIssues.has(entry.item.issueKey)) return false;
    if (!needle) return true;
    return (
      entry.singleTitle.toLowerCase().includes(needle) ||
      entry.whatIsWrong.toLowerCase().includes(needle) ||
      entry.item.label.toLowerCase().includes(needle) ||
      entry.item.agentPrompt.toLowerCase().includes(needle) ||
      entry.nodeIds.some((id) => id.toLowerCase().includes(needle))
    );
  });
  return groupEntries(filtered);
}

export function countTourStopsByCategory(
  snapshot: AtlasSnapshot,
): Readonly<Record<BusinessGroupKey, number>> {
  const counts: Record<BusinessGroupKey, number> = {
    live_risk: 0,
    tangled: 0,
    fragile_core: 0,
    waste: 0,
  };
  for (const story of groupEntries(collectRawEntries(snapshot, null, EMPTY_TITLES))) {
    counts[story.categoryKey] += 1;
  }
  return counts;
}

export function countOverviewIssues(
  snapshot: AtlasSnapshot,
): Readonly<Record<OverviewGroupKey, number>> {
  const nonSecretEnv = snapshot.env_drift.filter((e) => e.issue !== "public_secret").length;
  return {
    complexity: snapshot.complexity.length,
    untested: snapshot.untested.length,
    unused_code: snapshot.dead_symbols.length + snapshot.test_only.length,
    outdated: snapshot.config_drift.length + nonSecretEnv + snapshot.doc_drift.length,
  };
}

export function countTourSeverities(snapshot: AtlasSnapshot): {
  readonly errors: number;
  readonly warnings: number;
} {
  let errors = 0;
  let warnings = 0;
  for (const story of groupEntries(collectRawEntries(snapshot, null, EMPTY_TITLES))) {
    if (story.severity === "danger") errors += 1;
    else warnings += 1;
  }
  return { errors, warnings };
}

function collectOverviewPromptBlocks(snapshot: AtlasSnapshot, key: OverviewGroupKey): string[] {
  const blocks: string[] = [];
  if (key === "complexity") {
    for (const c of snapshot.complexity) {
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
    return blocks;
  }
  if (key === "untested") {
    for (const u of snapshot.untested) {
      blocks.push(
        formatIssueForAgent({
          issueKey: "untested",
          severity: "Warning",
          locations: [`${u.file}:${u.line}`],
          detail: `${u.kind} ${u.name}`,
        }),
      );
    }
    return blocks;
  }
  if (key === "unused_code") {
    for (const s of snapshot.dead_symbols) {
      blocks.push(
        formatIssueForAgent({
          issueKey: "unused_code",
          severity: "Warning",
          locations: [`${s.file}:${s.line}`],
          detail: `${s.kind} ${s.name}`,
        }),
      );
    }
    for (const t of snapshot.test_only) {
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
  for (const c of snapshot.config_drift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "config_drift",
        severity: "Warning",
        locations: [`${c.source}:${c.line}`],
        detail: `${c.kind} -> ${c.target}`,
      }),
    );
  }
  for (const e of snapshot.env_drift) {
    if (e.issue === "public_secret") continue;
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
  for (const d of snapshot.doc_drift) {
    blocks.push(
      formatIssueForAgent({
        issueKey: "doc_drift",
        severity: "Warning",
        locations: [`${d.doc}:${d.line}`],
        detail: `${d.kind} -> ${d.target}`,
      }),
    );
  }
  return blocks;
}

export function formatTourPromptForAgent(
  snapshot: AtlasSnapshot,
  activeCategory: BusinessGroupKey | null,
  activeOverview: OverviewGroupKey | null = null,
  repo?: { readonly name: string; readonly path: string; readonly graphPath: string } | null,
): string {
  const header = activeCategory
    ? `# Atlas Fix Brief: ${categoryByKey(activeCategory).title}`
    : activeOverview
      ? `# Atlas Fix Brief: ${overviewByKey(activeOverview).title}`
      : "# Atlas Fix Brief: All Issues";

  const metaLines: string[] = [];
  if (repo) {
    metaLines.push(`Repository: ${repo.name} (${repo.path})`);
    metaLines.push(`Snapshot: ${repo.graphPath}`);
  }
  metaLines.push("Fix each issue below in order and run verification checks after each fix.");

  const blocks: string[] = [];
  if (activeOverview) {
    blocks.push(...collectOverviewPromptBlocks(snapshot, activeOverview));
  } else {
    const keys = activeCategory ? issueKeysForCategory(activeCategory) : null;
    const stories = groupEntries(
      collectRawEntries(snapshot, null, EMPTY_TITLES).filter(
        (e) => !keys || keys.has(e.item.issueKey),
      ),
    );
    blocks.push(...stories.map((s) => s.agentPrompt));
    if (!activeCategory) {
      for (const ovKey of ["complexity", "untested", "unused_code", "outdated"] as const) {
        blocks.push(...collectOverviewPromptBlocks(snapshot, ovKey));
      }
    }
  }

  if (blocks.length === 0) return `${header}\n\nNo issues found.`;
  return `${header}\n\n${metaLines.join("\n")}\n\n${blocks.join("\n\n")}`;
}
