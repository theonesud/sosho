import type { ValueSource } from "../model/schema/workflow";

const LABELS: Readonly<Record<ValueSource, string>> = {
  wired: "Value comes from a wire",
  typed: "Value typed here",
  default: "Default applies",
  missing: "No value",
};

export function portStateLabel(state: ValueSource): string {
  return LABELS[state];
}

export function PortState({ state }: { readonly state: ValueSource }) {
  return <span className="port-state" data-state={state} role="img" aria-label={LABELS[state]} />;
}
