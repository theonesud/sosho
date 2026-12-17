import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import { MAX_TOASTS, useToastState } from "../lib/toast";
import { Icon, type IconName } from "./primitives";

const TYPE_ICONS: Readonly<Record<string, IconName>> = {
  info: "info",
  success: "check",
  warning: "warning",
  error: "danger",
  default: "info",
};

export function ToastHost() {
  const { toaster } = useToastState();
  return (
    <ToastRegion
      toaster={toaster}
      side="bottom"
      align="center"
      maxVisible={MAX_TOASTS}
      aria-label="Notifications"
    >
      {(item) => (
        <Toast>
          <Icon name={TYPE_ICONS[item.type] ?? "info"} size={18} className="toast-icon" />
          <div data-slot="stack">
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastAction />
          <ToastClose aria-label="Close notification">
            <Icon name="x" size={16} />
          </ToastClose>
        </Toast>
      )}
    </ToastRegion>
  );
}
