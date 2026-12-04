import type { NodeOf } from "../../api/schema";
import { NamedTypeList } from "../../ui/type-editor";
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
