import { useState } from "react";
import type { RealIssueKey } from "../model/business-copy";
import type { IssueVisual } from "../model/tour";
import { CARD_CAP, ShowAll, useCardDetail } from "./atlas-card-detail";

export function CopyButton({
  value,
  label = "Copy",
}: {
  readonly value: string;
  readonly label?: string;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };
  return (
    <button
      type="button"
      className="atlas-copy-btn"
      data-copied={copied ? "" : undefined}
      onClick={handleCopy}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

export function Section({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count?: number;
  readonly children: React.ReactNode;
}) {
  return (
    <section className="atlas-insp-section">
      <div className="atlas-insp-head">
        <span>{title}</span>
        {count === undefined ? null : <span className="atlas-badge-count">{count}</span>}
      </div>
      {children}
    </section>
  );
}

export function CappedSection<T>({
  title,
  hint,
  items,
  renderItem,
}: {
  readonly title: string;
  readonly hint?: string | undefined;
  readonly items: readonly T[];
  readonly renderItem: (item: T, idx: number) => React.ReactNode;
}) {
  const detail = useCardDetail();
  if (items.length === 0) return null;
  const visible = detail.open ? items : items.slice(0, CARD_CAP);
  return (
    <Section title={title} count={items.length}>
      {hint ? <div className="atlas-insp-hint">{hint}</div> : null}
      <ul className="atlas-finding-list" data-grouped="">
        {visible.map(renderItem)}
      </ul>
      {items.length > CARD_CAP ? <ShowAll total={items.length} shown={visible.length} /> : null}
    </Section>
  );
}

export function IssueVisualBlock({ visual }: { readonly visual: IssueVisual }) {
  if (visual.kind === "broken_link") {
    return (
      <div className="atlas-visual-row" data-tone="danger">
        <span className="atlas-visual-chip">{visual.left}</span>
        <span className="atlas-visual-break" aria-hidden="true">
          ──✕──
        </span>
        <span className="atlas-visual-chip" data-missing>
          {visual.right}
        </span>
        {visual.tag ? <span className="atlas-visual-tag">{visual.tag}</span> : null}
      </div>
    );
  }
  if (visual.kind === "mismatch") {
    return (
      <div className="atlas-visual-cols">
        <div className="atlas-visual-col">
          <span className="atlas-visual-label">{visual.leftLabel}</span>
          <span className="atlas-visual-val" data-tone="danger">
            {visual.leftValue}
          </span>
        </div>
        <span className="atlas-visual-vs">vs</span>
        <div className="atlas-visual-col">
          <span className="atlas-visual-label">{visual.rightLabel}</span>
          <span className="atlas-visual-val" data-tone="danger">
            {visual.rightValue}
          </span>
        </div>
      </div>
    );
  }
  if (visual.kind === "secret") {
    return (
      <div className="atlas-visual-row" data-tone="danger">
        <span className="atlas-visual-chip mono">{visual.keyName}</span>
        <span className="atlas-visual-break" aria-hidden="true">
          ──▶
        </span>
        <span className="atlas-visual-chip" data-missing>
          {visual.target}
        </span>
      </div>
    );
  }
  if (visual.kind === "loop") {
    return (
      <div className="atlas-visual-loop">
        {[...visual.steps, visual.steps[0] ?? ""].filter(Boolean).join(" → ")}
      </div>
    );
  }
  if (visual.kind === "pair") {
    return (
      <div className="atlas-visual-row">
        <span className="atlas-visual-chip">{visual.left}</span>
        <span className="atlas-visual-sym">{visual.symbol}</span>
        <span className="atlas-visual-chip">{visual.right}</span>
        <span className="atlas-visual-tag">{visual.badge}</span>
      </div>
    );
  }
  if (visual.kind === "stats") {
    return (
      <div className="atlas-visual-stats">
        {visual.stats.map((s) => (
          <div key={s.label} className="atlas-visual-stat" data-risky={s.risky ? "" : undefined}>
            <span className="atlas-visual-label">{s.label}</span>
            <span className="atlas-visual-val">{s.value}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="atlas-visual-row" data-tone={visual.tone}>
      <span className="atlas-visual-chip">{visual.item}</span>
      <span className="atlas-visual-tag" data-tone={visual.tone}>
        {visual.badge}
      </span>
    </div>
  );
}

export function IssueCard({
  issueKey,
  tone,
  pillLabel,
  visual,
  jumpTo,
  onFocusNode,
}: {
  readonly issueKey: RealIssueKey;
  readonly tone: "danger" | "warning";
  readonly pillLabel: string;
  readonly agentText?: string | undefined;
  readonly visual?: IssueVisual | undefined;
  readonly shortFix?: string | undefined;
  readonly jumpTo?: string | undefined;
  readonly onFocusNode?: ((id: string) => void) | undefined;
}) {
  const target = jumpTo && onFocusNode ? () => onFocusNode(jumpTo) : null;
  return (
    <li className="atlas-finding" data-clickable={target ? "" : undefined}>
      {target ? (
        <button type="button" className="atlas-finding-hit" onClick={target}>
          {visual ? (
            <IssueVisualBlock visual={visual} />
          ) : (
            <span className="atlas-pill" data-tone={tone} data-issue={issueKey}>
              {pillLabel}
            </span>
          )}
        </button>
      ) : (
        <>
          {visual ? (
            <IssueVisualBlock visual={visual} />
          ) : (
            <div className="atlas-finding-top">
              <span className="atlas-pill" data-tone={tone} data-issue={issueKey}>
                {pillLabel}
              </span>
            </div>
          )}
        </>
      )}
    </li>
  );
}
