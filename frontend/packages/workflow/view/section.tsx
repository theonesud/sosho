import type { ReactNode } from "react";

export function Section({
  title,
  hint,
  action,
  children,
}: {
  readonly title: string;
  readonly hint?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="panel-section">
      <div className="panel-section-head">
        <h4 className="panel-section-title">{title}</h4>
        {action}
      </div>
      {hint === undefined ? null : <p className="muted">{hint}</p>}
      {children}
    </section>
  );
}
