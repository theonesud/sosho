import { useEffect, useMemo, useRef } from "react";
import type { Catalog } from "../api/schema";
import { isNode, type WorkflowSummary } from "../api/schema";
import type { EditApi, TriggerApi } from "../canvas/canvas";
import {
  clipboardAllowed,
  isFormTarget,
  isTypingTarget,
  resolveShortcut,
  type ShortcutContext,
} from "../canvas/interaction";

import { nodeFromSchema } from "../form/field-seed";
import { normalizeTrigger } from "../form/trigger-model";
import type { RunInputApi } from "../run/run-views";
import { edgeProblem, linkRefusal, upstreamNodes } from "../state/branches";
import type { EditorAction, EditorState } from "../state/editor";
import { selectedIds } from "../state/editor";
import {
  canAddAfter,
  copySelection,
  parseClipboard,
  planPaste,
  readBuffer,
  useClipboardBuffer,
  writeBuffer,
} from "../state/graph";
import type { Notify } from "../ui/note";

const TRIGGER_SKIPPED = "Trigger skipped: a workflow has one trigger.";
const NOTHING_TO_PASTE = "Nothing to paste. The clipboard holds no nodes.";

interface EditingOptions {
  readonly state: EditorState;
  readonly dispatch: (action: EditorAction) => void;
  readonly catalog: Catalog | null;
  readonly editable: boolean;
  readonly runInput: RunInputApi;
  readonly workflowId: string | null;
  readonly workflows: readonly WorkflowSummary[];
  readonly notify: Notify;
  readonly triggers: TriggerApi;
  readonly clock?: () => number;
}

function contextOf(editable: boolean, target: EventTarget | null): ShortcutContext {
  return { editable, typing: isTypingTarget(target), form: isFormTarget(target) };
}

function countLabel(count: number): string {
  return count === 1 ? "1 node" : `${count} nodes`;
}

function useClipboardActions(options: EditingOptions) {
  const { dispatch, notify } = options;
  const latest = useRef(options);
  latest.current = options;

  return useMemo(() => {
    const copyText = (): string | null => {
      const { state } = latest.current;
      return copySelection(state.workflow, selectedIds(state.selection));
    };
    const pasteText = (text: string) => {
      const plan = planPaste(latest.current.state.workflow, text);
      if (!plan) return notify(NOTHING_TO_PASTE);
      dispatch({ type: "paste", text });
      if (plan.skippedTrigger) notify(TRIGGER_SKIPPED);
    };
    return {
      copyText,
      pasteText,
      copy: async () => {
        const text = copyText();
        if (text === null || !latest.current.editable) return;
        writeBuffer(text);
        notify(`Copied ${countLabel(selectedIds(latest.current.state.selection).length)}.`);
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          return;
        }
      },
      paste: () => {
        if (!latest.current.editable) return;
        const text = readBuffer();
        if (text === null) return notify(NOTHING_TO_PASTE);
        pasteText(text);
      },
      duplicate: () => {
        const text = copyText();
        if (text !== null && latest.current.editable) pasteText(text);
      },
    };
  }, [dispatch, notify]);
}

function useEditingKeys(
  options: EditingOptions,
  clipboard: ReturnType<typeof useClipboardActions>,
) {
  const { dispatch, notify } = options;
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const shortcut = resolveShortcut(event, contextOf(latest.current.editable, event.target));
      if (shortcut === "undo" || shortcut === "redo") {
        event.preventDefault();
        dispatch({ type: shortcut });
      } else if (shortcut === "escape") {
        if (!event.defaultPrevented && latest.current.state.selection.kind !== null) {
          dispatch({ type: "select", selection: { kind: null } });
        }
      } else if (shortcut === "delete") {
        event.preventDefault();
        dispatch({ type: "deleteSelection" });
      } else if (shortcut === "selectAll") {
        event.preventDefault();
        dispatch({ type: "selectAll" });
      } else if (shortcut === "duplicate") {
        event.preventDefault();
        clipboard.duplicate();
      }
    }
    function onCopy(event: ClipboardEvent) {
      const { editable } = latest.current;
      if (!clipboardAllowed(contextOf(editable, event.target))) return;
      const text = clipboard.copyText();
      if (text === null) return;
      writeBuffer(text);
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
      notify(`Copied ${countLabel(selectedIds(latest.current.state.selection).length)}.`);
    }
    function onPaste(event: ClipboardEvent) {
      if (!clipboardAllowed(contextOf(latest.current.editable, event.target))) return;
      const system = event.clipboardData?.getData("text/plain") ?? "";
      const text = parseClipboard(system) ? system : (readBuffer() ?? system);
      if (text === "") return;
      event.preventDefault();
      clipboard.pasteText(text);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [dispatch, notify, clipboard]);
}

