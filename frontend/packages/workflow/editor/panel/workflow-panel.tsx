import { Button } from "@ui-sdk/react/button";
import { useEffect, useState } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { api } from "../../api/client";
import type { NodeOf, NodeUpdate, WorkflowSummary } from "../../model/schema/workflow";
import { pendingUpdate } from "../../model/workflow-ops";
import { Section } from "../../view/section";
import { useCatalog } from "../catalog";
import { freshWorkflows, subWorkflowChoices } from "./sub-workflow-choices";

type Props = {
  readonly node: NodeOf<"workflow">;
  readonly workflowId: string;
  readonly update: NodeUpdate | undefined;
  readonly onChange: (node: NodeOf<"workflow">) => void;
};

function useVersions(workflowId: string): readonly number[] {
  const [versions, setVersions] = useState<readonly number[]>([]);
  useEffect(() => {
    let live = true;
    setVersions([]);
    if (workflowId !== "") {
      api
        .versions(workflowId)
        .then((found) => live && setVersions(found.map((entry) => entry.version)))
        .catch(() => live && setVersions([]));
    }
    return () => {
      live = false;
    };
  }, [workflowId]);
  return versions;
}

function useWorkflows(): readonly WorkflowSummary[] {
  const catalog = useCatalog();
  const [fetched, setFetched] = useState<readonly WorkflowSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    api
      .listWorkflows()
      .then((found) => live && setFetched(found))
      .catch(() => live && setFetched(null));
    return () => {
      live = false;
    };
  }, []);
  return freshWorkflows(catalog.workflows, fetched);
}

export function WorkflowPanel({ node, workflowId, update, onChange }: Props) {
  const { settings } = node;
  const versions = useVersions(settings.workflow_id);
  const workflows = useWorkflows();
  const choices = subWorkflowChoices(workflows, workflowId);
  const latest = pendingUpdate(node, update);
  const picked = workflows.find((entry) => entry.id === settings.workflow_id);
  return (
    <Section title="Sub-workflow">
      <Field label="Workflow">
        <SelectField
          label="Workflow"
          value={settings.workflow_id}
          options={choices.map((entry) => ({ value: entry.id, label: entry.name }))}
          placeholder="Pick a workflow"
          onChange={(id) => {
            const found = workflows.find((entry) => entry.id === id);
            onChange({
              ...node,
              settings: { workflow_id: id, version: found?.latest_version ?? 0 },
            });
          }}
        />
      </Field>
      {settings.workflow_id === "" ? null : (
        <div className="field">
          <div className="field-head">
            <span className="field-label">Version</span>
            {picked?.latest_version !== null && picked?.latest_version !== undefined ? (
              <span className="latest-badge">Latest: v{picked.latest_version}</span>
            ) : null}
          </div>
          <SelectField
            label="Version"
            value={settings.version === 0 ? null : String(settings.version)}
            options={versions.map((version) => ({
              value: String(version),
              label: `Version ${version}`,
            }))}
            onChange={(next) =>
              onChange({ ...node, settings: { ...settings, version: Number(next) } })
            }
          />
        </div>
      )}
      {latest !== null ? (
        <div className="update-note">
          <span>Update available: version {latest}.</span>
          <Button
            data-variant="secondary"
            onClick={() => onChange({ ...node, settings: { ...settings, version: latest } })}
          >
            Use version {latest}
          </Button>
        </div>
      ) : null}
    </Section>
  );
}
