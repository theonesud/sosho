import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { FunctionSignature, Resolver, WorkflowSignature } from "../model/derive/derive";
import { asPort } from "../model/derive/derive";
import type { JsonValue } from "../model/schema/json";
import type { CodeParse, LibraryItem, Workflow, WorkflowNode } from "../model/schema/workflow";

const INLINE = "code:inline";
const CODE_PREFIX = "code:";
export const PARSE_DELAY_MS = 400;

export function failureGate() {
  let last: string | null = null;
  return {
    shouldShow(message: string): boolean {
      if (message === last) return false;
      last = message;
      return true;
    },
    reset(): void {
      last = null;
    },
  };
}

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

  const wantedNow = useRef(new Set<string>());
  const gate = useRef(failureGate());

  useEffect(() => {
    const wanted = wantedKeys(nodes);
    wantedNow.current = new Set([
      ...wanted.fns,
      ...wanted.subworkflows.map((k) => `workflow:${k}`),
    ]);
    const fail = (error: unknown) => {
      const message = error instanceof Error ? error.message : "A library item did not load.";
      if (gate.current.shouldShow(message)) onFailure(message);
    };
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const start = (key: string) => {
      loadFunction(key)
        .then((signature) => {
          gate.current.reset();
          if (wantedNow.current.has(key)) rememberFunction(key, signature);
        })
        .catch((error: unknown) => {
          requested.current.delete(key);
          fail(error);
        });
    };
    for (const key of wanted.fns) {
      if (requested.current.has(key)) continue;
      requested.current.add(key);
      if (key.startsWith(`${INLINE}|`)) {
        const timer = setTimeout(() => {
          timers.delete(key);
          start(key);
        }, PARSE_DELAY_MS);
        timers.set(key, timer);
      } else start(key);
    }
    for (const key of wanted.subworkflows) {
      const tag = `workflow:${key}`;
      if (requested.current.has(tag)) continue;
      requested.current.add(tag);
      loadWorkflow(key)
        .then((signature) => rememberWorkflow(key, signature))
        .catch((error: unknown) => {
          requested.current.delete(tag);
          fail(error);
        });
    }
    return () => {
      for (const [key, timer] of timers) {
        clearTimeout(timer);
        requested.current.delete(key);
      }
    };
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
