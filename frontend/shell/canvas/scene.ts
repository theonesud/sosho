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

export interface AnchorRef {
  readonly node: string;
  readonly port: string;
}

export interface Scene {
  readonly nodes: ReadonlyMap<string, SceneNode>;
  readonly edges: readonly SceneEdge[];
  readonly anchors: readonly SceneAnchor[];
  readonly size: { readonly width: number; readonly height: number };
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
}

function wireReach(from: Point, to: Point): number {
  return Math.max(40, Math.abs(to.y - from.y) / 2);
}

export function wirePath(from: Point, to: Point): string {
  const reach = wireReach(from, to);
  return `M ${from.x} ${from.y} C ${from.x} ${from.y + reach}, ${to.x} ${to.y - reach}, ${to.x} ${to.y}`;
}

export function wirePoint(from: Point, to: Point, t: number): Point {
  const reach = wireReach(from, to);
  const u = 1 - t;
  const blend = (a: number, b: number, c: number, d: number) =>
    u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return {
    x: blend(from.x, from.x, to.x, to.x),
    y: blend(from.y, from.y + reach, to.y - reach, to.y),
  };
}
