import type { ReactNode } from "react";
import type { Rect } from "./scene";
import { clickMode, type SelectMode } from "./select-mode";

export type NodeAttrs = Readonly<Record<`data-${string}`, string | undefined>>;

interface NodeShellProps {
  readonly path: string;
  readonly kind: string;
  readonly label: string;
  readonly rect: Rect;
  readonly headerHeight: number;
  readonly selected: boolean;
  readonly framed: boolean;
  readonly className?: string;
  readonly attrs?: NodeAttrs;
  readonly chip: ReactNode;
  readonly extras: ReactNode;
  readonly top?: ReactNode;
  readonly onSelect: (mode: SelectMode) => void;
  readonly children: ReactNode;
}

export function NodeShell({
  path,
  kind,
  label,
  rect,
  headerHeight,
  selected,
  framed,
  className,
  attrs,
  chip,
  extras,
  top,
  onSelect,
  children,
}: NodeShellProps) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the title button is the keyboard path
    // biome-ignore lint/a11y/useSemanticElements: the card holds interactive ports
    <div
      className={className ? `node ${className}` : "node"}
      role="group"
      data-frame={framed ? "" : undefined}
      data-path={path}
      aria-label={label}
      data-node-card=""
      data-type={kind}
      data-selected={selected ? "" : undefined}
      {...attrs}
      style={{
        transform: `translate(${rect.x}px, ${rect.y}px)`,
        width: rect.width,
        height: rect.height,
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(clickMode(event));
      }}
    >
      {top}
      <div className="node-head" style={{ height: headerHeight }}>
        <span className="node-chip" data-type={kind}>
          {chip}
        </span>
        <button
          type="button"
          className="node-title"
          data-drag-ok=""
          title={label}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(clickMode(event));
          }}
        >
          {label}
        </button>
        {extras}
      </div>
      {children}
    </div>
  );
}
