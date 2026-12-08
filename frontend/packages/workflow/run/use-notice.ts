import { useCallback, useEffect, useRef, useState } from "react";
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

export function useRunNotice(status: PanelStatus | null, name: string): void {
  const previous = useRef<PanelStatus | null>(null);
  useEffect(() => {
    const notice = noticeFor(previous.current, status, name, permissionNow());
    previous.current = status;
    if (notice === null || (document.visibilityState === "visible" && document.hasFocus())) return;
    new Notification(notice.title, { body: notice.body });
  }, [status, name]);
}
