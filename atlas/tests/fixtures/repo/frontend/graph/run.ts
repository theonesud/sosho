export const loadRun = (id: string) =>
  fetch(`/api/workflow/runs/${id}/?verbose=1`, { method: "GET" });

export const showRun = (id: string): number => (loadRun(id) ? id.length + (loadItem(id) ? 0 : 1) : 0);

const API = "/api";

export const calls = {
  getItem: (id: string) => ({
    path: `${API}/workflow/items/${id}`,
  }),
};

export const api = {
  getItem: (id: string) => fetch(calls.getItem(id).path),
};

export const loadItem = (id: string) => api.getItem(id);
