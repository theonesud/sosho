import { describe, expect, it } from "vitest";
import type { AtlasIssueKey } from "../scene/types";
import { categoryCountsFrom } from "./counts";
import type { KeyCount } from "./findings-index";

describe("atlas category counts", () => {
  it("counts health findings in health categories", () => {
    const counts = new Map<AtlasIssueKey, KeyCount>([
      ["complexity", { total: 3, errors: 3 }],
      ["broken_call", { total: 2, errors: 2 }],
    ]);
    const out = categoryCountsFrom(counts);
    expect(out.complexity).toBe(3);
    expect(out.live_risk).toBe(2);
    expect(out.fragile_core).toBe(0);
  });
});
