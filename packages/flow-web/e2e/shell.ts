import { chromium, type Locator, type Page } from "playwright-core";
import { deleteMade } from "./cleanup";
import { end, humanWorkflow, start } from "./sub-data";

const BASE = process.env.FLOW_WEB_URL ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const OUT = process.env.SHOT_DIR ?? "/tmp/flow-web";
const RUN = Date.now().toString(36);
const ID = { plain: `pw14_${RUN}_plain`, form: `pw14_${RUN}_form` };
const MADE: string[] = [];

function require(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${OUT}/r1-${name}.png` });
  console.log(`shot ${name}`);
}

async function api(page: Page, method: string, path: string, body?: unknown) {
  const response = await page.request.fetch(`${BASE}/api${path}`, {
    method,
    headers: { Origin: BASE },
    ...(body === undefined ? {} : { data: body }),
  });
  return { status: response.status(), text: await response.text() };
}

async function seed(page: Page, id: string, inputs: readonly string[]): Promise<void> {
  MADE.push(id);
  await api(page, "POST", "/workflows", { id, name: id });
  const workflow = { id, nodes: [start(inputs), end([])], wires: [] };
  const saved = await api(page, "POST", `/workflows/${id}/versions`, { workflow, base_version: 0 });
  require(saved.status === 201, `seed ${id} gave ${saved.status}`);
}

function group(page: Page, id: string): Locator {
  return page.locator(`[data-group="${id}"]`);
}

async function menu(page: Page, id: string, label: string, item: string): Promise<void> {
  await group(page, id).hover();
  await page
    .getByRole("button", { name: `Actions for ${label}` })
    .first()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE}${path}`);
  await page.locator(".workspace-panel").waitFor();
}

async function checkRoutes(page: Page): Promise<void> {
  await page.goto(`${BASE}/nope`);
  await page.getByText("Page not found").waitFor();
  await open(page, "/w/pw14_missing");
  await page.getByText("Workflow not found").waitFor();
  await open(page, `/w/${ID.plain}`);
  await page.locator(".hud").waitFor();
  require(new URL(page.url()).hash === "", "the route must not use a hash");
  console.log("routes: not found, missing workflow, and /w/:id are paths");
}

async function checkControls(page: Page): Promise<void> {
  for (const name of ["Zoom in", "Zoom out", "Fit graph"]) {
    await page.getByRole("button", { name, exact: true }).waitFor();
  }
  await page.getByRole("button", { name: "Shortcuts" }).click();
  await page.getByText("Undo, redo").waitFor();
  await shot(page, "shortcuts");
  await page.keyboard.press("Escape");
  await shot(page, "controls");
  await page.getByRole("button", { name: "Collapse panel" }).click();
  await page.locator(".workspace-panel[data-collapsed]").waitFor();
  await page.reload();
  await page.locator(".workspace-panel[data-collapsed]").waitFor();
  await shot(page, "collapsed");
  await page.getByRole("button", { name: "Expand panel" }).click();
  console.log("bottom controls, shortcuts popover, and the panel collapse that survives a reload");
}

async function checkRun(page: Page): Promise<void> {
  await open(page, `/w/${ID.plain}`);
  await shot(page, "panel");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.waitForURL(/run=/);
  await page.locator(".hud .badge").waitFor();
  await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
  await page.getByRole("tab", { name: /Runs/ }).click();
  await page.locator(".wp-run", { hasText: ID.plain }).first().waitFor();
  await shot(page, "runs");
  await open(page, `/w/${ID.form}`);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("textbox", { name: "topic" }).waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();
  console.log("Run starts at once without inputs and opens the form with Start inputs");
}

async function checkCancel(page: Page): Promise<void> {
  const id = `pw14_${RUN}_ask`;
  MADE.push(id);
  await api(page, "POST", "/workflows", { id, name: id });
  const saved = await api(page, "POST", `/workflows/${id}/versions`, {
    workflow: humanWorkflow(id),
    base_version: 0,
  });
  require(saved.status === 201, `seed ${id} gave ${saved.status}`);
  const made = await api(page, "POST", `/workflows/${id}/runs`, { inputs: { topic: "tea" } });
  const runId = (JSON.parse(made.text) as { run_id: string }).run_id;
  await open(page, `/w/${id}?run=${runId}`);
  await page.locator('.hud .badge[data-status="waiting"]').waitFor();
  require((await page.getByRole("button", { name: "Edit", exact: true }).count()) ===
    0, "Edit shows");
  require((await page.getByRole("button", { name: "Resume" }).count()) === 0, "Resume shows early");
  await shot(page, "run-waiting");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.locator('.hud .badge[data-status="cancelled"]').waitFor();
  await page.getByRole("button", { name: "Edit", exact: true }).waitFor();
  await page.getByRole("button", { name: "Resume" }).waitFor();
  await shot(page, "run-cancelled");
  const pending = await api(page, "GET", `/runs/${runId}/human/requests`);
  require(pending.text === "[]", "the request of a cancelled run stays open");
  await page.getByRole("button", { name: "Resume" }).click();
  await page.locator('.hud .badge[data-status="waiting"]').waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).waitFor();
  console.log("run mode shows Cancel while active, then Resume after a cancel");
}

