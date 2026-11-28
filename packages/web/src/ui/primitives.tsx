import { Button } from "@ui-sdk/react/button";
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactElement, ReactNode, SVGProps } from "react";
import { useEffect, useState } from "react";
import type { JsonValue, RunStatus } from "../api/schema";
import { statusMeta } from "../meta";
import { useNote } from "./note";

export const iconPaths = {
  workflow: "M5 4h4v4H5zM15 4h4v4h-4zM10 16h4v4h-4zM7 8v3h10V8M12 11v5",
  editor: "M4 6h6v4H4zM14 14h6v4h-6zM10 8h2a2 2 0 0 1 2 2v4",
  run: "M8 5.5v13l10-6.5z",
  inbox: "M4 13l2-8h12l2 8v6H4zM4 13h5l1 2h4l1-2h5",
  clock: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18",
  versions:
    "M6 4v10M6 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 10c0 4-6 3-12 4",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14M16 16l4 4",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  tick: "M4 12.5l5 5L20 6.5",
  pencil: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  x: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h10v11H9zM5 15V4h10",
  paste: "M9 4h6v3H9zM7 5.5H5v15h14v-15h-2M9 12h6M9 16h6",
  duplicate: "M4 4h11v11H4zM9 9h11v11H9z",
  select: "M5 5h3M11 5h2M16 5h3v3M19 11v2M19 16v3h-3M13 19h-2M8 19H5v-3M5 13v-2M5 8V5",
  selectAll: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  more: "M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2M11 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2M17 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  arrowUp: "M12 19V5M6 11l6-6 6 6",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8h.01",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  danger: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 9l6 6M15 9l-6 6",
  success: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12.5l3 3 5-6",
  pause: "M8 5v14M16 5v14",
  ban: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M6 6l12 12",
  dot: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  ring: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14",
  bolt: "M13 3L5 13h6l-1 8 8-10h-6z",
  sparkle: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  bot: "M6 8h12v10H6zM12 4v4M9 13h.01M15 13h.01",
  puzzle: "M9 4h6v4a2 2 0 1 1 0 4v4H9v-4a2 2 0 1 0 0-4z",
  wrench: "M14 6a4 4 0 0 0 5 5l-9 9a2 2 0 0 1-3-3l9-9a4 4 0 0 0-2-2",
  branch: "M6 4v8M6 12a3 3 0 1 0 0 6 3 3 0 0 0 0-6M18 4v4a4 4 0 0 1-4 4H9",
  map: "M5 6h4v4H5zM15 6h4v4h-4zM5 14h4v4H5zM15 14h4v4h-4z",
  join: "M4 5l8 7M4 19l8-7M12 12h8M17 9l3 3-3 3",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M5 20c0-4 3-6 7-6s7 2 7 6",
  nested: "M4 4h12v12H4zM8 8h12v12H8z",
  hourglass: "M7 4h10M7 20h10M8 4c0 5 8 5 8 8s-8 3-8 8",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  chevronRight: "M9 6l6 6-6 6",
  chevronLeft: "M15 6l-6 6 6 6",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  refresh: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5",
  keyRotate:
    "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5M10.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3M12 12h4.5M14.5 12v1.8M16.5 12v1.3",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  eyeOff:
    "M4 4l16 16M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.3 7.6A17 17 0 0 0 2 12s4 6 10 6a9.5 9.5 0 0 0 4-.9M9.9 9.9a3 3 0 0 0 4.2 4.2",
  terminal: "M4 5h16v14H4zM7 10l3 2-3 2M12 15h5",
  volume: "M4 10v4h4l5 4V6l-5 4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11",
  mute: "M4 10v4h4l5 4V6l-5 4zM17 9l4 6M21 9l-4 6",
} as const;

export type IconName = keyof typeof iconPaths;

interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name" | "children"> {
  readonly name: IconName;
  readonly size?: number;
}

export function Icon({ name, size = 16, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <path d={iconPaths[name]} />
    </svg>
  );
}

interface HintProps {
  readonly label: ReactNode;
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly render: ReactElement;
  readonly children?: ReactNode;
}

