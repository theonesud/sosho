import type { AtlasGraph, AtlasIssueKey } from "../scene/types";
import { formatIssueForAgent, ISSUE_BUSINESS_META, type RealIssueKey } from "./business-copy";
import { isBusinessOrphanEndpoint, isRealTypeDrift, issueLabel } from "./labels";
import type { AtlasSnapshot } from "./schema";

export interface IssueStory {
  readonly id: string;
  readonly issueKey: RealIssueKey;
  readonly categoryLabel: string;
  readonly severity: "danger" | "warning";
  readonly title: string;
  readonly whatIsWrong: string;
  readonly whyItMatters: string;
  readonly nodeIds: readonly string[];
  readonly edgeId: string | null;
  readonly frameKind: "connection" | "file" | "symbol";
  readonly agentPrompt: string;
}

function areaLabel(pathOrId: string, titles: ReadonlyMap<string, string>): string {
  const direct = titles.get(pathOrId);
  if (direct) return direct;
  const parts = pathOrId.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? pathOrId;
}

function includesNeedle(needle: string, story: IssueStory): boolean {
  if (!needle) return true;
  return (
    story.title.toLowerCase().includes(needle) ||
    story.whatIsWrong.toLowerCase().includes(needle) ||
    story.categoryLabel.toLowerCase().includes(needle) ||
    story.agentPrompt.toLowerCase().includes(needle) ||
    story.nodeIds.some((id) => id.toLowerCase().includes(needle))
  );
}

function findEdgeId(
  graph: AtlasGraph,
  kind: AtlasGraph["depEdges"][number]["kind"],
  a: string,
  b: string,
): string | null {
  for (const e of graph.depEdges) {
    if (e.kind !== kind) continue;
    if ((e.from === a && e.to === b) || (e.from === b && e.to === a)) return e.id;
  }
  for (const e of graph.depEdges) {
    if (e.kind !== kind) continue;
    if ((e.from.includes(a) && e.to.includes(b)) || (e.from.includes(b) && e.to.includes(a))) {
      return e.id;
    }
  }
  return null;
}

function makeStory(input: Omit<IssueStory, "categoryLabel" | "whyItMatters">): IssueStory {
  const meta = ISSUE_BUSINESS_META[input.issueKey];
  return {
    ...input,
    categoryLabel: meta.label,
    whyItMatters: meta.whyItMatters,
  };
}
function appendUserRiskStories(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph,
  titles: ReadonlyMap<string, string>,
  stories: IssueStory[],
): void {
  for (const d of snapshot.api_drift) {
    if (d.issue !== "broken_call") continue;
    const area = areaLabel(d.file, titles);
    stories.push(
      makeStory({
        id: `broken_call:${d.file}:${d.line}:${d.path_norm}`,
        issueKey: "broken_call",
        severity: "danger",
        title: `Broken action in ${area}`,
        whatIsWrong: `The ${area} area calls a server action that does not exist.`,
        nodeIds: [d.file],
        edgeId: null,
        frameKind: "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "broken_call",
          severity: "Error",
          locations: [`${d.file}:${d.line}`],
          detail: `${d.method ?? "ANY"} ${d.path_norm}`,
        }),
      }),
    );
  }

  const seenType = new Set<string>();
  for (const t of snapshot.type_drift) {
    if (!isRealTypeDrift(t.issue)) continue;
    const key = `${t.method ?? "ANY"}:${t.path_norm}:${t.f_file}->${t.b_file}`;
    if (seenType.has(key)) continue;
    seenType.add(key);
    const feArea = areaLabel(t.f_file, titles);
    const beArea = areaLabel(t.b_file, titles);
    const edgeId = findEdgeId(graph, "api_drift", t.f_file, t.b_file);
    stories.push(
      makeStory({
        id: `type_drift:${key}`,
        issueKey: "type_drift",
        severity: "danger",
        title: `Data mismatch: ${feArea} and ${beArea}`,
        whatIsWrong: `The ${feArea} screen and ${beArea} service disagree on required data fields.`,
        nodeIds: [t.f_file, t.b_file],
        edgeId,
        frameKind: "connection",
        agentPrompt: formatIssueForAgent({
          issueKey: "type_drift",
          title: issueLabel(t.issue),
          severity: "Error",
          locations: [`${t.b_file}:${t.b_line}`, `${t.f_file}:${t.f_line}`],
          detail: `${t.method ?? "ANY"} ${t.path_norm} · ${t.field} (${t.detail})`,
        }),
      }),
    );
  }

  for (const e of snapshot.env_drift) {
    if (e.issue !== "public_secret") continue;
    const area = areaLabel(e.file, titles);
    stories.push(
      makeStory({
        id: `public_secret:${e.file}:${e.line}:${e.name}`,
        issueKey: "public_secret",
        severity: "danger",
        title: `Exposed secret in ${area}`,
        whatIsWrong: `The ${area} area exposes a private secret setting to browser code.`,
        nodeIds: [e.file],
        edgeId: null,
        frameKind: "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "public_secret",
          severity: "Error",
          locations: [`${e.file}:${e.line}`],
          detail: e.name,
        }),
      }),
    );
  }
}

