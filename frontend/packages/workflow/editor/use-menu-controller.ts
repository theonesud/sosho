import { createMenuController } from "@ui-sdk/react/menu";
import { useEffect, useState } from "react";
import { useEscapeLayer } from "../../../shell/layers/use-layers";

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
  useEscapeLayer("menu", open ? onClose : null);
  return controller;
}
