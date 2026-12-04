import { Button } from "@ui-sdk/react/button";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import type { NodeOf, NodeUpdate } from "../../api/schema";
import { Field, SelectField } from "../../ui/controls";
import { useCatalog } from "../catalog";
import { Section } from "./sections";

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
        .then((found) => live && setVersions(found))
        .catch(() => live && setVersions([]));
    }
    return () => {
      live = false;
    };
  }, [workflowId]);
  return versions;
}

export function WorkflowPanel({ node, workflowId, update, onChange }: Props) {
  const catalog = useCatalog();
  const { settings } = node;
  const versions = useVersions(settings.workflow_id);
  const choices = catalog.workflows.filter(
    (entry) => entry.id !== workflowId && entry.latest_version !== null,
  );
  const picked = catalog.workflows.find((entry) => entry.id === settings.workflow_id);
  return (
    <Section title="Sub-workflow">
      <Field label="Workflow">
        <SelectField
          label="Workflow"
          value={settings.workflow_id}
          options={choices.map((entry) => ({ value: entry.id, label: entry.name }))}
          placeholder="Pick a workflow"
          onChange={(id) => {
            const found = catalog.workflows.find((entry) => entry.id === id);
            onChange({
              ...node,
              settings: { workflow_id: id, version: found?.latest_version ?? 0 },
            });
          }}
        />
      </Field>
      {settings.workflow_id === "" ? null : (
        <Field
          label="Version"
          hint={picked ? `Latest is ${picked.latest_version ?? "none"}.` : undefined}
        >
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
        </Field>
      )}
      {update?.update_available && update.latest_version !== null ? (
        <div className="update-note">
          <span>Update available: version {update.latest_version}.</span>
          <Button
            data-variant="secondary"
            onClick={() =>
              onChange({
                ...node,
                settings: { ...settings, version: update.latest_version ?? settings.version },
              })
            }
          >
            Use version {update.latest_version}
          </Button>
        </div>
      ) : null}
    </Section>
  );
}
