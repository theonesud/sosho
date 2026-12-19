import { useCallback, useEffect, useRef, useState } from "react";
import { announce } from "../../../shell/notify/desktop";
import type { PanelStatus } from "../parts/status-badge";
import { noticeFor } from "./run-facts";

function permissionNow(): string {
  return typeof Notification === "undefined" ? "denied" : Notification.permission;
}

export function useNotifyPermission() {
  const [permission, setPermission] = useState(permissionNow);
  const ask = useCallback(() => {
    if (typeof Notification === "undefined") return;
    void Notification.requestPermission().then(setPermission);
  }, []);
  return { permission, ask };
}

export function useRunNotice(status: PanelStatus | null, name: string, runId: string): void {
  const previous = useRef<PanelStatus | null>(null);
  useEffect(() => {
    const notice = noticeFor(previous.current, status, name, "granted");
    previous.current = status;
    if (notice === null) return;
    announce({
      tone: status === "failed" ? "danger" : status === "waiting" ? "warning" : "success",
      text: notice.body,
      description: notice.title,
      route: { kind: "home", runId },
      attention: status === "waiting",
      ...(status === "waiting" ? { dedupe: `waiting:${runId}` } : {}),
    });
  }, [status, name, runId]);
}
