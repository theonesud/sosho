import { createToaster, type Toaster } from "@ui-sdk/react/toast";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { type NotifyInput, notifications } from "../notify/store";
import type { RouteBase } from "../package";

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
  readonly route?: RouteBase;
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

export type NotifySink = (input: NotifyInput) => void;

export function createToastApi(toaster: Toaster<ReactNode>, sink?: NotifySink): ToastApi {
  const show =
    (tone: ToastTone): ShowToast =>
    (text, extras) => {
      sink?.({
        tone,
        text,
        ...(extras?.description === undefined ? {} : { description: extras.description }),
        ...(extras?.route === undefined ? {} : { route: extras.route }),
      });
      return toaster(text, {
        type: SDK_TYPES[tone],
        duration: extras?.duration ?? TOAST_MS[tone],
        ...(extras?.description === undefined ? {} : { description: extras.description }),
        ...(extras?.action === undefined ? {} : { action: extras.action }),
      });
    };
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
  const value = useMemo(
    () => ({ toaster, api: createToastApi(toaster, (input) => notifications.add(input)) }),
    [toaster],
  );
  useEffect(() => () => toaster.dismiss(), [toaster]);
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}

export function useToastState(): ToastState {
  const value = useContext(ToastContext);
  if (value === null) throw new Error("useToast needs a ToastProvider");
  return value;
}

export function useToast(): ToastApi {
  return useToastState().api;
}
