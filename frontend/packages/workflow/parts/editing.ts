import { useEffect, useMemo, useRef } from "react";
import type { ToastApi } from "../../../shell/lib/toast";
import { readBuffer, useClipboardBuffer, writeBuffer } from "./clipboard-buffer";
import {
  copiedText,
  keyDecision,
  NOTHING_TO_PASTE,
  pasteAction,
  pasteDecision,
  selectionText,
  skippedNote,
} from "./edit-rules";
import { type EditorAction, type EditorState, selectedIds } from "./editor-state";
import { clipboardAllowed, isFormTarget, isTypingTarget, resolveShortcut } from "./shortcuts";

export interface EditApi {
  readonly editable: boolean;
  readonly canPaste: boolean;
  readonly canDelete: boolean;
  readonly selectedCount: number;
  readonly nodeCount: number;
  readonly canTidy: boolean;
  readonly tidy: () => void;
  readonly copy: () => Promise<void>;
  readonly paste: () => void;
  readonly duplicate: () => void;
  readonly deleteSelected: () => void;
  readonly selectAll: () => void;
}

interface Options {
  readonly state: EditorState;
  readonly dispatch: (action: EditorAction) => void;
  readonly editable: boolean;
  readonly toast: Pick<ToastApi, "info" | "success" | "danger">;
  readonly newId: () => string;
}

const COPY_FAILED = "Copy failed. The browser blocked the clipboard.";

function contextOf(editable: boolean, target: EventTarget | null) {
  return { editable, typing: isTypingTarget(target), form: isFormTarget(target) };
}

function useCommands(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  return useMemo(() => {
    const textOf = () => selectionText(latest.current.state);
    const pasteText = (text: string) => {
      const { dispatch, toast, newId, state } = latest.current;
      const result = pasteAction(text, newId);
      if (typeof result === "string") return toast.info(result);
      dispatch(result);
      const skipped = skippedNote(state.workflow, text);
      if (skipped) toast.info(skipped);
    };
    return {
      textOf,
      pasteText,
      copy: async () => {
        const text = textOf();
        if (text === null || !latest.current.editable) return;
        writeBuffer(text);
        const message = copiedText(latest.current.state);
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          latest.current.toast.danger(COPY_FAILED);
          return;
        }
        latest.current.toast.success(message);
      },
      paste: () => {
        if (!latest.current.editable) return;
        const text = readBuffer();
        if (text === null) return latest.current.toast.info(NOTHING_TO_PASTE);
        pasteText(text);
      },
      duplicate: () => {
        const { dispatch, editable, newId, toast, state } = latest.current;
        if (!editable) return;
        dispatch({ type: "duplicate", newId });
        const text = selectionText(state);
        const skipped = text === null ? null : skippedNote(state.workflow, text);
        if (skipped) toast.info(skipped);
      },
    };
  }, []);
}

function useKeys(options: Options, commands: ReturnType<typeof useCommands>) {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { dispatch, editable, state } = latest.current;
      const shortcut = resolveShortcut(event, contextOf(editable, event.target));
      const decision = keyDecision(shortcut, state, event.defaultPrevented);
      if (decision.kind === "none") return;
      if (decision.kind === "duplicate") {
        event.preventDefault();
        return commands.duplicate();
      }
      if (decision.prevent) event.preventDefault();
      dispatch(decision.action);
    };
    const onCopy = (event: ClipboardEvent) => {
      const { editable, toast, state } = latest.current;
      if (!clipboardAllowed(contextOf(editable, event.target))) return;
      const text = commands.textOf();
      if (text === null || !event.clipboardData) return;
      writeBuffer(text);
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
      toast.success(copiedText(state));
    };
    const onPaste = (event: ClipboardEvent) => {
      if (!clipboardAllowed(contextOf(latest.current.editable, event.target))) return;
      const system = event.clipboardData?.getData("text/plain") ?? "";
      const decision = pasteDecision(system, readBuffer());
      if (decision.kind === "ignore") return;
      event.preventDefault();
      commands.pasteText(decision.text);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [commands]);
}

export function useEditing(options: Options): EditApi {
  const { state, dispatch, editable } = options;
  const commands = useCommands(options);
  useKeys(options, commands);
  const canPaste = useClipboardBuffer();
  return {
    editable,
    canPaste,
    canDelete: state.selection.kind !== "none",
    selectedCount: selectedIds(state.selection).length,
    nodeCount: state.workflow.nodes.length,
    canTidy: state.positions.size > 0,
    tidy: () => dispatch({ type: "tidy" }),
    copy: commands.copy,
    paste: commands.paste,
    duplicate: commands.duplicate,
    deleteSelected: () => dispatch({ type: "delete-selection" }),
    selectAll: () => dispatch({ type: "select-all" }),
  };
}
