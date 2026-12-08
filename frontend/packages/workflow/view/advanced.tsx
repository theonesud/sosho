import { type ReactNode, useId, useState } from "react";
import { Icon } from "../../../shell/ui/primitives";

export function advancedSummary(parts: readonly (string | null | false)[]): string {
  const shown = parts.filter((part): part is string => typeof part === "string" && part !== "");
  return shown.length === 0 ? "Defaults" : shown.join(", ");
}

export function Advanced({
  summary,
  children,
}: {
  readonly summary: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section className="panel-section panel-advanced" data-open={open ? "" : undefined}>
      <button
        type="button"
        className="advanced-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
      >
        <span className="panel-section-title">Advanced</span>
        {open ? null : <span className="advanced-summary">{summary}</span>}
        <Icon name="chevronRight" size={14} />
      </button>
      <div id={bodyId} className="advanced-body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
