import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState, useSyncExternalStore } from "react";
import { navigate } from "../frame/router";
import { Icon } from "../ui/primitives";
import { requestDesktopPermission } from "./desktop";
import { relativeTime } from "./relative-time";
import { attentionCount, type NotifyEntry, notifications, unreadCount } from "./store";
import "../styles/notify.css";

function useEntries(): readonly NotifyEntry[] {
  return useSyncExternalStore(notifications.subscribe, notifications.snapshot);
}

export function BellButton() {
  const entries = useEntries();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const unread = unreadCount(entries);
  const attention = attentionCount(entries) > 0;
  const label = unread === 0 ? "Notifications" : `Notifications, ${unread} unread`;
  const change = (next: boolean) => {
    setOpen(next);
    if (next) {
      setNow(Date.now());
      requestDesktopPermission();
      notifications.markAllRead();
    }
  };
  const pick = (entry: NotifyEntry) => {
    notifications.open(entry.id);
    setOpen(false);
    if (entry.route !== undefined) navigate(entry.route);
  };
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger
        render={
          <Button data-variant="ghost" data-icon="" className="notify-bell" aria-label={label} />
        }
      >
        <Icon name="bell" />
        {unread > 0 ? (
          <span className="notify-badge" data-attention={attention ? "" : undefined}>
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={8} className="notify-pop">
        <h3 className="popover-title">Notifications</h3>
        {entries.length === 0 ? (
          <p className="muted notify-empty">No notifications</p>
        ) : (
          <ul className="notify-list">
            {entries.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="notify-row"
                  data-link={entry.route === undefined ? undefined : ""}
                  data-attention={entry.attention ? "" : undefined}
                  onClick={() => pick(entry)}
                >
                  <span className="notify-dot" data-tone={entry.tone} aria-hidden="true" />
                  <span className="notify-body">
                    <span className="notify-text">{entry.text}</span>
                    {entry.description === undefined ? null : (
                      <span className="muted notify-desc">{entry.description}</span>
                    )}
                  </span>
                  <span className="muted notify-time">{relativeTime(entry.at, now)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
