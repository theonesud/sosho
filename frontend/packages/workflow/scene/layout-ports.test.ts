import { expect, it } from "vitest";
import { withPorts } from "../model/ports";
import type { DerivedPorts } from "../model/schema/workflow";
import { agentNode, endNode, makeWorkflow, plain, port, startNode } from "../model/test-support";
import { checkArrived, NO_CHECK, reduceCheck } from "../parts/draft-check";
import { layoutGraph } from "./layout";

const CHAIN = plain(
  makeWorkflow(
    [
      startNode("start", []),
      agentNode("scan", "Scan {topic}"),
      agentNode("report", "Report {scan}"),
      endNode("end", []),
    ],
    [
      { from_node: "start", from_port: "topic", to_node: "scan", to_port: "topic" },
      { from_node: "scan", from_port: "scan", to_node: "report", to_port: "scan" },
      { from_node: "report", from_port: "report", to_node: "end", to_port: "report" },
    ],
  ),
);

const DERIVED: Record<string, DerivedPorts> = {
  start: { inputs: [], outputs: [port("topic")] },
  scan: { inputs: [port("topic")], outputs: [port("scan")] },
  report: { inputs: [port("scan")], outputs: [port("report")] },
  end: { inputs: [port("report")], outputs: [] },
};

it("lays out with the ports from the check and waits for the first check of a load", () => {
  const bare = layoutGraph(withPorts(CHAIN, {}), new Map());
  const ported = layoutGraph(withPorts(CHAIN, DERIVED), new Map());
  const scan = ported.nodes.get("scan");
  expect(scan?.inputs.map((row) => row.path)).toEqual(["topic"]);
  expect(scan?.outputs.map((row) => row.path)).toEqual(["scan"]);
  expect(bare.nodes.get("scan")?.inputs).toEqual([]);
  expect(scan?.rect.height).toBeGreaterThan(bare.nodes.get("scan")?.rect.height ?? 0);
  expect(ported.height).toBeGreaterThan(bare.height);

  let state = reduceCheck(NO_CHECK, { type: "sent", ticket: 1, loadKey: "1:1" });
  expect(checkArrived(state, "1:1")).toBe(false);
  state = reduceCheck(state, {
    type: "received",
    loadKey: "1:1",
    ticket: 1,
    result: { problems: [], derived: DERIVED, updates: {}, sources: {} },
  });
  expect(checkArrived(state, "1:1")).toBe(true);
  expect(checkArrived(state, "2:1")).toBe(false);
  state = reduceCheck(state, { type: "sent", ticket: 2, loadKey: "2:1" });
  state = reduceCheck(state, { type: "failed", ticket: 2, loadKey: "2:1", message: "offline" });
  expect(checkArrived(state, "2:1")).toBe(true);
});

it("shows the canvas only for the key whose check answered, in any order of sends and answers", () => {
  const answer = { problems: [], derived: DERIVED, updates: {}, sources: {} };
  let state = reduceCheck(NO_CHECK, { type: "sent", ticket: 1, loadKey: "A" });
  state = reduceCheck(state, { type: "sent", ticket: 2, loadKey: "B" });
  state = reduceCheck(state, { type: "received", ticket: 1, loadKey: "A", result: answer });
  expect(checkArrived(state, "A")).toBe(false);
  expect(checkArrived(state, "B")).toBe(false);
  state = reduceCheck(state, { type: "received", ticket: 2, loadKey: "B", result: answer });
  expect(checkArrived(state, "B")).toBe(true);

  let late = reduceCheck(NO_CHECK, { type: "sent", ticket: 1, loadKey: "A" });
  late = reduceCheck(late, { type: "received", ticket: 1, loadKey: "A", result: answer });
  expect(checkArrived(late, "A")).toBe(true);
  expect(checkArrived(late, "B")).toBe(false);
  late = reduceCheck(late, { type: "sent", ticket: 2, loadKey: "B" });
  expect(checkArrived(late, "B")).toBe(false);
  late = reduceCheck(late, { type: "received", ticket: 2, loadKey: "B", result: answer });
  expect(checkArrived(late, "B")).toBe(true);
});
