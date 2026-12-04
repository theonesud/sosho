import { Button } from "@ui-sdk/react/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactNode, SVGProps } from "react";

const iconPaths = {
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  x: "M6 6l12 12M18 6L6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  chevronRight: "M9 6l6 6-6 6",
  chevronLeft: "M15 6l-6 6 6 6",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v-5h-5",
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

interface IconTipProps {
  readonly icon: IconName;
  readonly label: string;
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly onClick: () => void;
}

export function IconTip({
  icon,
  label,
  side = "bottom",
  disabled = false,
  danger = false,
  onClick,
}: IconTipProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            data-variant={danger ? "danger" : "ghost"}
            data-icon=""
            aria-label={label}
            disabled={disabled}
            focusableWhenDisabled
            onClick={onClick}
          />
        }
      >
        <Icon name={icon} />
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}

interface TipProps {
  readonly label: ReactNode;
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly children: ReactNode;
  readonly className?: string;
  readonly name?: string;
}

export function Tip({ label, side = "top", children, className, name }: TipProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        data-hint=""
        {...(name ? { "aria-label": name } : {})}
        render={<span {...(className ? { className } : {})} />}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
