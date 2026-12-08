import { Field, SelectField, TextField } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import { freshNamedType, NamedTypeList } from "../../forms/type-editor";
import type { DerivedPorts, NodeOf } from "../../model/schema/workflow";
import { TEXT } from "../../model/value-type";
import { Section } from "../../view/section";
import { useCatalog } from "../catalog";
import { ChipPicker, ExpandableText } from "./sections";

type Props = {
  readonly node: NodeOf<"agent">;
  readonly ports: DerivedPorts;
  readonly onChange: (node: NodeOf<"agent">) => void;
};

export function AgentPanel({ node, ports, onChange }: Props) {
  const catalog = useCatalog();
  const { settings } = node;
  const set = (patch: Partial<typeof settings>) =>
    onChange({ ...node, settings: { ...settings, ...patch } });
  const role = catalog.roles.find((entry) => entry.name === settings.role);
  return (
    <>
      <Section title="Model">
        <Field label="Role" hint={role?.description}>
          <SelectField
            label="Role"
            value={settings.role}
            options={catalog.roles.map((entry) => ({ value: entry.name, label: entry.name }))}
            onChange={(next) => set({ role: next })}
          />
        </Field>
      </Section>
      <Section title="Prompts">
        <div className="field">
          <div className="field-head">
            <span className="field-label">System prompt</span>
            <div className="field-actions">
              <SelectField
                label="Prebuilt system prompt"
                value={null}
                options={catalog.prompts.map((prompt) => ({
                  value: prompt.name,
                  label: prompt.name,
                }))}
                placeholder="Use template"
                onChange={(name) => {
                  const picked = catalog.prompts.find((prompt) => prompt.name === name);
                  if (!picked) return;
                  set({ system_prompt: picked.text });
                }}
              />
              <ExpandableText
                label="System prompt"
                value={settings.system_prompt}
                onChange={(next) => set({ system_prompt: next })}
              />
            </div>
          </div>
          <TextField
            label="System prompt"
            value={settings.system_prompt}
            multiline
            onChange={(next) => set({ system_prompt: next })}
          />
        </div>
        <div className="field">
          <div className="field-head">
            <span className="field-label">User prompt</span>
            <ExpandableText
              label="User prompt"
              value={settings.user_prompt}
              onChange={(next) => set({ user_prompt: next })}
            />
          </div>
          <TextField
            label="User prompt"
            value={settings.user_prompt}
            multiline
            onChange={(next) => set({ user_prompt: next })}
          />
        </div>
        {ports.inputs.length > 0 ? (
          <div className="prompt-vars">
            <span className="field-hint">Detected inputs:</span>
            {ports.inputs.map((port) => (
              <span className="var-pill" key={port.name}>
                {`{${port.name}}`}
              </span>
            ))}
          </div>
        ) : (
          <span className="field-hint">Each {"{name}"} makes an input.</span>
        )}
      </Section>
      <Section title="Skills and tools">
        <ChipPicker
          label="Skills"
          noun="skill"
          options={catalog.skills.map((skill) => ({ value: skill.name, label: skill.name }))}
          value={settings.skills}
          onChange={(skills) => set({ skills: [...skills] })}
        />
        <ChipPicker
          label="Tools"
          noun="tool"
          options={catalog.tools.map((tool) => ({ value: tool.name, label: tool.name }))}
          value={settings.tools}
          onChange={(tools) => set({ tools: [...tools] })}
        />
      </Section>
      <Section
        title="Output fields"
        action={
          <IconTip
            icon="plus"
            label="Add output field"
            onClick={() =>
              set({
                output_fields: [
                  ...settings.output_fields,
                  { name: freshNamedType(settings.output_fields), type: TEXT },
                ],
              })
            }
          />
        }
      >
        {settings.output_fields.length === 0 ? (
          <p className="muted">
            {settings.role === "decision"
              ? "This role needs output fields."
              : `The node gives one output named ${ports.outputs[0]?.name ?? "after its name"}.`}
          </p>
        ) : null}
        <NamedTypeList
          items={settings.output_fields}
          label="Output field"
          addLabel="Add output field"
          hideAdd
          collapsible
          onChange={(fields) => set({ output_fields: [...fields] })}
        />
      </Section>
    </>
  );
}
