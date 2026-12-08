import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { Callout } from "../../../shell/ui/callout";
import { runFileUrl } from "../api/client";
import type { JsonValue } from "../model/schema/json";
import type { RunFile } from "../model/schema/run";
import { FocusView } from "../view/focus-view";
import { Section } from "../view/section";
import { emptyOutputsText, fileKind, formatSize, prettyJson } from "./run-facts";
import { useFiles, useFileText } from "./use-files";
import { Values } from "./value-rows";

interface Props {
  readonly runId: string;
  readonly open: boolean;
  readonly outputs: Readonly<Record<string, JsonValue>>;
  readonly running: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

function FileBody({ runId, file }: { readonly runId: string; readonly file: RunFile }) {
  const kind = fileKind(file);
  const url = runFileUrl(runId, file.path);
  const text = useFileText(runId, kind === "text" || kind === "json" ? file.path : null);
  if (kind === "image") return <img className="focus-image" src={url} alt={file.name} />;
  if (kind === "download") {
    return (
      <p>
        This file type does not open here.{" "}
        <a href={url} download={file.name}>
          Download {file.name}
        </a>
      </p>
    );
  }
  if (text.kind === "loading") return <p className="muted">Loading the file</p>;
  if (text.kind === "failed") {
    return (
      <Callout tone="danger" title="The file did not load.">
        {text.message}
      </Callout>
    );
  }
  return <pre className="focus-text">{kind === "json" ? prettyJson(text.value) : text.value}</pre>;
}

function Files({
  runId,
  open,
  onPick,
}: {
  runId: string;
  open: boolean;
  onPick: (f: RunFile) => void;
}) {
  const [tick, setTick] = useState(0);
  const files = useFiles(runId, open, tick);
  return (
    <Section title="Files">
      {files.kind === "loading" ? <p className="muted">Loading files</p> : null}
      {files.kind === "failed" ? (
        <Callout tone="danger" title="The files did not load.">
          {files.message}
          <Button data-variant="secondary" onClick={() => setTick((n) => n + 1)}>
            Retry
          </Button>
        </Callout>
      ) : null}
      {files.kind === "ready" && files.value.length === 0 ? (
        <p className="muted">This run made no files.</p>
      ) : null}
      {files.kind === "ready" && files.value.length > 0 ? (
        <ul className="results-list" aria-label="Run files">
          {files.value.map((file) => (
            <li key={file.path}>
              <button type="button" className="results-file" onClick={() => onPick(file)}>
                <span className="results-name">{file.path}</span>
                <span className="results-meta">{formatSize(file.size)}</span>
                <span className="results-meta">{formatTimestamp(file.modified_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  );
}

export function Results({ runId, open, outputs, running, onOpenChange }: Props) {
  const [file, setFile] = useState<RunFile | null>(null);
  const close = (next: boolean) => {
    if (!next) setFile(null);
    onOpenChange(next);
  };
  const hasOutputs = Object.keys(outputs).length > 0;
  return (
    <FocusView
      open={open}
      title={file ? file.path : "Results"}
      actions={
        file ? (
          <Button data-variant="secondary" onClick={() => setFile(null)}>
            Back to results
          </Button>
        ) : undefined
      }
      onOpenChange={close}
    >
      {file ? (
        <FileBody runId={runId} file={file} />
      ) : (
        <>
          {hasOutputs ? (
            <Values title="Outputs" values={outputs} />
          ) : (
            <Section title="Outputs">
              <p className="muted">{emptyOutputsText(running)}</p>
            </Section>
          )}
          <Files runId={runId} open={open} onPick={setFile} />
        </>
      )}
    </FocusView>
  );
}