function appendStructureStories(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph,
  titles: ReadonlyMap<string, string>,
  stories: IssueStory[],
): void {
  const seenArch = new Set<string>();
  for (const a of snapshot.arch_violations) {
    const key = `${a.src}->${a.dst}:${a.rule}`;
    if (seenArch.has(key)) continue;
    seenArch.add(key);
    const srcArea = areaLabel(a.src, titles);
    const dstArea = areaLabel(a.dst, titles);
    stories.push(
      makeStory({
        id: `arch:${key}`,
        issueKey: "arch_violations",
        severity: "danger",
        title: `Layer breach: ${srcArea} to ${dstArea}`,
        whatIsWrong: `${srcArea} reaches directly into ${dstArea} across a forbidden boundary.`,
        nodeIds: [a.src, a.dst],
        edgeId: findEdgeId(graph, "violation", a.src, a.dst),
        frameKind: "connection",
        agentPrompt: formatIssueForAgent({
          issueKey: "arch_violations",
          title: issueLabel(a.rule),
          severity: "Error",
          locations: [`${a.src}:${a.line}`, a.dst],
          detail: a.detail,
        }),
      }),
    );
  }
  const nodeSet = new Set(graph.nodes.map((n) => n.id));
  for (let i = 0; i < snapshot.cycles.length; i += 1) {
    const cy = snapshot.cycles[i];
    if (!cy) continue;
    const parts = cy.cycle
      .split(/\s*(?:->|→|,)\s*/)
      .map((p) => p.trim())
      .filter((p) => p && nodeSet.has(p));
    const uniqueParts = [...new Set(parts)];
    if (uniqueParts.length === 0) continue;
    const first = areaLabel(uniqueParts[0] ?? "", titles);
    const edgeId =
      uniqueParts.length >= 2
        ? findEdgeId(graph, "cycle", uniqueParts[0] ?? "", uniqueParts[1] ?? "")
        : null;
    stories.push(
      makeStory({
        id: `cycle:${i}:${cy.cycle}`,
        issueKey: "cycles",
        severity: "danger",
        title: `Circular loop around ${first}`,
        whatIsWrong: `${uniqueParts.length} modules around ${first} depend on each other in a loop.`,
        nodeIds: uniqueParts,
        edgeId,
        frameKind: "connection",
        agentPrompt: formatIssueForAgent({
          issueKey: "cycles",
          severity: "Error",
          locations: uniqueParts,
          detail: cy.cycle,
        }),
      }),
    );
  }
}

