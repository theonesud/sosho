import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Node } from "../api/schema";
import { nodesSelection, type Selection, sameSelection } from "../state/editor";
import type { SelectApi } from "./canvas";
import type { Point } from "./edges";
import type { Rect, Viewport } from "./geometry";

export const NO_PAN = "input, textarea, select, button, a, [contenteditable], [data-no-pan]";

export interface PointerPoint {
  readonly clientX: number;
  readonly clientY: number;
}

export interface DragEnd {
  readonly cancelled: boolean;
}

export interface DragHandlers {
  readonly onMove: (point: PointerPoint) => void;
  readonly onEnd: (end: DragEnd) => void;
}

function isPointerPoint(event: Event): event is Event & PointerPoint {
  return (
    "clientX" in event &&
    "clientY" in event &&
    typeof event.clientX === "number" &&
    typeof event.clientY === "number"
  );
}

export function trackPointerDrag(target: EventTarget, handlers: DragHandlers): () => void {
  const move = (event: Event) => {
    if (isPointerPoint(event)) handlers.onMove(event);
  };
  const up = () => finish(false);
  const cancel = () => finish(true);
  const stop = () => {
    target.removeEventListener("pointermove", move);
    target.removeEventListener("pointerup", up);
    target.removeEventListener("pointercancel", cancel);
  };
  function finish(cancelled: boolean) {
    stop();
    handlers.onEnd({ cancelled });
  }
  target.addEventListener("pointermove", move);
  target.addEventListener("pointerup", up);
  target.addEventListener("pointercancel", cancel);
  return stop;
}

export function usePointerDrag(): (handlers: DragHandlers) => void {
  const stop = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      stop.current?.();
      stop.current = null;
    },
    [],
  );
  return useCallback((handlers: DragHandlers) => {
    stop.current?.();
    stop.current = trackPointerDrag(window, {
      onMove: handlers.onMove,
      onEnd: (end) => {
        stop.current = null;
        handlers.onEnd(end);
      },
    });
  }, []);
}

const IGNORE_CLICK = "[data-no-pan], input, textarea, select";

function pickSelection(target: Element): Selection {
  const node = target.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
  if (node) return nodesSelection([node]);
  const edgeId = target.closest("[data-edge-id]")?.getAttribute("data-edge-id");
  return edgeId ? { kind: "edge", id: edgeId } : { kind: null };
}

function isInside(event: { readonly currentTarget: Element; readonly target: EventTarget }) {
  return event.target instanceof globalThis.Node && event.currentTarget.contains(event.target);
}

interface InputOptions {
  readonly rects: ReadonlyMap<string, Rect>;
  readonly selection: Selection;
  readonly select: SelectApi;
  readonly editable: boolean;
  readonly wasDragged: () => boolean;
  readonly wasBoxing: () => boolean;
  readonly connecting: ReturnType<typeof useConnectDrag>;
}

export function useCanvasInput({
  rects,
  selection,
  select,
  editable,
  wasDragged,
  wasBoxing,
  connecting,
}: InputOptions) {
  function onClick(event: ReactMouseEvent) {
    if (wasDragged() || wasBoxing() || connecting.wasConnecting() || !isInside(event)) return;
    if (!(event.target instanceof Element) || event.target.closest(IGNORE_CLICK)) return;
    const next = pickSelection(event.target);
    if (event.shiftKey && editable) {
      const id = next.kind === "nodes" ? next.ids[0] : undefined;
      if (id !== undefined) select.toggle(id);
      return;
    }
    if (!sameSelection(next, selection)) select.set(next);
  }

  function handleDown(node: Node) {
    return (event: ReactPointerEvent, onClickHandle: () => void) => {
      const rect = rects.get(node.id);
      if (!rect) return;
      const from = { x: rect.x + rect.width, y: rect.y + rect.height / 2 };
      connecting.begin(event, node.id, from, onClickHandle);
    };
  }

  return { onClick, handleDown };
}

const DRAG_THRESHOLD = 4;

function useSpaceHeld() {
  const held = useRef(false);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code === "Space" && !isTypingTarget(event.target)) held.current = true;
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") held.current = false;
    };
    const reset = () => {
      held.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, []);
  return held;
}

interface BoxOptions {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly getView: () => Viewport | null;
  readonly rects: ReadonlyMap<string, Rect>;
  readonly enabled: boolean;
  readonly tool: boolean;
  readonly onBox: (ids: readonly string[]) => void;
}

