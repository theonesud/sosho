import type { JsonValue } from "../api/json";
import type { Wire } from "../api/schema";
import { type GraphLayout, wireEnds } from "../layout/layout";
import { wireKey } from "../state/workflow-ops";
import { IconTip, Tip } from "../ui/icons";
import type { RunData } from "./run-state";
import { tooltipText, valueText, wireLabel, wireValue } from "./values";

interface Props {
  readonly wires: readonly Wire[];
  readonly layout: GraphLayout;
  readonly run: RunData | undefined;
  readonly pinned: string | null;
  readonly labelOf: (nodeId: string) => string;
  readonly onPin: (id: string | null) => void;
}

export function WireLabels({ wires, layout, run, pinned, labelOf, onPin }: Props) {
  return wires.map((wire) => {
    const id = wireKey(wire);
    const ends = wireEnds(layout, wire);
    const value = wireValue(wire, run);
    if (!ends || value === undefined) return null;
    const mid = { x: (ends.from.x + ends.to.x) / 2, y: (ends.from.y + ends.to.y) / 2 };
    const isPinned = pinned === id;
    return (
      <div
        className="wire-badges wire-label"
        key={id}
        style={{ left: mid.x, top: mid.y }}
        data-no-pan=""
        data-pinned={isPinned ? "" : undefined}
      >
        <Tip
          side="top"
          name={`Value from ${labelOf(wire.from_node)}`}
          label={<pre className="tip-value">{tooltipText(value)}</pre>}
        >
          <button
            type="button"
            className="wire-chip"
            aria-label={`Value on wire from ${labelOf(wire.from_node)} ${wire.from_port}`}
            aria-pressed={isPinned}
            onClick={(event) => {
              event.stopPropagation();
              onPin(isPinned ? null : id);
            }}
          >
            {wireLabel(value)}
          </button>
        </Tip>
        {isPinned ? (
          <PinnedValue wire={wire} value={value} labelOf={labelOf} onClose={() => onPin(null)} />
        ) : null}
      </div>
    );
  });
}

function PinnedValue({
  wire,
  value,
  labelOf,
  onClose,
}: {
  readonly wire: Wire;
  readonly value: JsonValue;
  readonly labelOf: (nodeId: string) => string;
  readonly onClose: () => void;
}) {
  return (
    <section className="pinned float" aria-label="Pinned wire value" data-no-pan="">
      <header>
        <span className="pinned-title">
          {labelOf(wire.from_node)} {wire.from_port} to {labelOf(wire.to_node)} {wire.to_port}
        </span>
        <IconTip icon="x" label="Unpin value" side="top" onClick={onClose} />
      </header>
      <pre className="pinned-value">{valueText(value)}</pre>
    </section>
  );
}
