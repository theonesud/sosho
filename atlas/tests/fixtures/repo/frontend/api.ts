const API_PREFIX = "/api";
const WORKFLOW_PATH = "/workflow";

export const apiUrl = (path: string): string => `${API_PREFIX}${path}`;

const get = (path: string) => ({ method: "GET", path });

export const calls = {
  list: () => get("/items"),
  one: (id: string) => get(`/items/${encodeURIComponent(id)}`),
  create: () => ({ method: "POST", path: "/items" }),
  missing: () => get("/missing"),
};

export function call(spec: { path: string }): Promise<Response> {
  return fetch(apiUrl(`${WORKFLOW_PATH}${spec.path}`));
}

export const streamUrl = (id: string): string =>
  `${API_PREFIX}${WORKFLOW_PATH}/runs/${encodeURIComponent(id)}/events`;

export const loadRun = (id: string) =>
  fetch(`/api/workflow/runs/${id}/?verbose=1`, { method: "GET" });

export const health = () => fetch("/api/health");
