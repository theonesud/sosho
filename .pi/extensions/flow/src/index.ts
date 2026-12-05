import { writeFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const FORMAT_ENV = "SOSHO_WORKFLOW_RESPONSE_FORMAT";
export const TOOLS_FILE_ENV = "SOSHO_WORKFLOW_TOOLS_FILE";

type Payload = Record<string, unknown>;

function isPayload(value: unknown): value is Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Adds the response format to a request that declares no tools. A forced JSON schema
// would block a tool call, so a request with tools keeps its own shape.
export function withResponseFormat(payload: unknown, raw: string | undefined): Payload | undefined {
  if (!raw || !isPayload(payload)) {
    return undefined;
  }
  const tools = payload.tools;
  if (Array.isArray(tools) && tools.length > 0) {
    return undefined;
  }
  return { ...payload, response_format: JSON.parse(raw) };
}

export default function (pi: ExtensionAPI) {
  pi.on("before_provider_request", (event) => withResponseFormat(event.payload, process.env[FORMAT_ENV]));

  pi.on("session_start", () => {
    const target = process.env[TOOLS_FILE_ENV];
    if (!target) {
      return;
    }
    const tools = pi.getAllTools().map((tool) => ({
      name: tool.name,
      description: String(tool.description ?? "").split("\n")[0],
    }));
    writeFileSync(target, JSON.stringify(tools));
    process.exit(0);
  });
}
