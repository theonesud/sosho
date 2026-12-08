import type { Port } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";
import { Section } from "../../view/section";

export function OutputSlots({
  outputs,
  hint,
  empty,
}: {
  readonly outputs: readonly Port[];
  readonly hint: string;
  readonly empty: string;
}) {
  return (
    <Section title="Outputs" hint={hint}>
      {outputs.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <div className="output-list">
          {outputs.map((port) => (
            <div className="output-row" key={port.name}>
              <span className="summary-name">{port.name}</span>
              <span className="summary-meta">{typeLabel(port.type)}</span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
