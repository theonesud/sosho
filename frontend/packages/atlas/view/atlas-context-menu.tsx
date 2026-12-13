import { useEffect, useRef } from "react";
import type { AtlasGraphNode, AtlasLocalOverrides, AtlasNodeKind } from "../scene/types";

export interface AtlasMenuState {
  readonly x: number;
  readonly y: number;
  readonly node: AtlasGraphNode | null;
}

interface AtlasContextMenuProps {
  readonly menu: AtlasMenuState | null;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childKindCounts: ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>>;
  readonly blastEnabled: boolean;
  readonly onToggleBlast: () => void;
  readonly onToggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly onClearLocalOverrides: (nodeId?: string) => void;
  readonly onCenterNode: (node: AtlasGraphNode) => void;
  readonly onTidy: () => void;
  readonly onFit: () => void;
  readonly onClearFilters: () => void;
  readonly onClose: () => void;
}

const CHILD_KINDS: readonly { readonly kind: AtlasNodeKind; readonly label: string }[] = [
  { kind: "file", label: "Files" },
  { kind: "class", label: "Classes" },
  { kind: "function", label: "Functions" },
  { kind: "variable", label: "Variables" },
];

function NodeMenuItems(
  props: Omit<AtlasContextMenuProps, "menu" | "onTidy" | "onFit" | "onClearFilters"> & {
    readonly node: AtlasGraphNode;
  },
) {
  const { node, onClose } = props;
  const counts = props.childKindCounts.get(node.id);
  const canToggleLocal = node.kind === "folder" || node.kind === "file";
  const isSymbol = node.kind === "class" || node.kind === "function" || node.kind === "variable";
  const hasOverride = props.localOverrides.has(node.id);

  return (
    <>
      <div className="atlas-menu-head">
        <span className="atlas-menu-title">{node.title}</span>
        <span className="atlas-pill">{node.subtype ?? node.kind}</span>
      </div>
      <button
        type="button"
        className="atlas-menu-item"
        role="menuitem"
        onClick={() => {
          props.onCenterNode(node);
          onClose();
        }}
      >
        <span>Center on node</span>
      </button>
      {!isSymbol ? (
        <button
          type="button"
          className="atlas-menu-item"
          role="menuitem"
          onClick={() => {
            props.onToggleBlast();
            onClose();
          }}
        >
          <span>{props.blastEnabled ? "Hide impact" : "Highlight impact"}</span>
        </button>
      ) : null}
      {canToggleLocal && counts ? (
        <div className="atlas-menu-group">
          <div className="atlas-menu-label">Show inside</div>
          {CHILD_KINDS.map((item) => {
            if (node.kind === "file" && item.kind === "file") return null;
            const count = counts[item.kind];
            if (count === 0) return null;
            const active =
              props.localOverrides.get(node.id)?.[item.kind] ?? props.visibleKinds.has(item.kind);
            return (
              <button
                key={item.kind}
                type="button"
                className="atlas-menu-item"
                role="menuitemcheckbox"
                aria-checked={active}
                data-active={active ? "" : undefined}
                onClick={() =>
                  props.onToggleLocalKind(node.id, item.kind, props.visibleKinds.has(item.kind))
                }
              >
                <span>{item.label}</span>
                <span className="atlas-badge-count">{count}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {hasOverride ? (
        <button
          type="button"
          className="atlas-menu-item"
          role="menuitem"
          onClick={() => {
            props.onClearLocalOverrides(node.id);
            onClose();
          }}
        >
          <span>Reset local toggles</span>
        </button>
      ) : null}
    </>
  );
}

export function AtlasContextMenu(props: AtlasContextMenuProps) {
  const { menu, onClose } = props;
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [menu, onClose]);

  if (!menu) return null;
  return (
    <div
      ref={menuRef}
      className="atlas-context-menu float"
      role="menu"
      data-no-pan=""
      style={{ left: menu.x, top: menu.y }}
    >
      {menu.node ? (
        <NodeMenuItems
          node={menu.node}
          visibleKinds={props.visibleKinds}
          localOverrides={props.localOverrides}
          childKindCounts={props.childKindCounts}
          blastEnabled={props.blastEnabled}
          onToggleBlast={props.onToggleBlast}
          onToggleLocalKind={props.onToggleLocalKind}
          onClearLocalOverrides={props.onClearLocalOverrides}
          onCenterNode={props.onCenterNode}
          onClose={onClose}
        />
      ) : (
        <>
          <button
            type="button"
            className="atlas-menu-item"
            role="menuitem"
            onClick={() => {
              props.onTidy();
              onClose();
            }}
          >
            <span>Tidy layout</span>
            <kbd>T</kbd>
          </button>
          <button
            type="button"
            className="atlas-menu-item"
            role="menuitem"
            onClick={() => {
              props.onFit();
              onClose();
            }}
          >
            <span>Fit graph</span>
            <kbd>⇧1</kbd>
          </button>
          <button
            type="button"
            className="atlas-menu-item"
            role="menuitem"
            onClick={() => {
              props.onClearFilters();
              onClose();
            }}
          >
            <span>Clear filters</span>
          </button>
        </>
      )}
    </div>
  );
}
