import { useState } from "react";
import { ISSUE_BUSINESS_META, type RealIssueKey } from "../model/business-copy";

const DEFAULT_CAP = 12;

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
  items,
  renderItem,
}: {
  readonly title: string;
  readonly items: readonly T[];
  readonly renderItem: (item: T, idx: number) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const visible = expanded ? items : items.slice(0, DEFAULT_CAP);
  const truncated = items.length > DEFAULT_CAP;
  return (
    <Section title={title} count={items.length}>
      <ul className="atlas-finding-list">{visible.map(renderItem)}</ul>
      {truncated ? (
        <div className="atlas-insp-more">
          <span className="atlas-insp-cap-note">
            Showing {visible.length} of {items.length}
          </span>
          <button
            type="button"
            className="atlas-clear-btn"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? "Show less" : "Show all"}
          </button>
        </div>
      ) : null}
    </Section>
  );
}

export function IssueCard({
  issueKey,
  tone,
  pillLabel,
  agentText,
  techLines,
  jumpTo,
  onFocusNode,
}: {
  readonly issueKey: RealIssueKey;
  readonly tone: "danger" | "warning";
  readonly pillLabel: string;
  readonly agentText: string;
  readonly techLines: readonly string[];
  readonly jumpTo?: string | undefined;
  readonly onFocusNode?: ((id: string) => void) | undefined;
}) {
  const meta = ISSUE_BUSINESS_META[issueKey];
  return (
    <li className="atlas-finding">
      <div className="atlas-finding-top">
        <span className="atlas-pill" data-tone={tone}>
          {pillLabel}
        </span>
        <CopyButton value={agentText} label="Copy for agent" />
      </div>
      <div className="atlas-card-why">
        <strong>Why it matters:</strong> {meta.whyItMatters}
      </div>
      <div className="atlas-card-fix">
        <strong>How to solve it:</strong> {meta.howToSolve}
      </div>
      {jumpTo && onFocusNode ? (
        <button
          type="button"
          className="atlas-clear-btn atlas-finding-focus"
          onClick={() => onFocusNode(jumpTo)}
        >
          Jump to {jumpTo}
        </button>
      ) : null}
      {techLines.length > 0 ? (
        <details className="atlas-tech-details">
          <summary>Technical details</summary>
          <div className="atlas-tech-body">
            {techLines.map((line) => (
              <span key={line} className="mono">
                {line}
              </span>
            ))}
          </div>
        </details>
      ) : null}
    </li>
  );
}
