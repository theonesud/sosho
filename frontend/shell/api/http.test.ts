import { describe, expect, it } from "vitest";
import { ApiError, apiUrl, failureOf, requestInit } from "./http";

describe("J10 http request and error building", () => {
  it("builds the url and init for each method, then turns each failure body into an ApiError", () => {
    expect(apiUrl("/workflow/runs")).toBe("/api/workflow/runs");
    expect(requestInit()).toEqual({ method: "GET" });
    expect(requestInit({ method: "DELETE" })).toEqual({ method: "DELETE" });
    expect(requestInit({ method: "POST", body: { a: 1 } })).toEqual({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"a":1}',
    });

    const invalid = failureOf(
      422,
      JSON.stringify({
        error: { code: "workflow_invalid", message: "bad", problems: [{ code: "x" }] },
      }),
    );
    expect(invalid).toBeInstanceOf(ApiError);
    expect(invalid).toMatchObject({
      status: 422,
      code: "workflow_invalid",
      message: "bad",
      currentVersion: null,
      problems: [{ code: "x" }],
      inputs: [],
    });

    const conflict = failureOf(
      409,
      JSON.stringify({ error: { code: "version_conflict", message: "old", current_version: 7 } }),
    );
    expect(conflict).toMatchObject({ status: 409, code: "version_conflict", currentVersion: 7 });
    expect(conflict.problems).toEqual([]);

    const inputs = failureOf(
      400,
      JSON.stringify({ error: { code: "bad_inputs", message: "m", inputs: [{ port: "p" }] } }),
    );
    expect(inputs.inputs).toEqual([{ port: "p" }]);

    for (const text of ["not json", "<html>", '{"error":"flat"}', "{}"]) {
      expect(failureOf(502, text)).toMatchObject({
        status: 502,
        code: "http_error",
        message: "HTTP 502",
        currentVersion: null,
      });
    }
  });
});
