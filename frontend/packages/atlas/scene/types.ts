import type { Point, Rect, Scene } from "../../../shell/canvas/scene";

export type AtlasSeverity = "ok" | "warning" | "danger";

export type AtlasNodeKind = "folder" | "file" | "class" | "function" | "variable";

export type AtlasNodeSubtype = "interface" | "method" | "doc" | null;

export type AtlasGroupBy = "folders" | "feature" | "health" | "language";

export type AtlasEdgeLayer = "focus" | "api" | "issues" | "all";

export type AtlasZoomScale = "overview" | "files" | "symbols";

export type AtlasLocalOverrides = ReadonlyMap<
  string,
  Readonly<Partial<Record<AtlasNodeKind, boolean>>>
>;

export interface AtlasViewFilter {
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly groupBy: AtlasGroupBy;
  readonly hideTests: boolean;
  readonly focusMode: boolean;
  readonly localOverrides: AtlasLocalOverrides;
  readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  readonly query: string;
}

export type AtlasWireKind =
  | "tree"
  | "import"
  | "call"
  | "api"
  | "violation"
  | "cycle"
  | "duplicate";

export type AtlasIssueKey =
  | "all_issues"
  | "api_contracts"
  | "type_drift"
  | "broken_call"
  | "orphan_endpoint"
  | "arch_violations"
  | "cycles"
  | "god_modules"
  | "hotspots"
  | "complexity"
  | "duplicates"
  | "diagnostics"
  | "dead_symbols"
  | "config_drift"
  | "doc_drift";

export interface AtlasBadge {
  readonly label: string;
  readonly tone: AtlasSeverity;
}

export interface AtlasGraphNode {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly subtype: AtlasNodeSubtype;
  readonly title: string;
  readonly subtitle: string;
  readonly severity: AtlasSeverity;
  readonly badges: readonly AtlasBadge[];
  readonly rect: Rect;
  readonly parentId: string | null;
  readonly issues: ReadonlySet<AtlasIssueKey>;
  readonly apiTone: AtlasSeverity | null;
  readonly hotspotScore: number;
  readonly isDead: boolean;
  readonly isGod: boolean;
  readonly fanIn?: number;
  readonly fanOut?: number;
  readonly loc?: number;
  readonly symbolId?: string;
  readonly radius?: number;
  readonly lang?: string;
  readonly unit?: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly endLine?: number;
}

export interface AtlasGraphEdge {
  readonly id: string;
  readonly kind: AtlasWireKind;
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly severity: AtlasSeverity;
  readonly detail: string;
}

export interface AtlasHull {
  readonly id: string;
  readonly kind: "folder" | "file";
  readonly parentId: string | null;
  readonly depth?: number;
  readonly title: string;
  readonly subtitle: string;
  readonly severity: AtlasSeverity;
  readonly points: readonly Point[];
  readonly bounds: Rect;
  readonly center: Point;
  readonly issueCount: number;
  readonly memberIds: readonly string[];
}

export interface AtlasGraph {
  readonly scene: Scene;
  readonly nodes: readonly AtlasGraphNode[];
  readonly hulls: readonly AtlasHull[];
  readonly edges: readonly AtlasGraphEdge[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly markedEdges: ReadonlySet<string>;
}
