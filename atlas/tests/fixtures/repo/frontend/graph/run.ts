export const loadRun = (id: string) =>
  fetch(`/api/workflow/runs/${id}/?verbose=1`, { method: "GET" });

export const showRun = (id: string): number => (loadRun(id) ? id.length : 0);
