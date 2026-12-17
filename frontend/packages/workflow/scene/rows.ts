import type { PortedNode } from "../model/ports";
import type { Port, ValueType, Wire } from "../model/schema/workflow";
import { objectFields, typeLabel } from "../model/value-type";

export interface Row {
  readonly path: string;
  readonly name: string;
  readonly label: string;
  readonly type: ValueType;
  readonly depth: number;
  readonly expandable: boolean;
  readonly expanded: boolean;
  readonly forced: boolean;
}

export function inputRows(node: PortedNode): readonly Row[] {
  return node.inputs.map((port) => ({
    path: port.name,
    name: port.name,
    label: typeLabel(port.type),
    type: port.type,
    depth: 0,
    expandable: false,
    expanded: false,
    forced: false,
  }));
}

export function wiredPaths(nodeId: string, wires: readonly Wire[]): ReadonlySet<string> {
  const forced = new Set<string>();
  for (const wire of wires) {
    if (wire.from_node !== nodeId) continue;
    const parts = wire.from_port.split(".");
    for (let end = 1; end < parts.length; end += 1) forced.add(parts.slice(0, end).join("."));
  }
  return forced;
}

interface ExpandContext {
  readonly open: ReadonlySet<string>;
  readonly forced: ReadonlySet<string>;
}

function expandPort(
  path: string,
  name: string,
  type: ValueType,
  depth: number,
  ctx: ExpandContext,
): Row[] {
  const fields = objectFields(type);
  const isForced = ctx.forced.has(path);
  const expanded = fields.length > 0 && (ctx.open.has(path) || isForced);
  const row: Row = {
    path,
    name,
    label: typeLabel(type),
    type,
    depth,
    expandable: fields.length > 0,
    expanded,
    forced: isForced,
  };
  if (!expanded) return [row];
  const children = fields.flatMap((field) =>
    expandPort(`${path}.${field.name}`, field.name, field.type, depth + 1, ctx),
  );
  return [row, ...children];
}

export function outputRows(
  node: PortedNode,
  open: ReadonlySet<string>,
  forced: ReadonlySet<string>,
): readonly Row[] {
  const ctx: ExpandContext = { open, forced };
  return node.outputs.flatMap((port: Port) => expandPort(port.name, port.name, port.type, 0, ctx));
}
