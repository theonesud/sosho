import {
  createToaster,
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  type Toaster,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { Icon, type IconName } from "../ui/primitives";

export type ToastTone = "info" | "success" | "warning" | "danger";

export const TOAST_MS: Readonly<Record<ToastTone, number>> = {
  info: 4000,
  success: 4000,
  warning: 6000,
  danger: Number.POSITIVE_INFINITY,
};

export const MAX_TOASTS = 3;

export interface ToastExtras {
  readonly action?: { readonly label: string; readonly onAction: () => void };
  readonly description?: string;
  readonly duration?: number;
}

export type ShowToast = (text: string, extras?: ToastExtras) => string;

export interface ToastApi {
  readonly info: ShowToast;
  readonly success: ShowToast;
  readonly warning: ShowToast;
  readonly danger: ShowToast;
  readonly dismiss: (id?: string) => void;
}

const SDK_TYPES = {
  info: "info",
  success: "success",
  warning: "warning",
  danger: "error",
} as const;

const TYPE_ICONS: Readonly<Record<string, IconName>> = {
  info: "info",
  success: "check",
  warning: "warning",
  error: "danger",
  default: "info",
};

export function createToastApi(toaster: Toaster<ReactNode>): ToastApi {
  const show =
    (tone: ToastTone): ShowToast =>
    (text, extras) =>
      toaster(text, {
        type: SDK_TYPES[tone],
        duration: extras?.duration ?? TOAST_MS[tone],
        ...(extras?.description === undefined ? {} : { description: extras.description }),
        ...(extras?.action === undefined ? {} : { action: extras.action }),
      });
  return {
    info: show("info"),
    success: show("success"),
    warning: show("warning"),
    danger: show("danger"),
    dismiss: (id) => toaster.dismiss(id),
  };
}

interface ToastState {
  readonly toaster: Toaster<ReactNode>;
  readonly api: ToastApi;
}

const ToastContext = createContext<ToastState | null>(null);

export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [toaster] = useState(() => createToaster());
  const value = useMemo(() => ({ toaster, api: createToastApi(toaster) }), [toaster]);
  useEffect(() => () => toaster.dismiss(), [toaster]);
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

function useToastState(): ToastState {
  const value = useContext(ToastContext);
  if (value === null) throw new Error("useToast needs a ToastProvider");
  return value;
}

export function useToast(): ToastApi {
  return useToastState().api;
}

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