async function count(page: Page, type: string): Promise<number> {
  return page.locator(`[data-node-card][data-type="${type}"]`).count();
}

async function agents(page: Page, expected: number): Promise<void> {
  await page.waitForFunction(
    (want) => document.querySelectorAll('[data-node-card][data-type="agent"]').length === want,
    expected,
  );
}

async function checkEditing(page: Page): Promise<void> {
  await open(page, `/w/${ID.form}`);
  await page.getByRole("button", { name: "Add node" }).click();
  await page.getByRole("menuitem", { name: "Agent" }).click();
  await page.locator('[data-node-card][data-type="agent"][data-selected]').waitFor();
  await shot(page, "hud");
  await page.keyboard.press("Escape");
  await page.locator('[data-node-card][data-type="agent"]').click({ position: { x: 200, y: 50 } });
  await page.keyboard.press("Control+d");
  await agents(page, 2);
  await page.keyboard.press("Control+z");
  await agents(page, 1);
  await page.keyboard.press("Control+Shift+z");
  await agents(page, 2);
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "Copy", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("[data-node-card][data-selected]").waitFor({ state: "detached" });
  await page
    .locator('[data-node-card][data-type="agent"]')
    .first()
    .click({ position: { x: 200, y: 50 } });
  await page.keyboard.press("Delete");
  await agents(page, 1);
  require((await count(page, "start")) === 1, "a second Start was pasted");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  require((await count(page, "agent")) === 0, "undo did not remove the added node");
  console.log("add, duplicate, undo, redo, select all, escape, delete, and a single Start");
}

async function checkManagement(page: Page): Promise<void> {
  await open(page, `/w/${ID.plain}`);
  await menu(page, ID.plain, ID.plain, "Rename");
  const renamed = `${ID.plain} renamed`;
  await page.getByRole("textbox", { name: `Rename ${ID.plain}` }).fill(renamed);
  await page.keyboard.press("Enter");
  await group(page, ID.plain).locator(".wp-name", { hasText: renamed }).first().waitFor();
  await menu(page, ID.plain, renamed, "Duplicate");
  await page.waitForURL(new RegExp(`/w/${ID.plain}_copy`));
  MADE.push(`${ID.plain}_copy`);
  await shot(page, "duplicated");
  const download = page.waitForEvent("download");
  await group(page, ID.plain).locator('[data-row="version"] button').first().click();
  await page.getByRole("menuitem", { name: "Export as JSON" }).click();
  const path = await (await download).path();
  await page.locator('input[type="file"]').setInputFiles(path);
  await page.waitForURL((url) => url.search.includes("v=1") && !url.pathname.includes("_copy"));
  MADE.push(new URL(page.url()).pathname.split("/").pop() ?? "");
  console.log("rename, duplicate, export, and import");
}

async function checkDelete(page: Page): Promise<void> {
  const id = `${ID.plain}_copy`;
  await open(page, `/w/${id}`);
  await menu(page, id, `${ID.plain} renamed copy`, "Delete");
  await page.getByRole("alertdialog").getByText("all of its runs").waitFor();
  await shot(page, "delete-dialog");
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForFunction((gone) => !location.pathname.endsWith(gone), id);
  require((await api(page, "GET", `/workflows/${id}`)).status ===
    404, "the workflow is not deleted");
  console.log("delete asks first, deletes the workflow, and moves to the next one");
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(`${BASE}/`);
    await seed(page, ID.plain, []);
    await seed(page, ID.form, ["topic"]);
    await checkRoutes(page);
    await checkControls(page);
    await checkRun(page);
    await checkCancel(page);
    await checkEditing(page);
    await checkManagement(page);
    await checkDelete(page);
    require(errors.length === 0, `page errors: ${errors.join("; ")}`);
    console.log("ok");
  } catch (error) {
    await page.screenshot({ path: `${OUT}/r1-failure.png` });
    throw error;
  } finally {
    try {
      await deleteMade(page, `pw14_${RUN}`, MADE);
    } finally {
      await browser.close();
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
