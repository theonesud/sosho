import { NamedTypeList } from "../../forms/type-editor";
import type { NodeOf } from "../../model/schema/workflow";
import { Section } from "./sections";

type Props = {
  readonly node: NodeOf<"end">;
  readonly onChange: (node: NodeOf<"end">) => void;
};

export function EndPanel({ node, onChange }: Props) {
  return (
    <Section title="Workflow outputs">
      <NamedTypeList
        items={node.settings.outputs}
        label="Workflow output"
        addLabel="Add output"
        onChange={(outputs) => onChange({ ...node, settings: { outputs: [...outputs] } })}
      />
    </Section>
  );
}
