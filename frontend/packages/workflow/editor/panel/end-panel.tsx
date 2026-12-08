import type { DerivedPorts } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";

type Props = { readonly ports: DerivedPorts };

export function EndPanel({ ports }: Props) {
  return (
    <Section title="Workflow outputs">
      {ports.inputs.length === 0 ? (
        <p className="muted">Draw a wire to this node. Each wire gives one output.</p>
      ) : (
        <div className="parse-ports">
          {ports.inputs.map((port) => (
            <span className="parse-port" key={port.name}>
              {port.name} <span className="port-card-type">{typeLabel(port.type)}</span>
            </span>
          ))}
        </div>
      )}
    </Section>
  );
}
