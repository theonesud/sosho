import { Button } from "@ui-sdk/react/button";
import { useMemo, useState } from "react";
import { ApiError, api, replyProblems } from "../api/client";
import { type FormValues, initialValues, problemsByField, submitValues } from "../forms/forms";
import { TypedForm } from "../forms/typed-form";
import type { HumanRequest } from "../model/schema/run";

interface Props {
  readonly request: HumanRequest;
  readonly onDone: () => void;
}

export function HumanForm({ request, onDone }: Props) {
  const fields = useMemo(
    () =>
      request.fields.map((field) => ({ name: field.name, type: field.type, initial: field.value })),
    [request.fields],
  );
  const [values, setValues] = useState<FormValues>(() => initialValues(fields));
  const [problems, setProblems] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const locked = busy || sent;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      setSent(true);
      onDone();
    } catch (error) {
      if (error instanceof ApiError && error.code === "reply_invalid") {
        const found = problemsByField(replyProblems(error));
        const known = new Set(fields.map((field) => field.name));
        const loose = [...found].filter(([name]) => !known.has(name)).flatMap(([, list]) => list);
        setProblems(found);
        setFailure(loose.length > 0 ? loose.join(" ") : "Fix the marked fields.");
      } else {
        setFailure(error instanceof Error ? error.message : "The answer was not sent.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="human-form" aria-label="Human request">
      <p className="human-message">{request.message}</p>
      <TypedForm
        fields={fields}
        values={values}
        problems={problems}
        onChange={(name, value) => {
          setValues({ ...values, [name]: value });
          setProblems(new Map());
        }}
      />
      {failure ? (
        <p className="form-error" role="alert">
          {failure}
        </p>
      ) : null}
      <div className="dialog-actions">
        {request.allow_reject ? (
          <Button
            data-variant="danger"
            disabled={locked}
            onClick={() => void run(() => api.reject(request.id))}
          >
            Reject
          </Button>
        ) : null}
        <Button
          data-variant="primary"
          disabled={locked}
          onClick={() => void run(() => api.reply(request.id, submitValues(values)))}
        >
          Submit
        </Button>
      </div>
    </section>
  );
}
