import { useEffect, useMemo, useRef } from "react";
import {
  clipboardAllowed,
  isFormTarget,
  isTypingTarget,
  resolveShortcut,
} from "../editor/shortcuts";
import { copyText as copyOf, hasNodes } from "../state/clipboard";
import { readBuffer, useClipboardBuffer, writeBuffer } from "../state/clipboard-buffer";
import { type EditorAction, type EditorState, selectedIds } from "../state/editor-state";
import type { Notify } from "../ui/note";

const NOTHING_TO_PASTE = "Nothing to paste. The clipboard holds no nodes.";

export interface EditApi {
  readonly editable: boolean;
  readonly canPaste: boolean;
  readonly canDelete: boolean;
  readonly selectedCount: number;
  readonly nodeCount: number;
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
  readonly notify: Notify;
  readonly newId: () => string;
}

const countLabel = (count: number): string => (count === 1 ? "1 node" : `${count} nodes`);

function contextOf(editable: boolean, target: EventTarget | null) {
  return { editable, typing: isTypingTarget(target), form: isFormTarget(target) };
}

function useCommands(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  return useMemo(() => {
    const textOf = () => {
      const { state } = latest.current;
      const ids = selectedIds(state.selection);
      return ids.length === 0 ? null : copyOf(state.workflow, ids);
    };
    const pasteText = (text: string) => {
      const { dispatch, notify, newId } = latest.current;
      if (!hasNodes(text)) return notify(NOTHING_TO_PASTE);
      dispatch({ type: "paste", text, newId });
    };
    return {
      textOf,
      pasteText,
      copy: async () => {
        const text = textOf();
        if (text === null || !latest.current.editable) return;
        writeBuffer(text);
        latest.current.notify(
          `Copied ${countLabel(selectedIds(latest.current.state.selection).length)}.`,
        );
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          return;
        }
      },
      paste: () => {
        if (!latest.current.editable) return;
        const text = readBuffer();
        if (text === null) return latest.current.notify(NOTHING_TO_PASTE);
        pasteText(text);
      },
      duplicate: () => {
        const { dispatch, editable, newId } = latest.current;
        if (editable) dispatch({ type: "duplicate", newId });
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
      if (shortcut === "undo" || shortcut === "redo") {
        event.preventDefault();
        dispatch({ type: shortcut });
      } else if (shortcut === "escape") {
        if (!event.defaultPrevented && state.selection.kind !== "none") {
          dispatch({ type: "select", selection: { kind: "none" } });
        }
      } else if (shortcut === "delete") {
        if (state.selection.kind === "none") return;
        event.preventDefault();
        dispatch({ type: "delete-selection" });
      } else if (shortcut === "selectAll") {
        event.preventDefault();
        dispatch({ type: "select-all" });
      } else if (shortcut === "duplicate") {
        event.preventDefault();
        commands.duplicate();
      }
    };
    const onCopy = (event: ClipboardEvent) => {
      const { editable, notify, state } = latest.current;
      if (!clipboardAllowed(contextOf(editable, event.target))) return;
      const text = commands.textOf();
      if (text === null || !event.clipboardData) return;
      writeBuffer(text);
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
      notify(`Copied ${countLabel(selectedIds(state.selection).length)}.`);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (!clipboardAllowed(contextOf(latest.current.editable, event.target))) return;
      const system = event.clipboardData?.getData("text/plain") ?? "";
      const text = hasNodes(system) ? system : (readBuffer() ?? system);
      if (text === "") return;
      event.preventDefault();
      commands.pasteText(text);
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
    copy: commands.copy,
    paste: commands.paste,
    duplicate: commands.duplicate,
    deleteSelected: () => dispatch({ type: "delete-selection" }),
    selectAll: () => dispatch({ type: "select-all" }),
  };
}
