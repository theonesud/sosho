import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Camera } from "../canvas/camera";
import type { Rect } from "../canvas/scene";
import { useEscapeLayer } from "../layers/use-layers";
import { CardSlotContext } from "./card-context";
import { type Box, panToShow, placeCard, type Side, worldToScreen } from "./card-placement";

export interface CardSpec {
  readonly id: string;
  readonly target: Rect | null;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

interface Props extends CardSpec {
  readonly frame: RefObject<HTMLElement | null>;
  readonly camera: Camera;
}

const GAP = 14;

function boxOf(element: HTMLElement): Box {
  return {
    left: element.offsetLeft,
    top: element.offsetTop,
    width: element.offsetWidth,
    height: element.offsetHeight,
  };
}

function useSmallPlacement(
  card: RefObject<HTMLElement | null>,
  bounds: RefObject<HTMLElement | null>,
  props: Props,
  active: boolean,
) {
  const { id } = props;
  const latest = useRef(props);
  latest.current = props;
  const side = useRef<Side | null>(null);
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const element = card.current;
    if (!active) {
      if (element) element.style.transform = "";
      return;
    }
    let frameId = 0;
    const place = (reveal: boolean) => {
      const node = card.current;
      const area = bounds.current;
      if (!node || !area) return;
      const { camera, target } = latest.current;
      const view = camera.live.current;
      const box = boxOf(area);
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const where: Box = target
        ? worldToScreen(view, target)
        : { left: box.left + box.width, top: box.top, width: 0, height: 0 };
      const placed = placeCard({
        target: where,
        bounds: box,
        card: size,
        gap: GAP,
        previous: side.current,
      });
      side.current = placed.side;
      node.style.maxHeight = `${placed.maxHeight}px`;
      node.style.transform = `translate3d(${Math.round(placed.x)}px, ${Math.round(placed.y)}px, 0)`;
      node.dataset.side = placed.side;
      node.dataset.placed = "";
      if (reveal && target) {
        const pan = panToShow(where, placed, size, box);
        camera.panBy(pan.dx, pan.dy);
      }
    };
    const first = shown.current !== id;
    shown.current = id;
    if (first) side.current = null;
    place(first);
    const tick = () => {
      place(false);
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [card, bounds, active, id]);
}

export function NodeCard(props: Props) {
  const { id, onClose, children } = props;
  const [largeFor, setLargeFor] = useState<string | null>(null);
  const large = largeFor === id;
  const card = useRef<HTMLDivElement>(null);
  const bounds = useRef<HTMLDivElement>(null);
  useSmallPlacement(card, bounds, props, !large);
  useEscapeLayer("card", onClose);
  useEscapeLayer("large-card", large ? () => setLargeFor(null) : null);
  useEffect(() => {
    if (!large) return;
    card.current?.focus();
  }, [large]);
  return (
    <div className="node-card-layer" data-large={large ? "" : undefined}>
      <div className="node-card-bounds" ref={bounds} aria-hidden="true" />
      {large ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: the scrim only collapses the large card
        // biome-ignore lint/a11y/useKeyWithClickEvents: the Escape layer collapses the large card
        <div className="node-card-scrim" data-no-pan="" onClick={() => setLargeFor(null)} />
      ) : null}
      <div
        className="node-card"
        ref={card}
        tabIndex={-1}
        data-no-pan=""
        data-float-card=""
        data-large={large ? "" : undefined}
      >
        <CardSlotContext.Provider value={{ large, toggle: () => setLargeFor(large ? null : id) }}>
          {children}
        </CardSlotContext.Provider>
      </div>
    </div>
  );
}
