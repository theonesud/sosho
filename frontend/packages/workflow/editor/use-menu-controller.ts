import { createMenuController } from "@ui-sdk/react/menu";
import { useEffect, useState } from "react";

interface Anchor {
  readonly x: number;
  readonly y: number;
}

export function useMenuController(anchor: Anchor | null, onClose: () => void) {
  const [controller] = useState(() => createMenuController());
  const open = anchor !== null;
  const x = anchor?.x ?? 0;
  const y = anchor?.y ?? 0;
  useEffect(() => {
    if (open) void controller.open({ anchor: { x, y } });
    else controller.close();
  }, [controller, open, x, y]);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (press: KeyboardEvent) => {
      if (press.key !== "Escape") return;
      press.preventDefault();
      press.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, onClose]);
  return controller;
}
