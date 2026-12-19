import { describe, expect, it } from "vitest";
import type { WorkflowSummary } from "../model/schema/workflow";
import {
  filterWorkflows,
  RUNS_SHOWN,
  runningRows,
  runsOfWorkflow,
  visibleRuns,
} from "./panel-model";
import type { RunRow } from "./run-list";

const row = (
  runId: string,
  status: RunRow["status"],
  startedAt: string,
  workflowId = "w1",
): RunRow => ({
  runId,
  workflowId,
  name: workflowId,
  version: 1,
  startedAt,
  status,
});
const summary = (name: string) => ({ id: name, name }) as WorkflowSummary;

describe("workflows panel model", () => {
  it("filters workflows by name, ignoring case and spaces", () => {
    const items = [summary("Daily report"), summary("Import"), summary("report-2")];
    expect(filterWorkflows(items, "  REPORT ").map((item) => item.name)).toEqual([
      "Daily report",
      "report-2",
    ]);
    expect(filterWorkflows(items, " ")).toBe(items);
  });

  it("puts waiting runs first in the Running group and drops finished runs", () => {
    const rows = [
      row("a", "running", "2026-12-04T10:00:00Z"),
      row("b", "succeeded", "2026-12-04T11:00:00Z"),
      row("c", "waiting", "2026-12-04T09:00:00Z", "w2"),
      row("d", "failed", "2026-12-04T12:00:00Z"),
    ];
    expect(runningRows(rows).map((r) => r.runId)).toEqual(["c", "a"]);
  });

  it("lists the runs of one workflow newest first and limits them to 10", () => {
    const rows = Array.from({ length: 14 }, (_, at) =>
      row(`r${at}`, "succeeded", `2026-12-04T10:${String(at).padStart(2, "0")}:00Z`),
    );
    rows.push(row("other", "running", "2026-12-05T10:00:00Z", "w2"));
    const own = runsOfWorkflow(rows, "w1");
    expect(own).toHaveLength(14);
    expect(own[0]?.runId).toBe("r13");
    expect(visibleRuns(own, RUNS_SHOWN)).toHaveLength(10);
    expect(visibleRuns(own, RUNS_SHOWN + 10)).toHaveLength(14);
  });
});
