import { IconTip } from "../../../../shell/ui/primitives";
import { freshNamedType, NamedTypeList } from "../../forms/type-editor";
import type { NodeOf } from "../../model/schema/workflow";
import { TEXT } from "../../model/value-type";
import { Section } from "./sections";

type Props = {
  readonly node: NodeOf<"end">;
  readonly onChange: (node: NodeOf<"end">) => void;
};

export function EndPanel({ node, onChange }: Props) {
  const { outputs } = node.settings;
  return (
    <Section
      title="Workflow outputs"
      action={
        <IconTip
          icon="plus"
          label="Add workflow output"
          onClick={() =>
            onChange({
              ...node,
              settings: { outputs: [...outputs, { name: freshNamedType(outputs), type: TEXT }] },
            })
          }
        />
      }
    >
      <NamedTypeList
        items={outputs}
        label="Workflow output"
        addLabel="Add output"
        hideAdd
        collapsible
        emptyLabel="No outputs yet."
        onChange={(next) => onChange({ ...node, settings: { outputs: [...next] } })}
      />
    </Section>
  );
}