export function useBoxSelect({ frame, getView, rects, enabled, tool, onBox }: BoxOptions) {
  const [box, setBox] = useState<Rect | null>(null);
  const space = useSpaceHeld();
  const consumed = useRef(false);
  const drag = usePointerDrag();
  const latest = useRef({ rects, onBox, getView });
  latest.current = { rects, onBox, getView };

  const onPointerDown = useCallback(
    (event: ReactPointerEvent): boolean => {
      const element = frame.current;
      if (!enabled || !element || event.button !== 0) return false;
      if (!event.shiftKey && !(tool && !space.current)) return false;
      if (!(event.target instanceof Element) || event.target.closest(NO_PAN)) return false;
      const bounds = element.getBoundingClientRect();
      const start = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      let moved = false;
      let current: Rect | null = null;

      drag({
        onMove: (move) => {
          const at = { x: move.clientX - bounds.left, y: move.clientY - bounds.top };
          if (!moved && Math.hypot(at.x - start.x, at.y - start.y) < DRAG_THRESHOLD) return;
          moved = true;
          current = boxFromPoints(start, at);
          setBox(current);
        },
        onEnd: ({ cancelled }) => {
          setBox(null);
          const view = latest.current.getView();
          if (cancelled || !moved || !current || !view) return;
          consumed.current = true;
          setTimeout(() => {
            consumed.current = false;
          }, 0);
          latest.current.onBox(nodesInBox(latest.current.rects, boxToWorld(current, view)));
        },
      });
      return true;
    },
    [frame, enabled, tool, space, drag],
  );

  const wasBoxing = useCallback(() => consumed.current, []);
  return { box, onPointerDown, wasBoxing };
}

export function boxFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function boxToWorld(box: Rect, view: Viewport): Rect {
  return {
    x: (box.x - view.x) / view.k,
    y: (box.y - view.y) / view.k,
    width: box.width / view.k,
    height: box.height / view.k,
  };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

export function nodesInBox(rects: ReadonlyMap<string, Rect>, box: Rect): readonly string[] {
  return [...rects].filter(([, rect]) => rectsIntersect(rect, box)).map(([id]) => id);
}

export interface ConnectDrag {
  readonly source: string;
  readonly from: Point;
  readonly to: Point;
  readonly target: string | null;
}

interface Options {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly getView: () => Viewport | null;
  readonly onConnect: (source: string, target: string) => void;
}

function nodeAt(x: number, y: number): string | null {
  const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-node-id]");
  return hit?.dataset.nodeId ?? null;
}

export function useConnectDrag({ frame, getView, onConnect }: Options) {
  const [drag, setDrag] = useState<ConnectDrag | null>(null);
  const consumed = useRef(false);
  const track = usePointerDrag();

  const toWorld = useCallback(
    (clientX: number, clientY: number): Point | null => {
      const box = frame.current?.getBoundingClientRect();
      const view = getView();
      if (!box || !view) return null;
      return {
        x: (clientX - box.left - view.x) / view.k,
        y: (clientY - box.top - view.y) / view.k,
      };
    },
    [frame, getView],
  );

  const begin = useCallback(
    (event: ReactPointerEvent, source: string, from: Point, onClick: () => void) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      let moved = false;
      let target: string | null = null;

      track({
        onMove: (move) => {
          if (!moved && Math.hypot(move.clientX - startX, move.clientY - startY) < DRAG_THRESHOLD) {
            return;
          }
          moved = true;
          const to = toWorld(move.clientX, move.clientY);
          target = nodeAt(move.clientX, move.clientY);
          if (to) setDrag({ source, from, to, target: target === source ? null : target });
        },
        onEnd: ({ cancelled }) => {
          setDrag(null);
          if (cancelled) return;
          if (!moved) return onClick();
          consumed.current = true;
          setTimeout(() => {
            consumed.current = false;
          }, 0);
          if (target !== null && target !== source) onConnect(source, target);
        },
      });
    },
    [toWorld, onConnect, track],
  );

  const wasConnecting = useCallback(() => consumed.current, []);
  return { drag, begin, wasConnecting };
}

export type Shortcut = "undo" | "redo" | "delete" | "escape" | "selectAll" | "duplicate";

export interface KeyInput {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export interface ShortcutContext {
  readonly editable: boolean;
  readonly typing: boolean;
  readonly form: boolean;
}

const TEXT_TARGET = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

export function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TEXT_TARGET) !== null;
}

