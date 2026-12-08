import { Fragment, useEffect, useState } from "react";
import { wirePoint } from "../../../shell/canvas/scene";
import { Hint, IconTip } from "../../../shell/ui/primitives";
import type { JsonValue } from "../model/schema/json";
import type { Wire } from "../model/schema/workflow";
import { wireKey } from "../model/workflow-ops";
import { tooltipText, valueText, wireLabel, wireValue } from "../parts/values";
import { type GraphLayout, type Rect, type WireEnds, wireEnds } from "../scene/layout";
import { labelObstacles, placeLabels } from "./label-layout";
import { type Hovered, hoverOf, labelVisible, NOTHING_HOVERED } from "./label-visibility";
import type { LabelScope } from "./scope-view";

const PIN_GAP = 12;

interface Props {
  readonly scopes: readonly LabelScope[];
  readonly layout: GraphLayout;
  readonly pinned: string | null;
  readonly labelOf: (path: string) => string;
  readonly onPin: (id: string | null) => void;
}

interface Placed {
  readonly wire: Wire;
  readonly prefix: string;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly value: JsonValue;
  readonly text: string;
  readonly bottom: number;
  readonly ends: WireEnds;
  readonly blocked: readonly Rect[];
}

function placedLabels(scopes: readonly LabelScope[], layout: GraphLayout): readonly Placed[] {
  const raw: Placed[] = [];
  for (const { prefix, wires, run } of scopes) {
    const blocked = labelObstacles(layout, prefix);
    for (const wire of wires) {
      const ends = wireEnds(layout, wire, prefix);
      const value = wireValue(wire, run);
      if (!ends || value === undefined) continue;
      const rects = [
        layout.nodes.get(`${prefix}${wire.from_node}`)?.rect,
        layout.nodes.get(`${prefix}${wire.to_node}`)?.rect,
      ];
      const bottom = Math.max(...rects.map((rect) => (rect ? rect.y + rect.height : 0)));
      raw.push({
        wire,
        prefix,
        id: `${prefix}${wireKey(wire)}`,
        ...wirePoint(ends.from, ends.to, 0.5, ends),
        value,
        text: wireLabel(value),
        bottom,
        ends,
        blocked,
      });
    }
  }
  const spots = placeLabels(
    raw.map((item) => ({
      id: item.id,
      from: item.ends.from,
      to: item.ends.to,
      shape: item.ends,
      text: item.text,
      blocked: item.blocked,
    })),
  );
  return raw.map((item) => ({ ...item, ...(spots.get(item.id) ?? { x: item.x, y: item.y }) }));
}

function useHovered(): Hovered {
  const [hovered, setHovered] = useState<Hovered>(NOTHING_HOVERED);
  useEffect(() => {
    const onOver = (event: PointerEvent) => {
      const next = hoverOf(event.target);
      setHovered((last) => (last.wire === next.wire && last.node === next.node ? last : next));
    };
    document.addEventListener("pointerover", onOver);
    return () => document.removeEventListener("pointerover", onOver);
  }, []);
  return hovered;
}

export function WireLabels({ scopes, layout, pinned, labelOf, onPin }: Props) {
  const hovered = useHovered();
  return placedLabels(scopes, layout).map(({ wire, prefix, id, x, y, value, text, bottom }) => {
    const isPinned = pinned === id;
    const shown = labelVisible({
      id,
      fromPath: `${prefix}${wire.from_node}`,
      toPath: `${prefix}${wire.to_node}`,
      selected: isPinned,
      hovered,
    });
    if (!shown) return null;
    const full = tooltipText(value);
    const chip = (
      <button
        type="button"
        className="wire-chip"
        aria-label={`Value on wire from ${labelOf(`${prefix}${wire.from_node}`)} ${wire.from_port}`}
        aria-pressed={isPinned}
        onClick={(event) => {
          event.stopPropagation();
          onPin(isPinned ? null : id);
        }}
      >
        {text}
      </button>
    );
    return (
      <Fragment key={id}>
        <div
          className="wire-badges wire-label"
          data-wire={id}
          style={{ left: x, top: y }}
          data-no-pan=""
          data-pinned={isPinned ? "" : undefined}
        >
          {full === text || isPinned ? (
            chip
          ) : (
            <Hint side="top" label={<pre className="tip-value">{full}</pre>} render={chip} />
          )}
        </div>
        {isPinned ? (
          <PinnedValue
            wire={wire}
            prefix={prefix}
            value={value}
            labelOf={labelOf}
            x={x}
            top={bottom + PIN_GAP}
            onClose={() => onPin(null)}
          />
        ) : null}
      </Fragment>
    );
  });
}

function PinnedValue({
  wire,
  prefix,
  value,
  labelOf,
  x,
  top,
  onClose,
}: {
  readonly wire: Wire;
  readonly prefix: string;
  readonly value: JsonValue;
  readonly labelOf: (nodeId: string) => string;
  readonly x: number;
  readonly top: number;
  readonly onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(id);
  }, [copied]);
  const copy = () => {
    void navigator.clipboard.writeText(valueText(value)).then(() => setCopied(true));
  };
  return (
    <section
      className="pinned"
      aria-label="Pinned wire value"
      data-no-pan=""
      style={{ left: x, top }}
    >
      <header>
        <span className="pinned-title">
          {labelOf(`${prefix}${wire.from_node}`)} · <span className="mono">{wire.from_port}</span> →{" "}
          {labelOf(`${prefix}${wire.to_node}`)} · <span className="mono">{wire.to_port}</span>
        </span>
        <span className="pinned-actions">
          <IconTip
            icon={copied ? "check" : "copy"}
            label={copied ? "Copied" : "Copy value"}
            side="top"
            onClick={copy}
          />
          <IconTip icon="x" label="Close value" side="top" onClick={onClose} />
        </span>
      </header>
      <pre className="pinned-value">{valueText(value)}</pre>
    </section>
  );
}
