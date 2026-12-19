import { useEffect, useMemo, useRef } from "react";
import type { Point } from "../../../shell/canvas/scene";
import { useRunners } from "../../../shell/commands/registry";
import type { ToastApi } from "../../../shell/lib/toast";
import type { Where } from "../model/clipboard";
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
  readonly paste: (at?: Point) => void;
  readonly duplicate: (at?: Point) => void;
  readonly deleteSelected: () => void;
  readonly selectAll: () => void;
}

interface Options {
  readonly state: EditorState;
  readonly dispatch: (action: EditorAction) => void;
  readonly editable: boolean;
  readonly toast: Pick<ToastApi, "info" | "success" | "danger">;
  readonly newId: () => string;
  readonly where: Where;
  readonly cursor: () => Point | undefined;
}

const COPY_FAILED = "Copy failed. The browser blocked the clipboard.";

function contextOf(editable: boolean, target: EventTarget | null) {
  return { editable, typing: isTypingTarget(target), form: isFormTarget(target) };
}

function useCommands(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  return useMemo(() => {
    const textOf = () => selectionText(latest.current.state, latest.current.where);
    const pasteText = (text: string, at?: Point) => {
      const { dispatch, toast, newId, state, cursor } = latest.current;
      const result = pasteAction(text, newId, at ?? cursor());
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
      paste: (at?: Point) => {
        if (!latest.current.editable) return;
        const text = readBuffer();
        if (text === null) return latest.current.toast.info(NOTHING_TO_PASTE);
        pasteText(text, at);
      },
      duplicate: (at?: Point) => {
        const { dispatch, editable, newId, toast, state, where, cursor } = latest.current;
        if (!editable) return;
        const target = at ?? cursor();
        dispatch(
          target
            ? { type: "duplicate", newId, where, at: target }
            : { type: "duplicate", newId, where },
        );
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
      if (shortcut === "escape") return;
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
  const can = { enabled: () => editable };
  useRunners({
    "workflow.undo": { run: () => dispatch({ type: "undo" }), ...can },
    "workflow.redo": { run: () => dispatch({ type: "redo" }), ...can },
    "workflow.select-all": { run: () => dispatch({ type: "select-all" }), ...can },
    "workflow.copy": { run: () => void commands.copy(), ...can },
    "workflow.paste": { run: () => commands.paste(), ...can },
    "workflow.duplicate": { run: () => commands.duplicate(), ...can },
    "workflow.delete": { run: () => dispatch({ type: "delete-selection" }), ...can },
    "workflow.tidy": { run: () => dispatch({ type: "tidy" }), ...can },
  });
  const canPaste = useClipboardBuffer();
  return {
    editable,
    canPaste,
    canDelete: state.selection.kind !== "none",
    selectedCount: selectedIds(state.selection).length,
    nodeCount: state.workflow.nodes.length,
    canTidy: state.workflow.nodes.length > 0,
    tidy: () => dispatch({ type: "tidy" }),
    copy: commands.copy,
    paste: commands.paste,
    duplicate: commands.duplicate,
    deleteSelected: () => dispatch({ type: "delete-selection" }),
    selectAll: () => dispatch({ type: "select-all" }),
  };
}
