import type { Rect, Scene } from "../../../shell/canvas/scene";

export type AtlasSeverity = "ok" | "warning" | "danger";

export type AtlasNodeKind = "folder" | "file" | "class" | "function" | "variable";

export interface AtlasBadge {
  readonly label: string;
  readonly tone: AtlasSeverity;
}

export interface AtlasGraphNode {
  readonly id: string;
  readonly kind: AtlasNodeKind;
  readonly title: string;
  readonly subtitle: string;
  readonly severity: AtlasSeverity;
  readonly badges: readonly AtlasBadge[];
  readonly rect: Rect;
  readonly unit?: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly endLine?: number;
}

export interface AtlasGraphEdge {
  readonly id: string;
  readonly kind: "tree" | "import" | "api";
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly severity: AtlasSeverity;
  readonly detail: string;
}

export interface AtlasGraph {
  readonly scene: Scene;
  readonly nodes: readonly AtlasGraphNode[];
  readonly edges: readonly AtlasGraphEdge[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly markedEdges: ReadonlySet<string>;
}
