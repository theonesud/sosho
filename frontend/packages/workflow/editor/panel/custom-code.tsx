import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { useEffect, useRef, useState } from "react";
import { singleFlight } from "../../../../shell/lib/single-flight";
import { TextField } from "../../../../shell/ui/controls";
import { ApiError, api, codeProblems } from "../../api/client";
import type { FunctionSignature } from "../../model/derive/derive";
import type { JsonValue } from "../../model/schema/json";
import type { CodeParse, Port } from "../../model/schema/workflow";
import { typeLabel } from "../../model/value-type";
import { signatureOfParse } from "../use-signatures";

export interface CodeChoice {
  readonly item: string;
  readonly settings: Readonly<Record<string, JsonValue>>;
  readonly signature: FunctionSignature;
}

interface Props {
  readonly open: boolean;
  readonly initialCode: string;
  readonly onOpenChange: (open: boolean) => void;
  readonly onChoose: (choice: CodeChoice) => void;
}

type Parsed =
  | { readonly kind: "none" }
  | { readonly kind: "busy" }
  | { readonly kind: "done"; readonly parse: CodeParse };

function PortList({ title, ports }: { readonly title: string; readonly ports: readonly Port[] }) {
  return (
    <div className="parse-ports">
      <span className="field-label">{title}</span>
      {ports.length === 0 ? <span className="muted">None</span> : null}
      {ports.map((port) => (
        <span className="parse-port" key={port.name}>
          {port.name} <span className="port-card-type">{typeLabel(port.type)}</span>
        </span>
      ))}
    </div>
  );
}

export function CustomCodeDialog({ open, initialCode, onOpenChange, onChoose }: Props) {
  const [code, setCode] = useState(initialCode);
  const [parsed, setParsed] = useState<Parsed>({ kind: "none" });
  const [description, setDescription] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) {
      setCode(initialCode);
      setParsed({ kind: "none" });
      setFailure(null);
    }
  }, [open, initialCode]);

  const check = async () => {
    setParsed({ kind: "busy" });
    setFailure(null);
    try {
      setParsed({ kind: "done", parse: await api.parseCode(code) });
    } catch (error) {
      setParsed({ kind: "none" });
      setFailure(error instanceof Error ? error.message : "The check failed.");
    }
  };

  const addNow = async (parse: CodeParse) => {
    if (parse.function === null) return;
    try {
      const saved = await api.saveCode(parse.function, parse.function, description, code);
      onChoose({
        item: saved.item,
        settings: { version: saved.version },
        signature: {
          inputs: saved.inputs,
          outputs: saved.outputs,
          problems: [],
        },
      });
      onOpenChange(false);
    } catch (error) {
      const detail = error instanceof ApiError ? codeProblems(error).join(" ") : "";
      setFailure(`${error instanceof Error ? error.message : "The save failed."} ${detail}`.trim());
    }
  };
  const latestAdd = useRef(addNow);
  latestAdd.current = addNow;
  const [add] = useState(() =>
    singleFlight((parse: CodeParse) => latestAdd.current(parse), setSaving),
  );

  const parse = parsed.kind === "done" ? parsed.parse : null;
  const ok = parse !== null && parse.problems.length === 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent className="code-dialog">
        <DialogTitle>Custom code</DialogTitle>
        <DialogDescription>
          Paste one Python function with type hints. Each parameter becomes an input.
        </DialogDescription>
        <TextField
          label="Python code"
          value={code}
          multiline
          mono
          onChange={(next) => {
            setCode(next);
            setParsed({ kind: "none" });
          }}
        />
        {parse && parse.problems.length > 0 ? (
          <ul className="problem-list" aria-label="Code problems">
            {parse.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        {ok ? (
          <>
            <PortList title="Inputs" ports={parse.inputs} />
            <PortList title="Outputs" ports={parse.outputs} />
            <TextField
              label="Library description"
              value={description}
              placeholder="Description for the library"
              onChange={setDescription}
            />
          </>
        ) : null}
        {failure ? <p className="form-error">{failure}</p> : null}
        <div className="dialog-actions">
          <DialogClose>Cancel</DialogClose>
          {ok ? (
            <>
              <Button
                onClick={() => {
                  onChoose({
                    item: "code:inline",
                    settings: { code },
                    signature: signatureOfParse(parse),
                  });
                  onOpenChange(false);
                }}
              >
                Use only in this workflow
              </Button>
              <Button data-variant="primary" disabled={saving} onClick={() => void add(parse)}>
                {saving ? "Adding" : "Add to library"}
              </Button>
            </>
          ) : (
            <Button
              data-variant="primary"
              disabled={code.trim() === "" || parsed.kind === "busy"}
              onClick={() => void check()}
            >
              Check code
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
