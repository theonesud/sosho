import { Button } from "@ui-sdk/react/button";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Field, SelectField } from "../../../../shell/ui/controls";
import { api } from "../../api/client";
import type {
  DerivedPorts,
  NodeOf,
  NodeUpdate,
  WorkflowSummary,
} from "../../model/schema/workflow";
import { pendingUpdate } from "../../model/workflow-ops";
import { Advanced } from "../../view/advanced";
import { Section } from "../../view/section";
import { useCatalog } from "../catalog";
import { OutputSlots } from "./slot-lists";
import { freshWorkflows, subWorkflowChoices } from "./sub-workflow-choices";
import {
  LATEST,
  versionChoice,
  versionFromChoice,
  workflowAdvancedSummary,
} from "./workflow-logic";

type Props = {
  readonly node: NodeOf<"workflow">;
  readonly workflowId: string;
  readonly ports: DerivedPorts;
  readonly update: NodeUpdate | undefined;
  readonly inputs: ReactNode;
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

export function WorkflowPanel({ node, workflowId, ports, update, inputs, onChange }: Props) {
  const { settings } = node;
  const versions = useVersions(settings.workflow_id);
  const workflows = useWorkflows();
  const choices = subWorkflowChoices(workflows, workflowId);
  const latest = pendingUpdate(node, update);
  const picked = workflows.find((entry) => entry.id === settings.workflow_id);
  const chosen = settings.workflow_id !== "";
  return (
    <>
      <Section title="What it does">
        <Field label="Workflow">
          <SelectField
            label="Workflow"
            value={chosen ? settings.workflow_id : null}
            options={choices.map((entry) => ({ value: entry.id, label: entry.name }))}
            placeholder="Pick a workflow"
            onChange={(id) => onChange({ ...node, settings: { workflow_id: id, version: null } })}
          />
        </Field>
        {picked?.description ? <p className="muted">{picked.description}</p> : null}
      </Section>
      {inputs}
      <OutputSlots
        outputs={ports.outputs}
        hint="The End outputs of the workflow."
        empty="Pick a workflow to see its outputs."
      />
      {chosen ? (
        <Advanced summary={workflowAdvancedSummary(settings.version)}>
          <Field
            label="Version"
            hint={
              settings.version === null
                ? "The node follows the latest version."
                : "The node stays on this version."
            }
          >
            <SelectField
              label="Version"
              value={versionChoice(settings.version)}
              options={[
                {
                  value: LATEST,
                  label:
                    picked?.latest_version == null
                      ? "Latest version"
                      : `Latest version (now ${picked.latest_version})`,
                },
                ...versions.map((version) => ({
                  value: String(version),
                  label: `Pin to version ${version}`,
                })),
              ]}
              onChange={(next) =>
                onChange({ ...node, settings: { ...settings, version: versionFromChoice(next) } })
              }
            />
          </Field>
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
        </Advanced>
      ) : null}
    </>
  );
}
