import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { FunctionSignature, Resolver, WorkflowSignature } from "../model/derive/derive";
import { asPort } from "../model/derive/derive";
import type { JsonValue } from "../model/schema/json";
import type { CodeParse, LibraryItem, Workflow, WorkflowNode } from "../model/schema/workflow";

const INLINE = "code:inline";
const CODE_PREFIX = "code:";

export function functionKey(
  item: string,
  settings: Readonly<Record<string, JsonValue>>,
): string | null {
  if (item === INLINE) {
    return typeof settings.code === "string" ? `${INLINE}|${settings.code}` : null;
  }
  if (item.startsWith(CODE_PREFIX) && typeof settings.version === "number") {
    return `${item}@${settings.version}`;
  }
  return null;
}

export function signatureOfParse(parsed: CodeParse): FunctionSignature {
  return {
    inputs: parsed.inputs,
    outputs: parsed.outputs,
    problems: parsed.problems,
  };
}

export function signatureOfWorkflow(workflow: Workflow): WorkflowSignature {
  let inputs: WorkflowSignature["inputs"] = [];
  let outputs: WorkflowSignature["outputs"] = [];
  for (const node of workflow.nodes) {
    if (node.type === "start") inputs = node.settings.inputs;
    if (node.type === "end") outputs = node.settings.outputs.map((o) => asPort(o.name, o.type));
  }
  return { inputs, outputs };
}

function wantedKeys(nodes: readonly WorkflowNode[]): { fns: string[]; subworkflows: string[] } {
  const fns: string[] = [];
  const subworkflows: string[] = [];
  for (const node of nodes) {
    if (node.type === "function") {
      const key = functionKey(node.settings.item, node.settings.settings);
      if (key) fns.push(key);
    }
    if (node.type === "workflow" && node.settings.workflow_id !== "") {
      subworkflows.push(`${node.settings.workflow_id}@${node.settings.version}`);
    }
  }
  return { fns, subworkflows };
}

async function loadFunction(key: string): Promise<FunctionSignature> {
  if (key.startsWith(`${INLINE}|`)) {
    return signatureOfParse(await api.parseCode(key.slice(INLINE.length + 1)));
  }
  const at = key.lastIndexOf("@");
  const item = await api.codeVersion(key.slice(CODE_PREFIX.length, at), Number(key.slice(at + 1)));
  return { inputs: item.inputs, outputs: item.outputs, problems: [] };
}

async function loadWorkflow(key: string): Promise<WorkflowSignature> {
  const at = key.lastIndexOf("@");
  const record = await api.version(key.slice(0, at), Number(key.slice(at + 1)));
  return signatureOfWorkflow(record.workflow);
}

export interface Signatures {
  readonly resolver: Resolver;
  readonly rememberFunction: (key: string, signature: FunctionSignature) => void;
  readonly rememberWorkflow: (key: string, signature: WorkflowSignature) => void;
}

export function useSignatures(
  nodes: readonly WorkflowNode[],
  library: readonly LibraryItem[],
  onFailure: (message: string) => void,
): Signatures {
  const [fns, setFns] = useState<ReadonlyMap<string, FunctionSignature>>(new Map());
  const [subworkflows, setSignatures] = useState<ReadonlyMap<string, WorkflowSignature>>(new Map());
  const requested = useRef(new Set<string>());

  const rememberFunction = useCallback((key: string, signature: FunctionSignature) => {
    requested.current.add(key);
    setFns((current) => new Map(current).set(key, signature));
  }, []);
  const rememberWorkflow = useCallback((key: string, signature: WorkflowSignature) => {
    requested.current.add(`workflow:${key}`);
    setSignatures((current) => new Map(current).set(key, signature));
  }, []);

  useEffect(() => {
    const wanted = wantedKeys(nodes);
    const fail = (error: unknown) =>
      onFailure(error instanceof Error ? error.message : "A library item did not load.");
    for (const key of wanted.fns) {
      if (requested.current.has(key)) continue;
      requested.current.add(key);
      loadFunction(key)
        .then((signature) => rememberFunction(key, signature))
        .catch(fail);
    }
    for (const key of wanted.subworkflows) {
      if (requested.current.has(`workflow:${key}`)) continue;
      requested.current.add(`workflow:${key}`);
      loadWorkflow(key)
        .then((signature) => rememberWorkflow(key, signature))
        .catch(fail);
    }
  }, [nodes, onFailure, rememberFunction, rememberWorkflow]);

  const resolver = useMemo<Resolver>(
    () => ({
      fn: (item, settings) => {
        const key = functionKey(item, settings);
        if (key) return fns.get(key) ?? null;
        const found = library.find((entry) => entry.id === item);
        if (!found) return null;
        return {
          inputs: found.example_inputs,
          outputs: found.example_outputs,
          problems: [],
        };
      },
      workflow: (workflowId, version) => subworkflows.get(`${workflowId}@${version}`) ?? null,
    }),
    [fns, subworkflows, library],
  );
  return { resolver, rememberFunction, rememberWorkflow };
}
