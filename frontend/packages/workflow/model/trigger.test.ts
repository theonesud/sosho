import { describe, expect, it } from "vitest";
import type { Port } from "./schema/workflow";
import {
  hookPath,
  listedTimeZones,
  localTimeZone,
  newSchedule,
  scheduledState,
  scheduleSummary,
  startMethodFor,
  timeZoneOptions,
  webhookUrl,
  withEvery,
  withMinute,
  withTime,
  withWeekday,
} from "./trigger";

describe("webhook URL", () => {
  it("uses the workflow id when the path is empty and the override when it is set", () => {
    const empty = { kind: "webhook", path: "" } as const;
    const named = { kind: "webhook", path: "incoming" } as const;
    expect(hookPath("daily-digest", empty)).toBe("daily-digest");
    expect(hookPath("daily-digest", named)).toBe("incoming");
    expect(webhookUrl("http://127.0.0.1:3000", "daily-digest", empty)).toBe(
      "http://127.0.0.1:3000/api/workflow/hooks/daily-digest",
    );
    expect(webhookUrl("https://sosho.example", "daily-digest", named)).toBe(
      "https://sosho.example/api/workflow/hooks/incoming",
    );
  });
});

describe("schedule form", () => {
  const zone = "Asia/Kolkata";

  it("starts at every day 09:00 in the given time zone", () => {
    expect(startMethodFor("schedule", zone)).toEqual(newSchedule(zone));
    expect(newSchedule(zone)).toMatchObject({ every: "day", at: "09:00", timezone: zone });
    expect(startMethodFor("manual", zone)).toEqual({ kind: "manual" });
    expect(startMethodFor("webhook", zone)).toEqual({ kind: "webhook", path: "" });
  });

  it("maps each control change into the structure and keeps the other fields", () => {
    const base = newSchedule(zone);
    expect(withEvery(base, "week").every).toBe("week");
    expect(withTime(base, "18:30").at).toBe("18:30");
    expect(withTime(base, "")).toBe(base);
    expect(withTime(base, "25:00")).toBe(base);
    expect(withMinute(base, 15).minute).toBe(15);
    expect(withMinute(base, 99).minute).toBe(59);
    expect(withMinute(base, null)).toBe(base);
    expect(withWeekday(base, "5").weekday).toBe(5);
    expect(withWeekday(base, "9")).toBe(base);
    expect(withEvery(withTime(base, "07:05"), "cron")).toMatchObject({
      at: "07:05",
      timezone: zone,
    });
  });

  it("says the schedule in plain words with the time zone", () => {
    const base = newSchedule(zone);
    expect(scheduleSummary(base)).toBe("Every day at 09:00, Asia/Kolkata");
    expect(scheduleSummary({ ...base, every: "hour", minute: 5 })).toBe(
      "Every hour at minute 05, Asia/Kolkata",
    );
    expect(scheduleSummary({ ...base, every: "weekday", at: "18:00" })).toBe(
      "Every weekday at 18:00, Asia/Kolkata",
    );
    expect(scheduleSummary({ ...base, every: "week", weekday: 0 })).toBe(
      "Every Sunday at 09:00, Asia/Kolkata",
    );
    expect(scheduleSummary({ ...base, every: "cron", cron: " 0 9 * * 1-5 " })).toBe(
      "Cron 0 9 * * 1-5, Asia/Kolkata",
    );
    expect(scheduleSummary({ ...base, every: "cron" })).toBe("No cron text yet, Asia/Kolkata");
  });

  it("reads the local time zone and lists zones with the current one included", () => {
    expect(localTimeZone()).not.toBe("");
    const listed = listedTimeZones();
    expect(listed.length).toBeGreaterThan(100);
    const options = timeZoneOptions("Mars/Base", ["Europe/Paris", "Asia/Tokyo"]);
    expect(options.map((o) => o.value)).toEqual(["Asia/Tokyo", "Europe/Paris", "Mars/Base", "UTC"]);
  });

  it("marks an input of a scheduled workflow as default or missing", () => {
    const withDefault: Port = { name: "a", type: { kind: "text" }, default: "x" };
    const without: Port = { name: "b", type: { kind: "text" }, default: null };
    expect(scheduledState(withDefault)).toBe("default");
    expect(scheduledState(without)).toBe("missing");
  });
});
