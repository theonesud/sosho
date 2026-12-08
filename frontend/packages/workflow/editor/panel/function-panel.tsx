import { Button } from "@ui-sdk/react/button";
import type { ReactNode } from "react";
import { useState } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { SchemaForm } from "../../forms/schema-form";
import type { DerivedPorts, NodeOf } from "../../model/schema/workflow";
import { Advanced } from "../../view/advanced";
import { Section } from "../../view/section";
import { libraryLabel, useCatalog } from "../catalog";
import { type CodeChoice, CustomCodeDialog } from "./custom-code";
import {
  changedTuning,
  functionAdvancedSummary,
  startingSettings,
  tuningProperties,
} from "./function-logic";
import { OutputSlots } from "./slot-lists";

type Props = {
  readonly node: NodeOf<"function">;
  readonly ports: DerivedPorts;
  readonly inputs: ReactNode;
  readonly onChange: (node: NodeOf<"function">) => void;
};

const CUSTOM = "__custom__";

export function FunctionPanel({ node, ports, inputs, onChange }: Props) {
  const catalog = useCatalog();
  const [creating, setCreating] = useState(false);
  const { item, settings } = node.settings;
  const found = catalog.library.find((entry) => entry.id === item);
  const inline = item === "code:inline";
  const inlineCode = inline && typeof settings.code === "string" ? settings.code : "";
  const preview = inlineCode.split("\n").slice(0, 5).join("\n");
  const tuning = found === undefined ? {} : tuningProperties(item, found.settings_schema);
  const tuningCount = Object.keys(tuning).length;
  const choose = (choice: CodeChoice) => {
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
      <Section title="What it does">
        <Field label="Function" {...(found ? { hint: found.description } : {})}>
          <SelectField
            label="Function"
            value={item}
            options={options}
            onChange={(next) => {
              if (next === CUSTOM) {
                setCreating(true);
                return false;
              }
              const picked = catalog.library.find((entry) => entry.id === next);
              if (picked) {
                onChange({
                  ...node,
                  settings: {
                    item: picked.id,
                    settings: startingSettings(picked.id, picked.example_settings),
                  },
                });
              }
            }}
          />
        </Field>
        {inline ? (
          <div className="code-preview-card">
            {preview ? <pre className="code-preview">{preview}</pre> : null}
            <Button data-variant="secondary" onClick={() => setCreating(true)}>
              Edit code
            </Button>
          </div>
        ) : null}
      </Section>
      {inputs}
      <OutputSlots
        outputs={ports.outputs}
        hint="The values that this function gives back."
        empty="This function has no outputs."
      />
      {found !== undefined && tuningCount > 0 ? (
        <Advanced
          summary={functionAdvancedSummary(
            changedTuning(item, found.settings_schema, settings),
            tuningCount,
          )}
        >
          <SchemaForm
            schema={found.settings_schema}
            value={settings}
            onChange={(next) => onChange({ ...node, settings: { item, settings: { ...next } } })}
          />
        </Advanced>
      ) : null}
      <CustomCodeDialog
        open={creating}
        initialCode={inlineCode}
        onOpenChange={setCreating}
        onChoose={choose}
      />
    </>
  );
}
