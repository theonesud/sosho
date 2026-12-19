import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { type ReactNode, useMemo, useState } from "react";
import { ApiError, api, inputProblems, workflowProblems } from "../api/client";
import { type FormValues, initialValues, problemsByPort, submitValues } from "../forms/forms";
import { TypedForm } from "../forms/typed-form";
import type { Workflow } from "../model/schema/workflow";
import { type StartSnapshot, startFields, startSnapshot } from "../parts/start-snapshot";
import { RunButton, runButtonView } from "./run-button";

export interface RunControlProps {
  readonly workflow: Workflow;
  readonly version: number;
  readonly needsSave: boolean;
  readonly save: () => Promise<number | null>;
  readonly disabledReason: string | null;
  readonly onStarted: (runId: string) => void;
  readonly onRefused: () => void;
  readonly onError: (message: string) => void;
  readonly trigger?: (open: {
    readonly click: () => void;
    readonly blocked: string | null;
  }) => ReactNode;
}

export function RunControl(props: RunControlProps) {
  const { workflow, version, needsSave, save, disabledReason, onStarted, onRefused, onError } =
    props;
  const liveFields = useMemo(() => startFields(workflow), [workflow]);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<StartSnapshot>({ fields: [], note: "" });
  const fields = shown.fields;
  const [values, setValues] = useState<FormValues>({});
  const [byField, setByField] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [general, setGeneral] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const required = useMemo(
    () => new Set(fields.filter((field) => field.required).map((field) => field.name)),
    [fields],
  );

  const show = () => {
    const snapshot = startSnapshot(workflow, version, needsSave);
    setShown(snapshot);
    setValues(initialValues(snapshot.fields));
    setByField(new Map());
    setGeneral([]);
    setOpen(true);
  };

  const refuse = (error: ApiError) => {
    const ports = inputProblems(error);
    const found = workflowProblems(error);
    setByField(problemsByPort(ports));
    setGeneral([error.message, ...found.map((item) => item.message)]);
    if (found.length > 0) onRefused();
  };

  const start = async (given: FormValues) => {
    setBusy(true);
    try {
      const target = needsSave ? await save() : version;
      if (target === null) return;
      const made = await api.startRun(workflow.id, target, submitValues(given));
      setOpen(false);
      onStarted(made.run_id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) refuse(error);
      else {
        const message = error instanceof Error ? error.message : "The run did not start.";
        setGeneral([message]);
        onError(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const click = () => (liveFields.length === 0 ? void start({}) : show());
  const view = runButtonView({
    runMode: false,
    needsSave,
    blocked: disabledReason,
    starting: busy,
  });

  return (
    <>
      {props.trigger ? (
        props.trigger({ click, blocked: disabledReason })
      ) : (
        <RunButton view={view} starting={busy} onClick={click} />
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Run this workflow</DialogTitle>
          <DialogDescription>{shown.note}</DialogDescription>
          <TypedForm
            fields={fields}
            values={values}
            problems={byField}
            required={required}
            onChange={(name, value) => setValues({ ...values, [name]: value })}
          />
          {general.length > 0 ? (
            <ul className="problem-list" role="alert">
              {general.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}
          <div className="dialog-actions">
            <DialogClose>Cancel</DialogClose>
            <Button data-variant="primary" disabled={busy} onClick={() => void start(values)}>
              {busy ? "Starting" : "Start run"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
