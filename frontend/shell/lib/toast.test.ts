import { readFileSync } from "node:fs";
import { createToaster } from "@ui-sdk/react/toast";
import { describe, expect, it } from "vitest";
import { createToastApi, MAX_TOASTS, TOAST_MS } from "./toast";

const tokens = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");

function tokenMs(name: string): number {
  const found = new RegExp(`--toast-duration-${name}:\\s*(\\d+)ms`).exec(tokens);
  if (found?.[1] === undefined) throw new Error(`Missing --toast-duration-${name}`);
  return Number(found[1]);
}

describe("shared toast", () => {
  it("gives each tone its type, duration, and announcement, and lets the caller add an action", () => {
    const toaster = createToaster();
    const api = createToastApi(toaster);
    const latest = () => {
      const [first] = toaster.toasts();
      if (first === undefined) throw new Error("No toast in the queue");
      return first;
    };

    api.info("Nothing to paste.");
    expect(latest()).toMatchObject({ title: "Nothing to paste.", type: "info", duration: 4000 });

    api.success("Copied 2 nodes.");
    expect(latest()).toMatchObject({ type: "success", duration: 4000, priority: "polite" });

    api.warning("Saved version 3.", { description: "2 problems. Hover the red marks." });
    expect(latest()).toMatchObject({
      type: "warning",
      duration: 6000,
      description: "2 problems. Hover the red marks.",
    });

    api.danger("Request failed.");
    expect(latest()).toMatchObject({
      type: "error",
      duration: Number.POSITIVE_INFINITY,
      priority: "assertive",
    });

    api.info("Node deleted.", {
      action: {
        label: "Undo",
        onAction: () => undefined,
      },
      duration: 1000,
    });
    const withAction = latest();
    expect(withAction.duration).toBe(1000);
    expect(withAction.action?.label).toBe("Undo");
    expect(toaster.toasts()).toHaveLength(5);
    const keep = latest().id;
    const gone = api.danger("Not saved.");
    api.dismiss(gone);
    expect(toaster.toasts()).toHaveLength(5);
    expect(toaster.toasts().some((item) => item.id === gone)).toBe(false);
    expect(toaster.toasts().some((item) => item.id === keep)).toBe(true);
    api.dismiss();
    expect(toaster.toasts()).toHaveLength(0);
  });

  it("keeps the duration table equal to the tokens and shows at most three toasts", () => {
    expect(TOAST_MS.info).toBe(tokenMs("info"));
    expect(TOAST_MS.success).toBe(tokenMs("success"));
    expect(TOAST_MS.warning).toBe(tokenMs("warning"));
    expect(MAX_TOASTS).toBe(3);
  });
});
