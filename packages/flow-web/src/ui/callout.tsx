import type { ReactNode } from "react";
import { Icon, type IconName } from "./primitives";

type Tone = "info" | "success" | "warning" | "danger";

const TONE_ICONS: Readonly<Record<Tone, IconName>> = {
  info: "info",
  success: "check",
  warning: "warning",
  danger: "danger",
};

interface Props {
  readonly tone: Tone;
  readonly title: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}

export function Callout({ tone, title, children, action }: Props) {
  return (
    <div className="callout" data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={TONE_ICONS[tone]} size={18} className="callout-icon" />
      <div className="callout-text">
        <strong>{title}</strong>
        <span>{children}</span>
        {action}
      </div>
    </div>
  );
}