function addAfter(
  catalog: Catalog | null,
  dispatch: (action: EditorAction) => void,
  from: string,
  kind: string,
  when?: string,
): void {
  const entry = catalog?.kinds.find((item) => item.kind === kind);
  if (!entry) return;
  const node = nodeFromSchema(entry.json_schema, kind, kind);
  if (!isNode(node)) return;
  const base = node.kind === "trigger" ? normalizeTrigger(node) : node;
  dispatch({ type: "addNode", node: base, from, ...(when ? { when } : {}) });
}

type EditQueries = Pick<
  EditApi,
  | "editable"
  | "catalog"
  | "runInput"
  | "workflowId"
  | "workflows"
  | "triggers"
  | "canAddAfter"
  | "edgeProblem"
  | "upstreamOf"
  | "nodeCount"
  | "selectedCount"
  | "canDelete"
  | "canPaste"
  | "advancedOf"
  | "autoOpenedOf"
  | "problems"
>;

type EditCommands = Omit<EditApi, keyof EditQueries>;

function useEditQueries(options: EditingOptions): EditQueries {
  const { state, dispatch, catalog, editable, runInput, workflowId, workflows, triggers } = options;
  const selectedCount = selectedIds(state.selection).length;
  const nodeCount = state.workflow.nodes.length;
  const canDelete = state.selection.kind !== null;
  const canPaste = useClipboardBuffer();
  return useMemo(
    () => ({
      editable,
      catalog,
      runInput,
      workflowId,
      workflows,
      triggers,
      canAddAfter: (from, kind) => canAddAfter(state.workflow, from, kind),
      edgeProblem: (edge) => edgeProblem(state.workflow, edge),
      upstreamOf: (id) => upstreamNodes(state.workflow, id),
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
      advancedOf: (id) => state.advanced.includes(id),
      autoOpenedOf: (id) => state.autoOpened.includes(id),
      problems: {
        epoch: state.loads,
        report: (nodeId, path, message) =>
          dispatch({ type: "fieldProblem", nodeId, path, message }),
      },
    }),
    [
      editable,
      catalog,
      runInput,
      workflowId,
      workflows,
      triggers,
      dispatch,
      state.workflow,
      state.loads,
      state.advanced,
      state.autoOpened,
      nodeCount,
      selectedCount,
      canDelete,
      canPaste,
    ],
  );
}

function useEditCommands(
  options: EditingOptions,
  clipboard: ReturnType<typeof useClipboardActions>,
): EditCommands {
  const { state, dispatch, catalog, notify } = options;
  const clock = options.clock ?? Date.now;
  return useMemo(
    () => ({
      copy: clipboard.copy,
      paste: clipboard.paste,
      duplicate: clipboard.duplicate,
      deleteSelected: () => dispatch({ type: "deleteSelection" }),
      selectAll: () => dispatch({ type: "selectAll" }),
      setAdvanced: (id, open) => dispatch({ type: "advanced", id, open }),
      markAutoOpened: (id) => dispatch({ type: "autoOpened", id }),
      updateNode: (id, node) => dispatch({ type: "updateNode", id, node, at: clock() }),
      deleteNode: (id) => {
        dispatch({ type: "selectNodes", ids: [id] });
        dispatch({ type: "deleteSelection" });
      },
      addAfter: (from, kind, when) => addAfter(catalog, dispatch, from, kind, when),
      connect: (source, target, when) => {
        const reason = linkRefusal(state.workflow, source, target, when);
        if (reason !== null) return notify(reason, "danger");
        dispatch({ type: "connect", source, target, ...(when ? { when } : {}) });
      },
      patchEdge: (id, patch) => dispatch({ type: "patchEdge", id, patch }),
    }),
    [dispatch, clipboard, state.workflow, catalog, notify, clock],
  );
}

export function useEditing(options: EditingOptions): EditApi {
  const clipboard = useClipboardActions(options);
  useEditingKeys(options, clipboard);
  const queries = useEditQueries(options);
  const commands = useEditCommands(options, clipboard);
  return useMemo(() => ({ ...queries, ...commands }), [queries, commands]);
}
