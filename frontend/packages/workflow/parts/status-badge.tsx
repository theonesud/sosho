import { Icon, type IconName } from "../../../shell/ui/primitives";

export type PanelStatus = "running" | "waiting" | "succeeded" | "failed" | "cancelled";

const STATUS_META: Readonly<Record<PanelStatus, { label: string; icon: IconName }>> = {
  running: { label: "Running", icon: "dot" },
  waiting: { label: "Waiting for input", icon: "pause" },
  succeeded: { label: "Succeeded", icon: "success" },
  failed: { label: "Failed", icon: "danger" },
  cancelled: { label: "Cancelled", icon: "ban" },
};

export function RunStatusBadge({
  status,
  label,
}: {
  readonly status: PanelStatus;
  readonly label?: string | null;
}) {
  const meta = STATUS_META[status];
  return (
    <span className="badge" data-status={status}>
      <span className="badge-swap" key={status}>
        <Icon name={meta.icon} size={12} className="badge-icon" />
        <span className="badge-label">{label ?? meta.label}</span>
      </span>
    </span>
  );
}
