import { describe, expect, it } from "vitest";
import { relativeTime } from "./relative-time";
import { attentionCount, createNotifyStore, unreadCount } from "./store";

describe("notify store", () => {
  it("tracks unread and attention entries until the owner opens them", () => {
    let clock = 1000;
    const store = createNotifyStore(() => clock);
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    store.add({ tone: "success", text: "Saved." });
    clock = 2000;
    const failed = store.add({ tone: "danger", text: "Run failed.", route: { kind: "home" } });
    store.add({ tone: "warning", text: "A run waits.", attention: true });
    expect(calls).toBe(3);
    expect(store.snapshot().map((entry) => entry.text)).toEqual([
      "A run waits.",
      "Run failed.",
      "Saved.",
    ]);
    expect(unreadCount(store.snapshot())).toBe(3);
    expect(attentionCount(store.snapshot())).toBe(2);

    store.markAllRead();
    expect(unreadCount(store.snapshot())).toBe(0);
    expect(attentionCount(store.snapshot())).toBe(2);

    expect(store.open(failed?.id ?? -1)?.route).toEqual({ kind: "home" });
    expect(attentionCount(store.snapshot())).toBe(1);
    expect(store.open(999)).toBeNull();
  });

  it("keeps the newest entries within the limit and skips a repeated waiting entry", () => {
    const store = createNotifyStore(() => 0, 100);
    for (let index = 0; index < 105; index += 1) {
      store.add({ tone: "info", text: `Note ${index}` });
    }
    expect(store.snapshot()).toHaveLength(100);
    expect(store.snapshot()[0]?.text).toBe("Note 104");
    expect(store.snapshot().at(-1)?.text).toBe("Note 5");

    const wait = { tone: "warning", text: "Waits", attention: true, dedupe: "wait:r1" } as const;
    const first = store.add(wait);
    expect(store.add(wait)).toBeNull();
    store.open(first?.id ?? -1);
    expect(store.add(wait)).not.toBeNull();
  });

  it("words the age of an entry", () => {
    expect(relativeTime(0, 30_000)).toBe("just now");
    expect(relativeTime(0, 5 * 60_000)).toBe("5 min ago");
    expect(relativeTime(0, 3 * 3_600_000)).toBe("3 h ago");
    expect(relativeTime(0, 2 * 86_400_000)).toBe("2 d ago");
  });
});
