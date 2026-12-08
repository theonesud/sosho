import { useEffect, useState } from "react";
import { messageOf } from "../../../shell/lib/message-of";
import { api, runFileUrl } from "../api/client";
import type { RunFile } from "../model/schema/run";

export type Loaded<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly value: T };

const LOADING = { kind: "loading" } as const;

export function useFiles(runId: string, active: boolean, tick: number): Loaded<readonly RunFile[]> {
  const [state, setState] = useState<Loaded<readonly RunFile[]>>(LOADING);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the tick reloads the list
  useEffect(() => {
    if (!active) return;
    let live = true;
    setState(LOADING);
    api
      .runFiles(runId)
      .then((value) => live && setState({ kind: "ready", value }))
      .catch((error: unknown) => live && setState({ kind: "failed", message: messageOf(error) }));
    return () => {
      live = false;
    };
  }, [runId, active, tick]);
  return state;
}

export function useFileText(runId: string, path: string | null): Loaded<string> {
  const [state, setState] = useState<Loaded<string>>(LOADING);
  useEffect(() => {
    if (path === null) return;
    const control = new AbortController();
    setState(LOADING);
    fetch(runFileUrl(runId, path), { signal: control.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`The file did not load (${response.status}).`);
        setState({ kind: "ready", value: await response.text() });
      })
      .catch((error: unknown) => {
        if (!control.signal.aborted) setState({ kind: "failed", message: messageOf(error) });
      });
    return () => control.abort();
  }, [runId, path]);
  return state;
}
