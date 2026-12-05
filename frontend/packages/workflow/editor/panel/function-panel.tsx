import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { SchemaForm } from "../../forms/schema-form";
import type { FunctionSignature } from "../../model/derive/derive";
import type { NodeOf } from "../../model/schema/workflow";
import { libraryLabel, useCatalog } from "../catalog";
import { functionKey } from "../use-signatures";
import { type CodeChoice, CustomCodeDialog } from "./custom-code";
import { Section } from "./sections";

type Props = {
  readonly node: NodeOf<"function">;
  readonly onChange: (node: NodeOf<"function">) => void;
  readonly onSignature: (key: string, signature: FunctionSignature) => void;
};

const CUSTOM = "__custom__";

export function FunctionPanel({ node, onChange, onSignature }: Props) {
  const catalog = useCatalog();
  const [creating, setCreating] = useState(false);
  const { item, settings } = node.settings;
  const found = catalog.library.find((entry) => entry.id === item);
  const inline = item === "code:inline";
  const choose = (choice: CodeChoice) => {
    const key = functionKey(choice.item, choice.settings);
    if (key) onSignature(key, choice.signature);
    onChange({ ...node, settings: { item: choice.item, settings: { ...choice.settings } } });
    void catalog.refreshLibrary();
  };
  const options = [
    ...catalog.library.map((entry) => ({ value: entry.id, label: libraryLabel(entry) })),
    ...(inline ? [{ value: "code:inline", label: "Custom code in this workflow" }] : []),
    { value: CUSTOM, label: "Create custom" },
  ];
  return (
    <>
      <Section title="Function">
        <Field label="Library item" hint={found?.description}>
          <SelectField
            label="Library item"
            value={item}
            options={options}
            onChange={(next) => {
              if (next === CUSTOM) {
                setCreating(true);
                return;
              }
              const picked = catalog.library.find((entry) => entry.id === next);
              if (picked) {
                onChange({
                  ...node,
                  settings: { item: picked.id, settings: { ...picked.example_settings } },
                });
              }
            }}
          />
        </Field>
        {inline ? <Button onClick={() => setCreating(true)}>Edit custom code</Button> : null}
      </Section>
      {found && !inline ? (
        <Section title="Settings">
          <SchemaForm
            schema={found.settings_schema}
            value={settings}
            onChange={(next) => onChange({ ...node, settings: { item, settings: { ...next } } })}
          />
        </Section>
      ) : null}
      <CustomCodeDialog
        open={creating}
        initialCode={inline && typeof settings.code === "string" ? settings.code : ""}
        onOpenChange={setCreating}
        onChoose={choose}
      />
    </>
  );
}
