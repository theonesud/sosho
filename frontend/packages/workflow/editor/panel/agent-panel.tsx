import { Field, SelectField, TextField } from "../../../../shell/ui/controls";
import { NamedTypeList } from "../../forms/type-editor";
import type { NodeOf } from "../../model/schema/workflow";
import { useCatalog } from "../catalog";
import { basedOnLabel } from "./based-on";
import { ChipPicker, Section } from "./sections";

type Props = {
  readonly node: NodeOf<"agent">;
  readonly onChange: (node: NodeOf<"agent">) => void;
};

export function AgentPanel({ node, onChange }: Props) {
  const catalog = useCatalog();
  const { settings } = node;
  const set = (patch: Partial<typeof settings>) =>
    onChange({ ...node, settings: { ...settings, ...patch } });
  const basedOn = basedOnLabel(settings.prompt_base, settings.system_prompt, catalog.prompts);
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
        <Field
          label="System prompt"
          hint={
            basedOn ? <span className="based-on">{basedOn}</span> : "Each {name} makes an input."
          }
        >
          <SelectField
            label="Prebuilt system prompt"
            value={null}
            options={catalog.prompts.map((prompt) => ({ value: prompt.name, label: prompt.name }))}
            placeholder="Start from a prebuilt prompt"
            onChange={(name) => {
              const picked = catalog.prompts.find((prompt) => prompt.name === name);
              if (!picked) return;
              set({ system_prompt: picked.text, prompt_base: picked.name });
            }}
          />
          <TextField
            label="System prompt"
            value={settings.system_prompt}
            multiline
            onChange={(next) =>
              set({ system_prompt: next, ...(next === "" ? { prompt_base: null } : {}) })
            }
          />
        </Field>
        <Field label="User prompt" hint="Each {name} makes an input.">
          <TextField
            label="User prompt"
            value={settings.user_prompt}
            multiline
            onChange={(next) => set({ user_prompt: next })}
          />
        </Field>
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
      <Section title="Output fields">
        {settings.output_fields.length === 0 ? (
          <p className="muted">
            {settings.role === "decision"
              ? "This role needs output fields."
              : "The node gives one output named answer."}
          </p>
        ) : null}
        <NamedTypeList
          items={settings.output_fields}
          label="Output field"
          addLabel="Add output field"
          onChange={(fields) => set({ output_fields: [...fields] })}
        />
      </Section>
    </>
  );
}
