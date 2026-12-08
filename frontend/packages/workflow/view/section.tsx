import type { ReactNode } from "react";

export function Section({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="panel-section">
      <div className="panel-section-head">
        <h4 className="panel-section-title">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}
