import { z } from "zod";
import { API_PREFIX } from "./paths";

export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    current_version: z.number().optional(),
    problems: z.array(z.unknown()).optional(),
    inputs: z.array(z.unknown()).optional(),
  }),
});

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly currentVersion: number | null;
  readonly problems: readonly unknown[];
  readonly inputs: readonly unknown[];

  constructor(
    status: number,
    code: string,
    message: string,
    currentVersion: number | null,
    problems: readonly unknown[],
    inputs: readonly unknown[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.currentVersion = currentVersion;
    this.problems = problems;
    this.inputs = inputs;
  }
}

export function failureOf(status: number, text: string): ApiError {
  const fallback = new ApiError(status, "http_error", `HTTP ${status}`, null, []);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fallback;
  }
  const parsed = errorEnvelopeSchema.safeParse(json);
  if (!parsed.success) return fallback;
  const { code, message, current_version, problems, inputs } = parsed.data.error;
  return new ApiError(status, code, message, current_version ?? null, problems ?? [], inputs ?? []);
}

export function requestInit(init?: { readonly method: string; readonly body?: unknown }) {
  return {
    method: init?.method ?? "GET",
    ...(init === undefined || init.body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
  };
}

export const apiUrl = (path: string): string => `${API_PREFIX}${path}`;

async function failure(response: Response): Promise<ApiError> {
  return failureOf(response.status, await response.text());
}

export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: { readonly method: string; readonly body: unknown },
): Promise<T> {
  const response = await fetch(apiUrl(path), requestInit(init));
  if (!response.ok) throw await failure(response);
  return schema.parse(await response.json());
}

export async function requestEmpty(
  path: string,
  init: { readonly method: string; readonly body?: unknown },
) {
  const response = await fetch(apiUrl(path), requestInit(init));
  if (!response.ok) throw await failure(response);
}
