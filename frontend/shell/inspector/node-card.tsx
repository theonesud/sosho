import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import type { Camera } from "../canvas/camera";
import type { Rect } from "../canvas/scene";
import { useEscapeLayer } from "../layers/use-layers";
import { CardSlotContext } from "./card-context";
import { type Box, panToShow, placeCard, type Side, worldToScreen } from "./card-placement";

export interface CardSpec {
  readonly id: string;
  readonly target: Rect | null;
  readonly onClose: () => void;
  readonly onFrame?: (() => void) | undefined;
  readonly onBack?: (() => void) | undefined;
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
) {
  const { id } = props;
  const latest = useRef(props);
  latest.current = props;
  const side = useRef<Side | null>(null);
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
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
  }, [card, bounds, id]);
}

export function NodeCard(props: Props) {
  const { onClose, onBack, onFrame, camera, target, children } = props;
  const card = useRef<HTMLDivElement>(null);
  const bounds = useRef<HTMLDivElement>(null);
  useSmallPlacement(card, bounds, props);
  useEscapeLayer("card", onClose);
  const frame = () => {
    if (onFrame) {
      onFrame();
      return;
    }
    if (!target) {
      camera.fit();
      return;
    }
    const pad = Math.max(120, Math.max(target.width, target.height) * 0.5);
    camera.fitRect({
      x: target.x - pad,
      y: target.y - pad,
      width: target.width + pad * 2,
      height: target.height + pad * 2,
    });
  };
  return (
    <div className="node-card-layer">
      <div className="node-card-bounds" ref={bounds} aria-hidden="true" />
      <div className="node-card" ref={card} tabIndex={-1} data-no-pan="" data-float-card="">
        <CardSlotContext.Provider value={{ frame, back: onBack }}>
          {children}
        </CardSlotContext.Provider>
      </div>
    </div>
  );
}
