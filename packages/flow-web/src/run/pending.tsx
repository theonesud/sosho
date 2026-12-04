import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { HumanRequest } from "../api/run-schema";
import { Icon } from "../ui/icons";

const POLL_MS = 2500;

interface Props {
  readonly onOpen: (request: HumanRequest) => void;
}

export function PendingIndicator({ onOpen }: Props) {
  const [requests, setRequests] = useState<readonly HumanRequest[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () =>
      api
        .pendingRequests()
        .then((found) => live && setRequests(found))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  if (requests.length === 0) return null;
  return (
    <div className="pending float" data-no-pan="">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          data-variant="ghost"
          aria-label={`${requests.length} pending request${requests.length === 1 ? "" : "s"}`}
        >
          <Icon name="user" />
          <span className="pending-count">{requests.length}</span>
        </PopoverTrigger>
        <PopoverContent className="history">
          <h3 className="popover-title">Waiting for you</h3>
          <ul className="history-list">
            {requests.map((request) => (
              <li key={request.id}>
                <button
                  type="button"
                  className="history-row pending-row"
                  onClick={() => {
                    setOpen(false);
                    onOpen(request);
                  }}
                >
                  <span className="status-dot" data-status="waiting" />
                  <span className="pending-message">{request.message || "Answer needed"}</span>
                </button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}
