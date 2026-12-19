import { type NotifyInput, notifications } from "./store";

const supported = (): boolean => typeof Notification !== "undefined";

export function requestDesktopPermission(): void {
  if (!supported() || Notification.permission !== "default") return;
  void Notification.requestPermission();
}

function pageIsAway(): boolean {
  return document.visibilityState !== "visible" || !document.hasFocus();
}

export function sendDesktopNotice(title: string, body: string): void {
  if (!supported() || Notification.permission !== "granted" || !pageIsAway()) return;
  new Notification(title, { body });
}

export function announce(input: NotifyInput): void {
  if (notifications.add(input) === null) return;
  sendDesktopNotice(
    input.description ?? input.text,
    input.description === undefined ? "" : input.text,
  );
}
