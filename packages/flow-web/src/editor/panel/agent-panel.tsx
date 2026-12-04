import type { NodeOf } from "../../api/schema";
import { Field, SelectField, TextField } from "../../ui/controls";
import { NamedTypeList } from "../../ui/type-editor";
import { useCatalog } from "../catalog";
import { ChipPicker, Section } from "./sections";

type Props = {
  readonly node: NodeOf<"agent">;
  readonly basedOn: string | undefined;
  readonly onChange: (node: NodeOf<"agent">) => void;
  readonly onBasedOn: (name: string) => void;
};

export function AgentPanel({ node, basedOn, onChange, onBasedOn }: Props) {
  const catalog = useCatalog();
  const { settings } = node;
  const set = (patch: Partial<typeof settings>) =>
    onChange({ ...node, settings: { ...settings, ...patch } });
  const origin =
    basedOn !== undefined
      ? catalog.prompts.find((prompt) => prompt.name === basedOn)
      : catalog.prompts.find((prompt) => prompt.text === settings.system_prompt);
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
            origin ? (
              <span className="based-on">
                based on: {origin.name}
                {origin.text === settings.system_prompt ? "" : " (changed)"}
              </span>
            ) : (
              "Each {name} makes an input."
            )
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
              onBasedOn(picked.name);
              set({ system_prompt: picked.text });
            }}
          />
          <TextField
            label="System prompt"
            value={settings.system_prompt}
            multiline
            onChange={(next) => set({ system_prompt: next })}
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
