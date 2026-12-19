import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
} from "react";
import type { CardSpec } from "../inspector/node-card";
import { NodeCard } from "../inspector/node-card";
import { useEscapeLayer } from "../layers/use-layers";
import { DROP_RADIUS, dotNear } from "./anchors";
import { useBoxSelect, useSpaceHeld } from "./box-select";
import { type CameraHooks, DEFAULT_ZOOM_BOUNDS, frameDims, toWorld, useCamera } from "./camera";
import { CameraControls } from "./camera-controls";
import { isTextTarget } from "./camera-input";
import { contextTargetOf } from "./context-target";
import { DraftLayer, EdgeLayer } from "./edge-layer";
import type { CanvasInteractions, Point, Rect, Scene } from "./scene";
import { boxAdditive } from "./select-mode";
import { dragTarget, type MoveNodes, useNodeDrag } from "./use-node-drag";
import { useWireDrag } from "./use-wire-drag";

export interface CanvasApi {
  readonly startWire: (nodeId: string, port: string, event: ReactPointerEvent) => void;
  readonly pin: (nodeId: string) => void;
}

export interface CanvasProbe {
  readonly world: (clientX: number, clientY: number) => Point;
  readonly pointer: () => Point | null;
  readonly center: () => Point;
  readonly reveal: (rect: Rect) => void;
  readonly centerOn: (rect: Rect) => void;
}

interface CanvasHostProps {
  readonly probe?: RefObject<CanvasProbe | null>;
  readonly scene: Scene;
  readonly fitScene: Scene;
  readonly viewKey: string;
  readonly memoryScope: string;
  readonly interactions: CanvasInteractions | null;
  readonly card: CardSpec | null;
  readonly selectedEdge: string | null;
  readonly markedEdges: ReadonlySet<string>;
  readonly onSelectEdge: (id: string) => void;
  readonly onClear: () => void;
  readonly onMoveNode: MoveNodes | null;
  readonly selectedNodes: readonly string[];
  readonly overlay: ReactNode;
  readonly help: ReactNode;
  readonly children: (api: CanvasApi) => ReactNode;
}

type Camera = ReturnType<typeof useCamera>;

function useLatest<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

interface GestureInput {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly scene: Scene;
  readonly interactions: CanvasInteractions | null;
  readonly camera: Camera;
  readonly onMoveNode: MoveNodes | null;
  readonly selectedNodes: readonly string[];
}

function useGestures({
  frame,
  scene,
  interactions,
  camera,
  onMoveNode,
  selectedNodes,
}: GestureInput) {
  const viewRef = camera.live;
  const sceneRef = useLatest(scene);
  const interactionsRef = useLatest(interactions);
  const space = useSpaceHeld();
  const { box, start: startBox } = useBoxSelect({
    frame,
    view: viewRef,
    scene: sceneRef,
    onBox: (ids, additive) => interactionsRef.current?.onBox(ids, additive),
  });
  const wire = useWireDrag({
    frame,
    view: viewRef,
    scene: sceneRef,
    interactions: interactionsRef,
    edgeScroll: camera.edgeScroll,
    onScroll: camera.hold,
  });

  const moveRef = useLatest(onMoveNode);
  const selectedRef = useLatest(selectedNodes);
  const startNode = useNodeDrag({
    frame,
    view: viewRef,
    scene: sceneRef,
    move: moveRef,
    selected: selectedRef,
    edgeScroll: camera.edgeScroll,
    onBegin: camera.hold,
  });

  const onPointerDownCapture = (event: ReactPointerEvent) => {
    const element = frame.current;
    if (!element || interactions === null || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("[data-no-pan]")) return;
    const k = viewRef.current.k;
    const rect = element.getBoundingClientRect();
    const at = toWorld(viewRef.current, rect, event.clientX, event.clientY);
    const source = dotNear(sceneRef.current, "out", at, DROP_RADIUS / k);
    if (source) {
      wire.start(source.node, source.port, event);
      return;
    }
    wire.grab(event);
  };
  const onPointerDown = (event: ReactPointerEvent) => {
    interactionsRef.current?.onDismiss();
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-no-pan]")) return;
    if (event.button === 1 || event.button === 2) {
      if (!isTextTarget(target)) camera.onPointerDown(event);
      return;
    }
    if (event.button === 0 && target?.closest("[data-node-card]")) {
      const card = dragTarget(target);
      if (card && !space.current) startNode(event, card);
      return;
    }
    if (event.button !== 0) return;
    if (space.current) camera.onPointerDown(event);
    else if (interactions !== null) startBox(event);
    else camera.onPointerDown(event);
  };
  return { box, wire, onPointerDownCapture, onPointerDown };
}

