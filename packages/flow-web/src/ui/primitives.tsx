import { Button } from "@ui-sdk/react/button";
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactElement, ReactNode, SVGProps } from "react";

const iconPaths = {
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  x: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  chevronRight: "M9 6l6 6-6 6",
  chevronLeft: "M15 6l-6 6 6 6",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  danger: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 9l6 6M15 9l-6 6",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8h.01",
  bolt: "M13 3L5 13h6l-1 8 8-10h-6z",
  flag: "M6 20V4M6 5h11l-2 4 2 4H6",
  bot: "M6 8h12v10H6zM12 4v4M9 13h.01M15 13h.01",
  code: "M9 7l-5 5 5 5M15 7l5 5-5 5",
  user: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8M5 20c0-4 3-6 7-6s7 2 7 6",
  nested: "M4 4h12v12H4zM8 8h12v12H8z",
  refresh: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5",
  save: "M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6",
  back: "M15 6l-6 6 6 6",
  list: "M5 6h14M5 12h14M5 18h14",
  play: "M7 5l12 7-12 7z",
  history: "M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2",
  collapse: "M8 4v4H4M16 4v4h4M8 20v-4H4M16 20v-4h4",
  expand: "M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4",
  edit: "M5 19l1-4L16 5l3 3L9 18zM14 7l3 3",
  workflow: "M5 4h4v4H5zM15 4h4v4h-4zM10 16h4v4h-4zM7 8v3h10V8M12 11v5",
  run: "M8 5.5v13l10-6.5z",
  pencil: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  tick: "M4 12.5l5 5L20 6.5",
  copy: "M9 9h10v11H9zM5 15V4h10",
  paste: "M9 4h6v3H9zM7 5.5H5v15h14v-15h-2M9 12h6M9 16h6",
  duplicate: "M4 4h11v11H4zM9 9h11v11H9z",
  select: "M5 5h3M11 5h2M16 5h3v3M19 11v2M19 16v3h-3M13 19h-2M8 19H5v-3M5 13v-2M5 8V5",
  selectAll: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z",
  more: "M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2M11 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2M17 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  volume: "M4 10v4h4l5 4V6l-5 4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11",
  mute: "M4 10v4h4l5 4V6l-5 4zM17 9l4 6M21 9l-4 6",
  dot: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6",
  ring: "M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14",
  pause: "M8 5v14M16 5v14",
  ban: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M6 6l12 12",
  success: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12.5l3 3 5-6",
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
  readonly danger?: boolean;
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
  danger = false,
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
            data-variant={danger ? "danger" : "ghost"}
            data-icon=""
            aria-label={label}
            disabled={disabled}
            focusableWhenDisabled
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

interface EmptyStateProps {
  readonly icon: IconName;
  readonly title: string;
  readonly tone?: "neutral" | "danger";
  readonly children: ReactNode;
  readonly action?: ReactNode;
}

export function EmptyState({ icon, title, tone = "neutral", children, action }: EmptyStateProps) {
  return (
    <div className="empty-state" data-tone={tone}>
      <span className="empty-icon">
        <Icon name={icon} size={20} />
      </span>
      <h4>{title}</h4>
      <p className="muted">{children}</p>
      {action}
    </div>
  );
}

export type PanelStatus = "running" | "waiting" | "succeeded" | "failed" | "cancelled";

const STATUS_META: Readonly<Record<PanelStatus, { label: string; icon: IconName }>> = {
  running: { label: "Running", icon: "dot" },
  waiting: { label: "Waiting for input", icon: "pause" },
  succeeded: { label: "Succeeded", icon: "success" },
  failed: { label: "Failed", icon: "danger" },
  cancelled: { label: "Cancelled", icon: "ban" },
};

export function RunStatusBadge({ status }: { readonly status: PanelStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className="badge" data-status={status}>
      <span className="badge-swap" key={status}>
        <Icon name={meta.icon} size={12} className="badge-icon" />
        <span className="badge-label">{meta.label}</span>
      </span>
    </span>
  );
}