export function Hint({ label, side = "bottom", render, children }: HintProps) {
  return (
    <Tooltip>
      <TooltipTrigger data-hint="" render={render}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}

interface IconTipProps {
  readonly icon: IconName;
  readonly label: string;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
  readonly className?: string;
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly onClick: () => void;
}

export function IconTip({
  icon,
  label,
  shortcut,
  disabled = false,
  pressed,
  className,
  side = "bottom",
  onClick,
}: IconTipProps) {
  return (
    <Tooltip {...(shortcut ? { shortcut } : {})}>
      <TooltipTrigger
        render={
          <Button
            data-variant="ghost"
            aria-label={label}
            disabled={disabled}
            {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
            onClick={onClick}
            {...(className ? { className } : {})}
          />
        }
      >
        <Icon name={icon} />
      </TooltipTrigger>
      <TooltipContent side={side}>
        {label}
        {shortcut ? <TooltipShortcut /> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export type CalloutTone = "info" | "success" | "warning" | "danger";

const toneIcon: Readonly<Record<CalloutTone, IconName>> = {
  info: "info",
  success: "success",
  warning: "warning",
  danger: "danger",
};

interface CalloutProps {
  readonly tone: CalloutTone;
  readonly title: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}

export function Callout({ tone, title, children, action }: CalloutProps) {
  return (
    <div className="callout" data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={toneIcon[tone]} size={18} className="callout-icon" />
      <div className="stack-tight">
        <strong>{title}</strong>
        <span>{children}</span>
        {action}
      </div>
    </div>
  );
}

interface EmptyStateProps {
  readonly icon: IconName;
  readonly title: string;
  readonly tone?: "neutral" | "danger";
  readonly children: ReactNode;
  readonly action?: ReactNode;
  readonly afterCollapse?: boolean;
}

export function EmptyState({
  icon,
  title,
  tone = "neutral",
  children,
  action,
  afterCollapse = false,
}: EmptyStateProps) {
  return (
    <div
      className="empty-state"
      data-tone={tone}
      data-after-collapse={afterCollapse ? "" : undefined}
    >
      <span className="empty-icon">
        <Icon name={icon} size={20} />
      </span>
      <h4>{title}</h4>
      <p className="muted">{children}</p>
      {action}
    </div>
  );
}

interface CopyButtonProps {
  readonly value: string;
  readonly label: string;
}

const DONE_MS = 1600;

export function CopyButton({ value, label }: CopyButtonProps) {
  const [done, setDone] = useState(false);
  const { note, tone, notify } = useNote();

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [done]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      notify("Copy failed. The browser blocked clipboard access.", "danger");
      return;
    }
    setDone(true);
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<Button data-variant="ghost" aria-label={label} onClick={copy} />}>
          <span className="icon-swap" data-done={done ? "" : undefined}>
            <Icon name="copy" className="icon-idle" />
            <Icon name="check" className="icon-done" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{label}</TooltipContent>
      </Tooltip>
      {note === null ? null : (
        <span className="muted" role="status" data-tone={tone}>
          {note}
        </span>
      )}
    </>
  );
}

const INDENT = 2;

function pad(depth: number): string {
  return " ".repeat(depth * INDENT);
}

function renderValue(value: JsonValue, depth: number, keyPath: string): ReactNode {
  if (value === null) return <span className="json-literal">null</span>;
  if (typeof value === "string") return <span className="json-string">"{value}"</span>;
  if (typeof value === "number") return <span className="json-number">{value}</span>;
  if (typeof value === "boolean") return <span className="json-literal">{String(value)}</span>;
  const isArray = Array.isArray(value);
  const entries: [string, JsonValue][] = isArray
    ? value.map((item, index): [string, JsonValue] => [String(index), item])
    : Object.entries(value);
  const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
  if (entries.length === 0) return <span className="json-punct">{open + close}</span>;
  return (
    <>
      <span className="json-punct">{open}</span>
      {"\n"}
      {entries.map(([key, child], index) => (
        <span key={`${keyPath}.${key}`}>
          {pad(depth + 1)}
          {isArray ? null : (
            <>
              <span className="json-key">"{key}"</span>
              <span className="json-punct">: </span>
            </>
          )}
          {renderValue(child, depth + 1, `${keyPath}.${key}`)}
          <span className="json-punct">{index < entries.length - 1 ? "," : ""}</span>
          {"\n"}
        </span>
      ))}
      {pad(depth)}
      <span className="json-punct">{close}</span>
    </>
  );
}

interface JsonViewerProps {
  readonly value: JsonValue;
  readonly label: string;
}

export function JsonViewer({ value, label }: JsonViewerProps) {
  return (
    <section className="json-viewer" aria-label={label}>
      <pre>
        <code>{renderValue(value, 0, "$")}</code>
      </pre>
    </section>
  );
}

interface RevealProps {
  readonly show: boolean;
  readonly group?: boolean;
  readonly children: ReactNode;
}

export function Reveal({ show, group = false, children }: RevealProps) {
  return (
    <span
      className="reveal"
      data-show={show ? "" : undefined}
      data-group={group ? "" : undefined}
      inert={!show}
    >
      <span className="reveal-inner">{children}</span>
    </span>
  );
}

interface RunStatusBadgeProps {
  readonly status: RunStatus;
}

export function RunStatusBadge({ status }: RunStatusBadgeProps) {
  const meta = statusMeta[status];
  return (
    <span className="badge" data-status={status}>
      <span className="badge-swap" key={status}>
        <Icon name={meta.icon} size={12} className="badge-icon" />
        <span className="badge-label">{meta.label}</span>
      </span>
    </span>
  );
}
