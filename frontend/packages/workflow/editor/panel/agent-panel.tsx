import type { ReactNode } from "react";
import { Field, SelectField, TextField } from "../../../../shell/ui/controls";
import { fieldProblem } from "../../model/problems";
import type { DerivedPorts, NodeOf, Problem, ValueSource } from "../../model/schema/workflow";
import { Advanced } from "../../view/advanced";
import { Section } from "../../view/section";
import { nodeRoles, useCatalog } from "../catalog";
import { agentAdvancedSummary, missingNames, wiredNames } from "./agent-logic";
import { OutputFields } from "./output-fields";
import { PromptEditor } from "./prompt-editor";
import { ChipPicker, ExpandableText } from "./sections";

type Props = {
  readonly node: NodeOf<"agent">;
  readonly ports: DerivedPorts;
  readonly sources: Readonly<Record<string, ValueSource>>;
  readonly problems: readonly Problem[];
  readonly inputs: ReactNode;
  readonly onChange: (node: NodeOf<"agent">) => void;
};

export function AgentPanel({ node, ports, sources, problems, inputs, onChange }: Props) {
  const catalog = useCatalog();
  const { settings } = node;
  const set = (patch: Partial<typeof settings>) =>
    onChange({ ...node, settings: { ...settings, ...patch } });
  const roles = nodeRoles(catalog.roles);
  const role = catalog.roles.find((entry) => entry.name === settings.role);
  const issue = (key: string) => fieldProblem(problems, node.id, ["settings", key]);
  return (
    <>
      <Section
        title="Task"
        action={
          <ExpandableText
            label="Task prompt"
            value={settings.user_prompt}
            onChange={(next) => set({ user_prompt: next })}
          />
        }
      >
        <PromptEditor
          label="Task prompt"
          value={settings.user_prompt}
          insertable={wiredNames(ports.inputs, sources)}
          missing={missingNames(ports.inputs, sources)}
          problem={issue("user_prompt")}
          onChange={(next) => set({ user_prompt: next })}
        />
      </Section>
      <Section title="Model">
        <Field problem={issue("role")} {...(role ? { hint: role.description } : {})}>
          <SelectField
            label="Model"
            value={settings.role}
            options={roles.map((entry) => ({ value: entry.name, label: entry.label }))}
            onChange={(next) => set({ role: next })}
          />
        </Field>
      </Section>
      <Section title="Skills">
        <ChipPicker
          label="Skills"
          hideLabel
          noun="skill"
          options={catalog.skills.map((skill) => ({
            value: skill.name,
            label: skill.name,
            description: skill.description,
          }))}
          value={settings.skills}
          onChange={(skills) => set({ skills: [...skills] })}
        />
      </Section>
      <OutputFields
        nodeId={node.id}
        fields={settings.output_fields}
        dataName={ports.outputs[0]?.name ?? "the node name"}
        decision={settings.role === "decision"}
        problems={problems}
        onChange={(fields) => set({ output_fields: [...fields] })}
      />
      {inputs}
      <Advanced summary={agentAdvancedSummary(settings)}>
        <div className="field">
          <div className="field-head">
            <span className="field-label">System prompt</span>
            <ExpandableText
              label="System prompt"
              value={settings.system_prompt}
              onChange={(next) => set({ system_prompt: next })}
            />
          </div>
          <TextField
            label="System prompt"
            value={settings.system_prompt}
            multiline
            onChange={(next) => set({ system_prompt: next })}
          />
        </div>
        <ChipPicker
          label="Extra tools"
          noun="tool"
          hint="Skills bring the tools they need. Add a tool here to give it to every run."
          options={catalog.tools.map((tool) => ({
            value: tool.name,
            label: tool.name,
            description: tool.description,
          }))}
          value={settings.tools}
          onChange={(tools) => set({ tools: [...tools] })}
        />
      </Advanced>
    </>
  );
}
