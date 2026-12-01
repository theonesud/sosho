import { Button } from "@ui-sdk/react/button";
import { useEffect, useId, useState } from "react";
import { listVersions } from "../api/client";
import { messageOf } from "../message-of";
import { SingleSelect } from "./controls";

interface VersionControlProps {
  readonly label: string;
  readonly workflowId: string;
  readonly value: number | null;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}

type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly versions: readonly number[] };

export function versionChoices(
  loaded: readonly number[],
  current: number | null,
): readonly number[] {
  const all = current === null || loaded.includes(current) ? loaded : [...loaded, current];
  return [...all].sort((a, b) => b - a);
}

function useVersionList(workflowId: string) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt reruns the load
  useEffect(() => {
    const controller = new AbortController();
    setLoaded({ kind: "loading" });
    listVersions(workflowId, controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return;
        setLoaded({ kind: "ready", versions: items.map((item) => item.version) });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          kind: "failed",
          message: messageOf(error),
        });
      },
    );
    return () => controller.abort();
  }, [workflowId, attempt]);
  return { loaded, retry: () => setAttempt((count) => count + 1) };
}

export function VersionControl({
  label,
  workflowId,
  value,
  disabled,
  onChange,
}: VersionControlProps) {
  const { loaded, retry } = useVersionList(workflowId);
  const errorId = useId();

  const versions = loaded.kind === "ready" ? loaded.versions : [];
  const choices = versionChoices(versions, value);
  const latest = Math.max(0, ...versions);
  const labelOf = (text: string) =>
    Number(text) === latest ? `Version ${text} (latest)` : `Version ${text}`;
  return (
    <>
      <SingleSelect
        label={label}
        value={value === null ? "" : String(value)}
        options={choices.map(String)}
        optional={false}
        emptyLabel="Choose a version"
        disabled={disabled}
        labelOf={labelOf}
        describedBy={loaded.kind === "failed" ? errorId : undefined}
        onChange={(next) => {
          if (next !== null) onChange(Number(next));
        }}
      />
      {loaded.kind === "failed" ? (
        <span className="form-error" id={errorId} role="alert">
          Could not load the versions. {loaded.message}
          <Button data-variant="ghost" onClick={retry}>
            Retry
          </Button>
        </span>
      ) : null}
    </>
  );
}
