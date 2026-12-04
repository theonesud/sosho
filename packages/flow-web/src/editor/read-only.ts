export interface NodeRules {
  readonly readOnly: boolean;
  readonly selectable: boolean;
  readonly canWire: boolean;
  readonly canSwitch: boolean;
}

export function nodeRules(depth: number): NodeRules {
  const editable = depth === 0;
  return { readOnly: !editable, selectable: editable, canWire: editable, canSwitch: editable };
}
