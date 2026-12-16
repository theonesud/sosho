import type { Point, Rect, Scene } from "../../../shell/canvas/scene";

export type AtlasSeverity = "ok" | "warning" | "danger";

export type AtlasNodeKind = "folder" | "file" | "type" | "function" | "variable";

export type AtlasZoomScale = "overview" | "mid" | "close" | "deep";

export type AtlasWireKind = "violation" | "cycle" | "api_drift" | "duplicate" | "hidden_coupling";

export type AtlasIssueKey =
  | "all_issues"
  | "type_drift"
  | "broken_call"
  | "orphan_endpoint"
  | "arch_violations"
  | "cycles"
  | "god_modules"
  | "hotspots"
  | "complexity"
  | "duplicates"
  | "unused_code"
  | "public_secret"
  | "config_drift"
  | "doc_drift"
  | "env_drift"
  | "untested"
  | "hidden_coupling"
  | "security_issues"
  | "perf_issues"
  | "a11y_issues"
  | "prod_errors";

export interface AtlasBadge {
  readonly label: string;
  readonly tone: AtlasSeverity;
}

export interface AtlasGraphNode {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly isLocal?: boolean;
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
  readonly impactScore?: number;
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
  readonly count?: number;
}

export interface AtlasHull {
  readonly id: string;
  readonly kind: "folder" | "file" | "type" | "function";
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