function appendCoreAndWasteStories(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph,
  titles: ReadonlyMap<string, string>,
  stories: IssueStory[],
): void {
  for (const mod of snapshot.modules) {
    if (!mod.god) continue;
    const area = areaLabel(mod.path, titles);
    stories.push(
      makeStory({
        id: `god:${mod.path}`,
        issueKey: "god_modules",
        severity: "danger",
        title: `Oversized core in ${area}`,
        whatIsWrong: `${area} has grown too large and carries too many connections across the app.`,
        nodeIds: [mod.path],
        edgeId: null,
        frameKind: "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "god_modules",
          severity: "Error",
          locations: [mod.path],
          detail: `Oversized file (${mod.loc} lines, fan-in ${mod.fan_in}, fan-out ${mod.fan_out})`,
        }),
      }),
    );
  }

  const sortedSpots = [...snapshot.hotspots].sort((a, b) => b.score - a.score);
  for (const h of sortedSpots) {
    const area = areaLabel(h.path, titles);
    stories.push(
      makeStory({
        id: `hotspot:${h.path}`,
        issueKey: "hotspots",
        severity: "warning",
        title: `Fragile hotspot in ${area}`,
        whatIsWrong: `${area} changes often and has low automated test coverage.`,
        nodeIds: [h.path],
        edgeId: null,
        frameKind: "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "hotspots",
          severity: "Warning",
          locations: [h.path],
          detail: `Score ${Math.round(h.score)}, ${h.commits} commits, ${h.cov_hits} coverage hits`,
        }),
      }),
    );
  }
  for (const d of snapshot.duplicates) {
    const aArea = areaLabel(d.file_a, titles);
    const bArea = areaLabel(d.file_b, titles);
    stories.push(
      makeStory({
        id: `dup:${d.clone_id}`,
        issueKey: "duplicates",
        severity: "warning",
        title: `Copied logic: ${aArea} and ${bArea}`,
        whatIsWrong: `${aArea} and ${bArea} repeat the same logic block.`,
        nodeIds: d.file_a === d.file_b ? [d.file_a] : [d.file_a, d.file_b],
        edgeId: `dup:${d.clone_id}`,
        frameKind: d.file_a === d.file_b ? "file" : "connection",
        agentPrompt: formatIssueForAgent({
          issueKey: "duplicates",
          severity: "Warning",
          locations: [`${d.file_a}:${d.start_a}-${d.end_a}`, `${d.file_b}:${d.start_b}-${d.end_b}`],
          detail: `${d.lines} duplicated lines`,
        }),
      }),
    );
  }

  for (const d of snapshot.api_drift) {
    if (d.issue !== "orphan_endpoint" || !isBusinessOrphanEndpoint(d.path_norm)) continue;
    const area = areaLabel(d.file, titles);
    stories.push(
      makeStory({
        id: `orphan:${d.file}:${d.line}:${d.path_norm}`,
        issueKey: "orphan_endpoint",
        severity: "warning",
        title: `Unused endpoint in ${area}`,
        whatIsWrong: `${area} exposes a server route that no screen calls.`,
        nodeIds: [d.file],
        edgeId: null,
        frameKind: "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "orphan_endpoint",
          severity: "Warning",
          locations: [`${d.file}:${d.line}`],
          detail: `${d.method ?? "ANY"} ${d.path_norm}`,
        }),
      }),
    );
  }

  const nodeSet = new Set(graph.nodes.map((n) => n.id));
  for (const s of snapshot.dead_symbols) {
    const symId = `sym:${s.file}:${s.line}:${s.name}`;
    const hasSym = nodeSet.has(symId);
    const area = areaLabel(s.file, titles);
    stories.push(
      makeStory({
        id: `dead:${symId}`,
        issueKey: "unused_code",
        severity: "warning",
        title: `Unused ${s.name} in ${area}`,
        whatIsWrong: `${s.name} in ${area} is never used anywhere in the product.`,
        nodeIds: [hasSym ? symId : s.file],
        edgeId: null,
        frameKind: hasSym ? "symbol" : "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "unused_code",
          severity: "Warning",
          locations: [`${s.file}:${s.line}`],
          detail: `${s.kind} ${s.name}`,
        }),
      }),
    );
  }

  for (const t of snapshot.test_only) {
    const symId = `sym:${t.file}:${t.line}:${t.name}`;
    const hasSym = nodeSet.has(symId);
    const area = areaLabel(t.file, titles);
    stories.push(
      makeStory({
        id: `test_only:${symId}`,
        issueKey: "unused_code",
        severity: "warning",
        title: `Test-only ${t.name} in ${area}`,
        whatIsWrong: `${t.name} in ${area} is only called by tests, not by the product.`,
        nodeIds: [hasSym ? symId : t.file],
        edgeId: null,
        frameKind: hasSym ? "symbol" : "file",
        agentPrompt: formatIssueForAgent({
          issueKey: "unused_code",
          title: "Unused code (tests only)",
          severity: "Warning",
          locations: [`${t.file}:${t.line}`],
          detail: `${t.kind} ${t.name}`,
        }),
      }),
    );
  }
}
function appendTechnicalStories(
  snapshot: AtlasSnapshot,
  titles: ReadonlyMap<string, string>,
  activeIssues: ReadonlySet<AtlasIssueKey>,
  stories: IssueStory[],
): void {
  if (activeIssues.has("complexity")) {
    for (const c of snapshot.complexity) {
      const area = areaLabel(c.file, titles);
      stories.push(
        makeStory({
          id: `cx:${c.issue}:${c.file}:${c.line}:${c.name}`,
          issueKey: "complexity",
          severity: "danger",
          title: `Complex ${c.name} in ${area}`,
          whatIsWrong: `${c.name} in ${area} has high branching or length.`,
          nodeIds: [c.file],
          edgeId: null,
          frameKind: "file",
          agentPrompt: formatIssueForAgent({
            issueKey: "complexity",
            title: issueLabel(c.issue),
            severity: "Error",
            locations: [`${c.file}:${c.line}`],
            detail: `${c.name} (${c.value})`,
          }),
        }),
      );
    }
  }
  if (activeIssues.has("doc_drift")) {
    for (const d of snapshot.doc_drift) {
      const area = areaLabel(d.doc, titles);
      stories.push(
        makeStory({
          id: `doc:${d.doc}:${d.line}:${d.target}`,
          issueKey: "doc_drift",
          severity: "warning",
          title: `Outdated doc in ${area}`,
          whatIsWrong: `A reference in ${area} points to a missing target.`,
          nodeIds: [d.doc],
          edgeId: null,
          frameKind: "file",
          agentPrompt: formatIssueForAgent({
            issueKey: "doc_drift",
            severity: "Warning",
            locations: [`${d.doc}:${d.line}`],
            detail: `${d.kind} -> ${d.target}`,
          }),
        }),
      );
    }
  }
  if (activeIssues.has("config_drift")) {
    for (const c of snapshot.config_drift) {
      const area = areaLabel(c.source, titles);
      stories.push(
        makeStory({
          id: `cfg:${c.source}:${c.line}:${c.target}`,
          issueKey: "config_drift",
          severity: "warning",
          title: `Config drift in ${area}`,
          whatIsWrong: `A configuration entry in ${area} points to a missing target.`,
          nodeIds: [c.source],
          edgeId: null,
          frameKind: "file",
          agentPrompt: formatIssueForAgent({
            issueKey: "config_drift",
            severity: "Warning",
            locations: [`${c.source}:${c.line}`],
            detail: `${c.kind} -> ${c.target}`,
          }),
        }),
      );
    }
  }
}

export function buildIssueStories(
  snapshot: AtlasSnapshot,
  graph: AtlasGraph,
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): readonly IssueStory[] {
  const titles = new Map(graph.nodes.map((n) => [n.id, n.title]));
  const stories: IssueStory[] = [];
  appendUserRiskStories(snapshot, graph, titles, stories);
  appendStructureStories(snapshot, graph, titles, stories);
  appendCoreAndWasteStories(snapshot, graph, titles, stories);
  appendTechnicalStories(snapshot, titles, activeIssues, stories);

  const hasFilter = activeIssues.size > 0 && !activeIssues.has("all_issues");
  const needle = query.trim().toLowerCase();
  return stories.filter((story) => {
    if (hasFilter && !activeIssues.has(story.issueKey)) return false;
    return includesNeedle(needle, story);
  });
}
