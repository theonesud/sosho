import { describe, expect, it } from "vitest";
import { createTypeaheadBuffer, triggerLoadMessage, zoneTypeahead } from "./trigger-model";

const zones = ["UTC", "Asia/Calcutta", "America/New_York"];
const press = (
  key: string,
  extra: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {},
) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...extra,
});

describe("zone typeahead", () => {
  it("returns the matching zone for typed letters", () => {
    const buffer = createTypeaheadBuffer();
    expect(zoneTypeahead(zones, buffer, press("a"))).toEqual({
      handled: true,
      zone: "Asia/Calcutta",
    });
    expect(zoneTypeahead(zones, buffer, press("m"))).toEqual({
      handled: true,
      zone: "America/New_York",
    });
  });

  it("handles a key that matches nothing without a zone", () => {
    const buffer = createTypeaheadBuffer();
    expect(zoneTypeahead(zones, buffer, press("q"))).toEqual({ handled: true, zone: null });
  });

  it("ignores modified keys, named keys and a leading space", () => {
    const buffer = createTypeaheadBuffer();
    expect(zoneTypeahead(zones, buffer, press("a", { ctrlKey: true })).handled).toBe(false);
    expect(zoneTypeahead(zones, buffer, press("ArrowDown")).handled).toBe(false);
    expect(zoneTypeahead(zones, buffer, press(" ")).handled).toBe(false);
  });
});

describe("trigger load message", () => {
  it("is null without an error and quotes the error text otherwise", () => {
    expect(triggerLoadMessage(null)).toBeNull();
    expect(triggerLoadMessage(new Error("HTTP 500"))).toBe(
      "The trigger details did not load: HTTP 500",
    );
  });
});