const FORM_TARGET = "[data-no-pan], [role='listbox'], [role='menu'], [role='dialog']";

export function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(FORM_TARGET) !== null;
}

export function resolveShortcut(input: KeyInput, context: ShortcutContext): Shortcut | null {
  if (context.typing || context.form) return null;
  if (input.key === "Escape") return "escape";
  if (!context.editable || input.altKey) return null;
  const modifier = input.ctrlKey || input.metaKey;
  const letter = input.key.toLowerCase();
  if (modifier && letter === "z") return input.shiftKey ? "redo" : "undo";
  if (modifier && letter === "y" && !input.shiftKey) return "redo";
  if (modifier && !input.shiftKey && letter === "a") return "selectAll";
  if (modifier && !input.shiftKey && letter === "d") return "duplicate";
  if (!modifier && (input.key === "Delete" || input.key === "Backspace")) return "delete";
  return null;
}

export function clipboardAllowed(context: ShortcutContext): boolean {
  return context.editable && !context.typing;
}

const MAC_NAMES: Readonly<Record<string, string>> = { mod: "Cmd", alt: "Option" };
const OTHER_NAMES: Readonly<Record<string, string>> = { mod: "Ctrl", alt: "Alt" };
const PLAIN_NAMES: Readonly<Record<string, string>> = {
  delete: "Del",
  escape: "Esc",
  shift: "Shift",
  space: "Space",
};

export function isMacPlatform(
  platform: string = typeof navigator === "undefined" ? "" : navigator.platform,
): boolean {
  return /^(Mac|iPhone|iPad|iPod)/i.test(platform);
}

export function keyParts(keys: string, mac: boolean): readonly string[] {
  const names = mac ? MAC_NAMES : OTHER_NAMES;
  return keys.split("+").map((part) => {
    const lower = part.toLowerCase();
    return names[lower] ?? PLAIN_NAMES[lower] ?? (part.length === 1 ? part.toUpperCase() : part);
  });
}

function Keys({ keys, mac }: { readonly keys: string; readonly mac: boolean }) {
  return (
    <span className="cv-help-keys">
      {keyParts(keys, mac).map((part) => (
        <kbd key={part}>{part}</kbd>
      ))}
    </span>
  );
}

export function HelpBox({ runMode }: { readonly runMode: boolean }) {
  const mac = isMacPlatform();
  return (
    <div className="cv-help" data-no-pan>
      <Popover>
        <PopoverTrigger
          render={
            <Button data-variant="ghost" className="cv-help-trigger" aria-label="Shortcuts" />
          }
        >
          Shortcuts
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={8} className="cv-help-pop">
          <PopoverTitle>Shortcuts</PopoverTitle>
          <dl className="cv-help-list">
            {helpRows(runMode).map((row) => (
              <div key={row.action} className="cv-help-row">
                <dt>{row.action}</dt>
                <dd>
                  {row.keys.map((keys) => (
                    <Keys key={keys} keys={keys} mac={mac} />
                  ))}
                  {row.text ? <span className="cv-help-text">{row.text}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export interface HelpRow {
  readonly action: string;
  readonly keys: readonly string[];
  readonly text?: string;
  readonly run: boolean;
}

export const HELP_ROWS: readonly HelpRow[] = [
  { action: "Pan", keys: ["Drag"], run: true },
  { action: "Zoom", keys: ["Wheel"], run: true },
  { action: "Select or expand a node", keys: ["Click"], run: true },
  { action: "Add to selection", keys: ["shift+Click"], run: false },
  { action: "Box select", keys: ["shift+Drag"], run: false },
  { action: "Select all", keys: ["mod+a"], run: false },
  { action: "Copy", keys: ["mod+c"], run: false },
  { action: "Paste", keys: ["mod+v"], run: false },
  { action: "Duplicate", keys: ["mod+d"], run: false },
  { action: "Delete", keys: ["delete"], run: false },
  { action: "Undo, redo", keys: ["mod+z", "mod+shift+z"], run: false },
  { action: "Collapse or clear", keys: ["escape"], run: true },
  { action: "Connect from the plus", keys: ["Drag"], run: false },
  { action: "Add a node with the plus", keys: ["Click"], run: false },
  { action: "Fit the graph", keys: [], text: "Fit button", run: true },
];

export function helpRows(runMode: boolean): readonly HelpRow[] {
  return runMode ? HELP_ROWS.filter((row) => row.run) : HELP_ROWS;
}
