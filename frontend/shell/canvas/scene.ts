export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SceneNode {
  readonly id: string;
  readonly rect: Rect;
  readonly boxable: boolean;
}

export interface SceneEdge {
  readonly id: string;
  readonly from: Point;
  readonly to: Point;
  readonly via: readonly Point[];
  readonly blend: number;
  readonly fromBox: Rect;
  readonly toBox: Rect;
  readonly selectable: boolean;
  readonly inner: boolean;
  readonly dangling: boolean;
}

export interface SceneAnchor {
  readonly node: string;
  readonly port: string;
  readonly side: "in" | "out";
  readonly point: Point;
}

export const NEW_INPUT = "*";

export interface AnchorRef {
  readonly node: string;
  readonly port: string;
}

export type TargetCheck =
  | { readonly valid: true; readonly replaces: string | null }
  | { readonly valid: false; readonly reason: string };

export interface WireInto {
  readonly id: string;
  readonly from: AnchorRef;
}

export interface Scene {
  readonly nodes: ReadonlyMap<string, SceneNode>;
  readonly edges: readonly SceneEdge[];
  readonly anchors: readonly SceneAnchor[];
  readonly bounds: Rect;
}

export type ContextTarget =
  | { readonly kind: "canvas" }
  | { readonly kind: "node"; readonly id: string }
  | { readonly kind: "wire"; readonly id: string };

export interface ContextRequest {
  readonly x: number;
  readonly y: number;
  readonly target: ContextTarget;
}

export interface CanvasInteractions {
  readonly onContext: (request: ContextRequest) => void;
  readonly onDismiss: () => void;
  readonly onBox: (ids: readonly string[], additive: boolean) => void;
  readonly onConnect: (from: AnchorRef, to: AnchorRef) => void;
  readonly classify: (from: AnchorRef, to: AnchorRef, ignore: string | null) => TargetCheck;
  readonly wireInto: (to: AnchorRef) => WireInto | null;
  readonly onReconnect: (from: AnchorRef, to: AnchorRef, next: AnchorRef | null) => void;
}

export { wirePath, wirePoint } from "./wire-curve";
