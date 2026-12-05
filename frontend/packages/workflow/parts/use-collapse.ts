import { useCallback, useState } from "react";

export interface Collapse {
  readonly collapsed: ReadonlySet<string>;
  readonly toggle: (path: string) => void;
}

export function useCollapse(): Collapse {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback(
    (path: string) =>
      setCollapsed((current) => {
        const next = new Set(current);
        if (!next.delete(path)) next.add(path);
        return next;
      }),
    [],
  );
  return { collapsed, toggle };
}
