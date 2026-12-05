import type { Page } from "playwright-core";

const BASE = process.env.FLOW_WEB_URL ?? "http://127.0.0.1:3000";
const ATTEMPTS = 3;

interface Listed {
  readonly id: string;
}

async function send(page: Page, method: string, path: string): Promise<number> {
  const response = await page.request.fetch(`${BASE}/api${path}`, {
    method,
    data: {},
    headers: { Origin: BASE },
  });
  return response.status();
}

async function json<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.fetch(`${BASE}/api${path}`);
  if (!response.ok()) throw new Error(`GET ${path} gave ${response.status()}`);
  return (await response.json()) as T;
}

async function cancelActive(page: Page, id: string): Promise<void> {
  const runs = await json<{ id: string; status: string }[]>(
    page,
    `/workflows/${encodeURIComponent(id)}/runs?limit=200&include_sub_runs=false`,
  );
  for (const run of runs) {
    if (run.status === "running") await send(page, "POST", `/runs/${run.id}/cancel`);
  }
}

async function remove(page: Page, id: string): Promise<boolean> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    await cancelActive(page, id);
    const status = await send(page, "DELETE", `/workflows/${encodeURIComponent(id)}`);
    if (status === 204 || status === 404) return true;
    await page.waitForTimeout(300);
  }
  return false;
}

export async function deleteMade(page: Page, prefix: string, extra: readonly string[]) {
  const all = await json<Listed[]>(page, "/workflows");
  const wanted = new Set([
    ...all.map((item) => item.id).filter((id) => id.startsWith(prefix)),
    ...extra,
  ]);
  const left: string[] = [];
  for (const id of [...wanted].filter((item) => item !== "")) {
    if (!(await remove(page, id))) left.push(id);
  }
  if (left.length > 0) process.stderr.write(`cleanup left ${left.join(", ")}\n`);
  else process.stdout.write(`cleanup removed ${wanted.size} workflows\n`);
  if (left.length > 0) throw new Error(`cleanup could not delete ${left.join(", ")}`);
}
