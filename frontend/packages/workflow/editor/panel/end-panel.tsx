import type { DerivedPorts, Wire } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";

type Props = {
  readonly nodeId: string;
  readonly ports: DerivedPorts;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly onSelectNode: (nodeId: string) => void;
};

export function EndPanel({ nodeId, ports, wires, labelOf, onSelectNode }: Props) {
  return (
    <Section title="Outputs" hint="The workflow gives back each value that a wire brings here.">
      {ports.inputs.length === 0 ? (
        <p className="muted">Connect a wire to End to make a workflow output.</p>
      ) : (
        <div className="output-list">
          {ports.inputs.map((port) => {
            const wire = wires.find((w) => w.to_node === nodeId && w.to_port === port.name);
            return (
              <div className="output-row" key={port.name}>
                <span className="summary-name">{port.name}</span>
                <span className="summary-meta">{typeLabel(port.type)}</span>
                {wire ? (
                  <button
                    type="button"
                    className="source-link"
                    onClick={() => onSelectNode(wire.from_node)}
                  >
                    from {labelOf(wire.from_node)} → {wire.from_port}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