function useProbe(
  probe: RefObject<CanvasProbe | null> | undefined,
  frame: RefObject<HTMLDivElement | null>,
  camera: Camera,
  last: RefObject<Point | null>,
) {
  useEffect(() => {
    if (!probe) return;
    const world = (clientX: number, clientY: number): Point => {
      const rect = frame.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      return toWorld(camera.live.current, rect, clientX, clientY);
    };
    probe.current = {
      world,
      pointer: () => (last.current ? world(last.current.x, last.current.y) : null),
      reveal: camera.reveal,
      centerOn: camera.centerOn,
      center: () => {
        const element = frame.current;
        if (!element) return world(0, 0);
        const size = frameDims(element.clientWidth, element.clientHeight);
        const rect = element.getBoundingClientRect();
        return world(rect.left + size.width / 2, rect.top + size.height / 2);
      },
    };
    return () => {
      probe.current = null;
    };
  }, [probe, frame, camera, last]);
}

export function CanvasHost(props: CanvasHostProps) {
  const { scene, interactions, onClear } = props;
  const frame = useRef<HTMLDivElement>(null);
  const latestInteractions = useLatest(interactions);
  const hooks = useRef<CameraHooks>({
    onContext: (point, target) =>
      latestInteractions.current?.onContext({ ...point, target: contextTargetOf(target) }),
    onDismiss: () => latestInteractions.current?.onDismiss(),
  });
  const lastPointer = useRef<Point | null>(null);
  const memory = useMemo(
    () => ({ section: "workflow", scope: props.memoryScope }),
    [props.memoryScope],
  );
  const camera = useCamera(
    frame,
    props.fitScene,
    hooks,
    props.viewKey,
    DEFAULT_ZOOM_BOUNDS,
    memory,
  );
  const hasSelection = props.selectedNodes.length > 0 || props.selectedEdge !== null;
  useEscapeLayer("selection", hasSelection ? onClear : null);
  useProbe(props.probe, frame, camera, lastPointer);
  const { box, wire, onPointerDownCapture, onPointerDown } = useGestures({
    frame,
    scene,
    interactions,
    camera,
    onMoveNode: props.onMoveNode,
    selectedNodes: props.selectedNodes,
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the background pans and clears the selection
    // biome-ignore lint/a11y/useKeyWithClickEvents: the shell Escape stack clears the selection
    <div
      className="canvas"
      style={{
        backgroundSize: `calc(var(--canvas-grid-size) * ${camera.view.k}) calc(var(--canvas-grid-size) * ${camera.view.k})`,
        backgroundPosition: `${camera.view.x}px ${camera.view.y}px`,
      }}
      data-press="none"
      ref={frame}
      data-dragging={wire.dragging ? "" : undefined}
      data-panning={camera.panning ? "" : undefined}
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => event.preventDefault()}
      onContextMenu={(event) => {
        if (!isTextTarget(event.target)) event.preventDefault();
      }}
      onPointerMove={(event) => {
        lastPointer.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerDownCapture={onPointerDownCapture}
      onPointerDown={onPointerDown}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-no-pan]")) return;
        if (boxAdditive(event)) return;
        onClear();
      }}
    >
      <div
        className="world"
        style={{
          transform: `translate(${camera.view.x}px, ${camera.view.y}px) scale(${camera.view.k})`,
        }}
      >
        <EdgeLayer
          scene={scene}
          selectedEdge={props.selectedEdge}
          markedEdges={props.markedEdges}
          hiddenEdge={wire.hidden}
          replacedEdge={wire.replaced}
          onSelectEdge={props.onSelectEdge}
        />
        {props.children({ startWire: wire.start, pin: camera.pin })}
        <DraftLayer scene={scene} draft={wire.draft} />
        {props.overlay}
      </div>
      {box ? (
        <div
          className="cv-box"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      ) : null}
      <CameraControls camera={camera} scene={props.fitScene} frame={frame} />
      {props.help}
      {props.card ? <NodeCard frame={frame} camera={camera} {...props.card} /> : null}
    </div>
  );
}
