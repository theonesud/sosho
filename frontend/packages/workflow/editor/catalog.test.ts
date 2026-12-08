import { describe, expect, it } from "vitest";
import type { Role } from "../model/schema/workflow";
import { nodeRoles } from "./catalog";

const role = (name: string, label: string, node: boolean): Role => ({
  name,
  label,
  node,
  description: "",
  backend: "x",
  context_window: null,
  reasoning: false,
  concurrency: 1,
  direct: !node,
});

describe("nodeRoles", () => {
  it("keeps only the roles that an Agent node can use, in order", () => {
    const roles = [
      role("main", "Smart", true),
      role("decision", "Decision", false),
      role("subagent", "Fast", true),
      role("embed", "Embedding", false),
    ];
    expect(nodeRoles(roles).map((r) => r.label)).toEqual(["Smart", "Fast"]);
    expect(nodeRoles([])).toEqual([]);
  });
});
