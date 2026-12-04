import { Fragment, useEffect } from "react";
import type { JsonValue } from "../api/json";
import type { Wire } from "../api/schema";
import { type GraphLayout, type Point, type Rect, wireEnds } from "../layout/layout";
import { wireKey } from "../state/workflow-ops";
import { IconTip, Tip } from "../ui/icons";
import { labelObstacles, placeLabels } from "./label-layout";
import type { LabelScope } from "./scope-view";
import { tooltipText, valueText, wireLabel, wireValue } from "./values";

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
  readonly ends: { readonly from: Point; readonly to: Point };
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
        x: (ends.from.x + ends.to.x) / 2,
        y: (ends.from.y + ends.to.y) / 2,
        value,
        text: wireLabel(value),
        bottom,
        ends: { from: ends.from, to: ends.to },
        blocked,
      });
    }
  }
  const spots = placeLabels(
    raw.map((item) => ({ id: item.id, ...item.ends, text: item.text, blocked: item.blocked })),
  );
  return raw.map((item) => ({ ...item, ...(spots.get(item.id) ?? { x: item.x, y: item.y }) }));
}

export function WireLabels({ scopes, layout, pinned, labelOf, onPin }: Props) {
  return placedLabels(scopes, layout).map(({ wire, prefix, id, x, y, value, text, bottom }) => {
    const isPinned = pinned === id;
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
          style={{ left: x, top: y }}
          data-no-pan=""
          data-pinned={isPinned ? "" : undefined}
        >
          {full === text ? (
            chip
          ) : (
            <Tip
              side="top"
              name={`Value from ${labelOf(`${prefix}${wire.from_node}`)}`}
              label={<pre className="tip-value">{full}</pre>}
            >
              {chip}
            </Tip>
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <section
      className="pinned"
      aria-label="Pinned wire value"
      data-no-pan=""
      style={{ left: x, top }}
    >
      <header>
        <span className="pinned-title">
          {labelOf(`${prefix}${wire.from_node}`)} {wire.from_port} to{" "}
          {labelOf(`${prefix}${wire.to_node}`)} {wire.to_port}
        </span>
        <IconTip icon="x" label="Close value" side="top" onClick={onClose} />
      </header>
      <pre className="pinned-value">{valueText(value)}</pre>
    </section>
  );
}
