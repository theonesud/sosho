import type { AtlasGraph } from "../scene/types";
import {
  type BusinessGroupKey,
  categoryForIssueKey,
  ISSUE_BUSINESS_META,
  type RealIssueKey,
} from "./business-copy";

export type IssueVisual =
  | {
      readonly kind: "broken_link";
      readonly left: string;
      readonly right: string;
      readonly tag?: string;
    }
  | {
      readonly kind: "mismatch";
      readonly leftLabel: string;
      readonly leftValue: string;
      readonly rightLabel: string;
      readonly rightValue: string;
    }
  | { readonly kind: "secret"; readonly keyName: string; readonly target: string }
  | { readonly kind: "loop"; readonly steps: readonly string[] }
  | {
      readonly kind: "pair";
      readonly left: string;
      readonly right: string;
      readonly badge: string;
      readonly symbol: "⇄" | "≡";
    }
  | {
      readonly kind: "stats";
      readonly stats: readonly {
        readonly label: string;
        readonly value: string;
        readonly risky?: boolean;
      }[];
    }
  | {
      readonly kind: "status";
      readonly item: string;
      readonly badge: string;
      readonly tone: "warning" | "danger";
    };

export interface IssueStoryItem {
  readonly id: string;
  readonly issueKey: RealIssueKey;
  readonly categoryKey: BusinessGroupKey;
  readonly label: string;
  readonly severity: "danger" | "warning";
  readonly visual: IssueVisual;
  readonly shortFix: string;
  readonly agentPrompt: string;
  readonly nodeIds?: readonly string[];
}

export interface IssueStory {
  readonly id: string;
  readonly issueKey: RealIssueKey;
  readonly categoryKey: BusinessGroupKey;
  readonly categoryLabel: string;
  readonly severity: "danger" | "warning";
  readonly title: string;
  readonly whatIsWrong: string;
  readonly whyItMatters: string;
  readonly shortFix: string;
  readonly visual: IssueVisual;
  readonly items: readonly IssueStoryItem[];
  readonly nodeIds: readonly string[];
  readonly edgeId: string | null;
  readonly frameKind: "connection" | "file" | "symbol" | "folder";
  readonly agentPrompt: string;
}

export interface RawEntry {
  readonly groupKey: string;
  readonly singleTitle: string;
  readonly areaTitle: string;
  readonly whatIsWrong: string;
  readonly nodeIds: readonly string[];
  readonly edgeId: string | null;
  readonly frameKind: "connection" | "file" | "symbol" | "folder";
  readonly impact: number;
  readonly item: IssueStoryItem;
}

export function folderOf(filePath: string): string {
  const slash = filePath.lastIndexOf("/");
  return slash >= 0 ? filePath.slice(0, slash) : "root";
}

export function areaLabel(pathOrId: string, titles: ReadonlyMap<string, string>): string {
  const direct = titles.get(pathOrId);
  if (direct) return direct;
  const parts = pathOrId.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? pathOrId;
}

export function connGroupKey(a: string, b: string): string {
  return `conn:${a < b ? `${a}<->${b}` : `${b}<->${a}`}`;
}

export function findEdgeId(
  graph: AtlasGraph | null,
  kind: AtlasGraph["depEdges"][number]["kind"],
  a: string,
  b: string,
): string | null {
  if (!graph) return null;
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

export function makeItem(input: {
  readonly id: string;
  readonly issueKey: RealIssueKey;
  readonly severity: "danger" | "warning";
  readonly visual: IssueVisual;
  readonly agentPrompt: string;
}): IssueStoryItem {
  const meta = ISSUE_BUSINESS_META[input.issueKey];
  return {
    id: input.id,
    issueKey: input.issueKey,
    categoryKey: categoryForIssueKey(input.issueKey).key,
    label: meta.label,
    severity: input.severity,
    visual: input.visual,
    shortFix: meta.shortFix,
    agentPrompt: input.agentPrompt,
  };
}
