import { chromium, type Locator, type Page } from "playwright-core";
import { deleteMade } from "./cleanup";
import { HUMAN_PORTS, humanWorkflow, LIST_PORTS, listWorkflow, shell, wrapper } from "./sub-data";

const BASE = process.env.FLOW_WEB_URL ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const OUT = process.env.SHOT_DIR ?? "/tmp/flow-web";
const RUN = `pw10_${Date.now().toString(36)}`;
const ID = {
  list: `${RUN}_list`,
  ask: `${RUN}_ask`,
  mid: `${RUN}_mid`,
  outer: `${RUN}_outer`,
  parent: `${RUN}_parent`,
  hparent: `${RUN}_hparent`,
};

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function require(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${OUT}/step10-${name}.png` });
  say(`shot ${name}`);
}

async function call(page: Page, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await page.request.fetch(`${BASE}/api${path}`, {
    method,
    headers: { Origin: BASE },
    ...(body === undefined ? {} : { data: body }),
  });
  require(response.ok(), `${method} ${path} gave ${response.status()} ${await response.text()}`);
  return response.json();
}

async function seed(page: Page, id: string, workflow: unknown, clean = true): Promise<number> {
  await call(page, "POST", "/workflows", { id, name: id });
  const saved = await call(page, "POST", `/workflows/${id}/versions`, {
    workflow,
    base_version: 0,
  });
  const version = (saved as { version: number; problems: unknown[] }).version;
  const problems = (saved as { problems: unknown[] }).problems;
  require(!clean || problems.length === 0, `${id} has problems: ${JSON.stringify(problems)}`);
  return version;
}

async function startRun(page: Page, id: string, version: number, inputs: object) {
  const made = await call(page, "POST", `/workflows/${id}/runs`, { version, inputs });
  return (made as { run_id: string }).run_id;
}

function card(page: Page, path: string): Locator {
  return page.locator(`[data-node-card][data-path="${path}"]`);
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE}${path}`);
  await page.reload();
}

async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  require(a !== null && b !== null, "a dot has no box");
  if (!a || !b) return;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

function dot(page: Page, side: "in" | "out", node: string, name: string): Locator {
  return page.locator(`[data-dot="${side}"][data-node="${node}"][data-port="${name}"]`);
}

async function wireUp(page: Page, frameId: string): Promise<void> {
  await dot(page, "in", frameId, "topic").waitFor();
  await wait(700);
  await drag(page, dot(page, "out", "start", "topic"), dot(page, "in", frameId, "topic"));
  await wait(900);
  await drag(page, dot(page, "out", frameId, "items"), dot(page, "in", "end", "items"));
  await wait(900);
  const wires = await page.locator(`[data-wire]:not([data-wire^="${frameId}/"])`).count();
  require(wires === 2, `the parent has ${wires} wires, expected 2`);
}

async function buildParent(page: Page): Promise<string> {
  await seed(page, ID.parent, shell(ID.parent), false);
  await open(page, `/w/${ID.parent}`);
  await card(page, "start").waitFor();
  await page.getByRole("button", { name: "Add node" }).click();
  await page.getByRole("menuitem", { name: "Workflow" }).click();
  await page.getByRole("combobox", { name: "Workflow" }).click();
  await page.getByRole("option", { name: ID.list }).click();
  const frameCard = page.locator('[data-node-card][data-type="workflow"]');
  await frameCard.locator(".frame-version").waitFor();
  const frameId = (await frameCard.getAttribute("data-path")) ?? "";
  require(frameId !== "", "the frame has no path");
  await page.mouse.click(700, 840);
  await wait(900);
  await wireUp(page, frameId);
  await shot(page, "parent-editor");
  return frameId;
}

async function save(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText(/Saved version \d+/).waitFor();
}

async function runFromEditor(page: Page, topic: string): Promise<string> {
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("textbox", { name: "topic" }).fill(topic);
  await page.getByRole("button", { name: "Start run" }).click();
  await page.waitForURL(/run=/);
  return new URL(page.url()).searchParams.get("run") ?? "";
}

async function innerDone(page: Page, path: string, text: string): Promise<void> {
  const inner = card(page, path);
  await inner.waitFor();
  await page.locator(`[data-node-card][data-path="${path}"][data-status="done"]`).waitFor();
  const preview = (await inner.locator(".preview").first().textContent()) ?? "";
  require(preview.includes(text), `${path} preview "${preview}" lacks "${text}"`);
}

async function checkParentRun(page: Page, frameId: string, topic: string): Promise<string> {
  const runId = await runFromEditor(page, topic);
  await innerDone(page, `${frameId}/lst`, topic);
  await page.locator(`[data-node-card][data-path="${frameId}"][data-status="done"]`).waitFor();
  await page.locator(".wire-chip").first().waitFor();
  const count = (await card(page, frameId).locator(".frame-version").textContent()) ?? "";
  say(`parent run ${runId}: inner node done in the ${count} frame`);
  await wait(500);
  await shot(page, "run-parent");
  return runId;
}

async function checkUpdate(page: Page, frameId: string): Promise<void> {
  const saved = await call(page, "POST", `/workflows/${ID.list}/versions`, {
    workflow: listWorkflow(ID.list, "gamma"),
    base_version: 1,
  });
  require((saved as { version: number }).version === 2, "the sub-workflow did not reach version 2");
  await open(page, `/w/${ID.parent}`);
  await card(page, frameId).waitFor();
  require((await card(page, frameId).getByText("update available").count()) === 0, "early note");
  await card(page, frameId).getByRole("button", { name: "Workflow" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Sub A");
  await save(page);
  const head = card(page, frameId);
  await head.getByText("update available").waitFor();
  const openButton = head.getByRole("button", { name: "Open" });
  require(await openButton.isEnabled(), "Open is disabled for a saved workflow");
  await shot(page, "update-available");
  await head.getByRole("button", { name: "Use v2" }).click();
  await head.getByText("v2", { exact: true }).waitFor();
  await card(page, `${frameId}/lst`).getByText("gamma").waitFor();
  require(await openButton.isDisabled(), "Open stays enabled with unsaved edits");
  require((await head.getByText("update available").count()) === 0, "note stays after switch");
  await head.locator(".frame-controls").hover();
  await shot(page, "update-switched");
  await save(page);
  say("update available shown after the save, the switch is a local edit that the save applies");
}

async function checkOpen(page: Page, frameId: string): Promise<void> {
  await card(page, frameId).getByRole("button", { name: "Open" }).click();
  await page.waitForURL(new RegExp(`/w/${ID.list}(\\?|$)`));
  await card(page, "lst").waitFor();
  await shot(page, "opened-source");
  await page.goBack();
  await card(page, frameId).waitFor();
}

async function checkOldRuns(page: Page, frameId: string, first: string, second: string) {
  await open(page, `/w/${ID.parent}?run=${first}`);
  const old = card(page, frameId);
  await old.getByText("v1", { exact: true }).waitFor();
  await card(page, `${frameId}/lst`).getByText("beta").first().waitFor();
  require((await card(page, `${frameId}/lst`).getByText("gamma").count()) ===
    0, "the old run shows the new sub-workflow version");
  await shot(page, "old-run-v1");
  await page.getByRole("button", { name: "Run history" }).click();
  await page.locator(".history-row", { hasText: "v4" }).first().click();
  await page.waitForURL(new RegExp(`run=${second}`));
  await card(page, frameId).getByText("v2", { exact: true }).waitFor();
  await card(page, `${frameId}/lst`).getByText("gamma").first().waitFor();
  await shot(page, "run-v2-from-history");
  say(`run ${first} shows sub-workflow v1 and run ${second} shows v2`);
}

async function checkHuman(page: Page): Promise<void> {
  await seed(page, ID.ask, humanWorkflow(ID.ask));
  const version = await seed(
    page,
    ID.hparent,
    wrapper(ID.hparent, ID.ask, HUMAN_PORTS, ["topic", "verdict"]),
  );
  const topic = `ticket-${RUN}`;
  const rootRun = await startRun(page, ID.hparent, version, { topic });
  await page.goto(`${BASE}/`);
  await page.getByRole("tab", { name: /Runs/ }).click();
  await page
    .getByRole("status", { name: /wait.* for you/ })
    .first()
    .waitFor();
  await page.locator(".wp-run", { hasText: ID.hparent }).first().click();
  await page.waitForURL(new RegExp(`run=${rootRun}`));
  await card(page, "sub/ask").waitFor();
  await card(page, "sub/ask").locator(".node-title").click();
  await page.locator('[data-node-card][data-path="sub/ask"][data-selected]').waitFor();
  await page.locator(".human-form").waitFor();
  await wait(600);
  await shot(page, "human-inner");
  await page.getByRole("textbox", { name: "verdict" }).fill("approved");
  await page.getByRole("button", { name: "Submit" }).click();
  await page.locator('[data-node-card][data-path="sub"][data-status="done"]').waitFor();
  await page.locator('[data-node-card][data-path="sub/ask"][data-status="done"]').waitFor();
  say("the Runs tab opened the root run, sub/ask was selected, and the form answered it");
}

async function toParent(page: Page): Promise<void> {
  await page.locator(`[data-group="${ID.parent}"] .wp-group-link`).click();
  await page.waitForURL(new RegExp(`/w/${ID.parent}(\\?|$)`));
}

async function dirtyEditor(page: Page): Promise<void> {
  await open(page, `/w/${ID.list}`);
  await card(page, "lst").waitFor();
  await toParent(page);
  await card(page, "start").waitFor();
  await card(page, "start").locator(".node-title").click();
  await page.getByRole("textbox", { name: "Title" }).fill(`edited-${Date.now()}`);
  await page.getByRole("button", { name: "Save", exact: true }).waitFor({ state: "visible" });
}

const onParent = (page: Page) => new RegExp(`/w/${ID.parent}(\\?|$)`).test(page.url());

async function checkLeaveGuard(page: Page): Promise<void> {
  await dirtyEditor(page);
  const dialog = page.getByRole("alertdialog");
  const other = page.locator(`[data-group="${ID.list}"] .wp-group-link`);
  await other.click();
  await dialog.getByText("Leave with unsaved changes?").waitFor();
  await wait(500);
  await shot(page, "fix-leave-dialog");
  await dialog.getByRole("button", { name: "Stay" }).click();
  await dialog.waitFor({ state: "hidden" });
  require(onParent(page), "Stay left the editor");
  require(await page.getByRole("button", { name: "Save", exact: true }).isVisible(), "edits lost");
  await page.goBack();
  await dialog.getByText("Leave with unsaved changes?").waitFor();
  require(onParent(page), "the back button changed the URL");
  await dialog.getByRole("button", { name: "Stay" }).click();
  await dialog.waitFor({ state: "hidden" });
  await other.click();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await page.waitForURL(new RegExp(`/w/${ID.list}(\\?|$)`));
  await dirtyEditor(page);
  await page.goBack();
  await dialog.getByRole("button", { name: "Discard changes" }).click();
  await page.waitForURL(new RegExp(`/w/${ID.list}(\\?|$)`));
  const second = await page.context().newPage();
  await second.goto(BASE);
  await dirtyEditor(second);
  let kind = "";
  second.on("dialog", (item) => {
    kind = item.type();
    void item.dismiss();
  });
  await second.close({ runBeforeUnload: true });
  await wait(500);
  require(kind === "beforeunload", `the tab close gave "${kind}" instead of beforeunload`);
  await page.bringToFront();
  say("panel click, browser back and tab close ask before they drop unsaved edits");
}

async function checkBrokenFrames(page: Page): Promise<void> {
  const broken = `${RUN}_broken`;
  const stale = wrapper(broken, ID.list, LIST_PORTS, ["topic", "items"]);
  await seed(page, broken, stale, false);
  await page.route(`**/api/workflows/${ID.list}/versions/1`, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: "not_found", message: "Version 1 was not found." } },
    }),
  );
  await open(page, `/w/${broken}`);
  const frameCard = card(page, "sub");
  await frameCard.locator(".frame-message").waitFor();
  const text = (await frameCard.locator(".frame-message").textContent()) ?? "";
  require(text.includes("This workflow version could not be loaded"), `message: ${text}`);
  require(text.includes("was not found"), `no reason: ${text}`);
  require((await frameCard.getAttribute("data-frame")) !== null, "the failed node is not a frame");
  await wait(700);
  await shot(page, "fix-frame-load-failed");
  await page.unroute(`**/api/workflows/${ID.list}/versions/1`);
  const loop = `${RUN}_loop`;
  const holder = `${RUN}_cycle`;
  await seed(page, holder, wrapper(holder, loop, LIST_PORTS, ["topic", "items"]), false);
  const looped = wrapper(loop, loop, LIST_PORTS, ["topic", "items"]);
  await page.route(`**/api/workflows/${loop}/versions/1`, (route) =>
    route.fulfill({
      json: { workflow_id: loop, version: 1, workflow: looped, created_at: "2026-12-04T00:00:00Z" },
    }),
  );
  await open(page, `/w/${holder}`);
  const inner = card(page, "sub/sub");
  await inner.locator(".frame-message").waitFor();
  const cycle = (await inner.locator(".frame-message").textContent()) ?? "";
  require(cycle.includes("This workflow contains itself"), `cycle message: ${cycle}`);
  await wait(700);
  await shot(page, "fix-frame-cycle");
  await page.unroute(`**/api/workflows/${loop}/versions/1`);
  say("a failed load and a cycle show a frame with their own message and reason");
}

async function checkNesting(page: Page): Promise<void> {
  const inner = await seed(page, ID.mid, wrapper(ID.mid, ID.list, LIST_PORTS, ["topic", "items"]));
  const version = await seed(
    page,
    ID.outer,
    wrapper(ID.outer, ID.mid, LIST_PORTS, ["topic", "items"]),
  );
  const topic = `deep-${RUN}`;
  const runId = await startRun(page, ID.outer, version, { topic });
  await open(page, `/w/${ID.outer}?run=${runId}`);
  await innerDone(page, "sub/sub/lst", topic);
  await page.locator('[data-node-card][data-path="sub"][data-status="done"]').waitFor();
  await wait(500);
  await shot(page, "nested-two-levels");
  await shot(page, "fix-nested-ports");
  say(`nesting two levels deep ran (mid v${inner})`);
  await checkRerun(page, runId);
  await checkInnerRerun(page, runId);
  await checkCollapse(page);
}

interface NodeRunRow {
  readonly node_id: string;
  readonly attempt: number;
  readonly status: string;
  readonly sub_run_id: string | null;
}

async function frameAttempts(page: Page, runId: string): Promise<readonly NodeRunRow[]> {
  const detail = (await call(page, "GET", `/runs/${runId}`)) as { history: NodeRunRow[] };
  return detail.history.filter((row) => row.node_id === "sub");
}

async function checkRerun(page: Page, runId: string): Promise<void> {
  const first = (await frameAttempts(page, runId)).at(-1)?.sub_run_id ?? null;
  await card(page, "sub").getByRole("button", { name: "Rerun this node" }).click();
  for (let tries = 0; tries < 40; tries += 1) {
    const rows = await frameAttempts(page, runId);
    if (rows.length === 2 && rows.at(-1)?.status === "done") break;
    await wait(250);
  }
  const rows = await frameAttempts(page, runId);
  const next = rows.at(-1)?.sub_run_id ?? null;
  require(rows.length === 2 && next !== null && next !== first, "the rerun made no new sub-run");
  const inner = page.locator(`[data-node-card][data-path="sub/start"][data-run="${next}"]`);
  await inner.waitFor();
  await page.locator('[data-node-card][data-path="sub"][data-status="done"]').waitFor();
  await shot(page, "rerun-new-subrun");
  say(`rerun of the frame node shows its new sub-run ${next}`);
}

async function checkInnerRerun(page: Page, runId: string): Promise<void> {
  const path = "sub/sub/lst";
  const target = card(page, path);
  await page.locator(`[data-node-card][data-path="${path}"][data-status="done"]`).waitFor();
  await target.getByRole("button", { name: "Rerun this node" }).click();
  const attempts = page.getByRole("list", { name: "Attempts" }).getByRole("button");
  await attempts.nth(1).waitFor();
  require((await attempts.count()) === 2, "the inner rerun made no second attempt");
  await page.locator(`[data-node-card][data-path="${path}"][data-status="done"]`).waitFor();
  const parent = await frameAttempts(page, runId);
  require(parent.length >= 2, "the parent lost its attempts");
  await wait(400);
  await shot(page, "fix-inner-rerun");
  say("an inner node of a frame reran in its sub-run, and the events updated the frame");
}

async function checkCollapse(page: Page): Promise<void> {
  const outer = card(page, "sub");
  await wait(1200);
  const before = await outer.boundingBox();
  await outer.getByRole("button", { name: "Collapse to a compact node" }).click();
  await wait(300);
  const after = await outer.boundingBox();
  require(before !== null && after !== null, "the frame has no box");
  if (!before || !after) return;
  const jump = Math.hypot(before.x - after.x, before.y - after.y);
  require(jump < 1.5, `the collapsed frame jumped ${jump}px`);
  require((await page.locator('[data-path^="sub/"]').count()) === 0, "inner nodes stay");
  await shot(page, "collapsed");
  await outer.getByRole("button", { name: "Expand to show the inner nodes" }).click();
  await wait(300);
  const again = await outer.boundingBox();
  require(again !== null &&
    Math.hypot(again.x - before.x, again.y - before.y) < 1.5, "expand jumped");
  await card(page, "sub/sub/lst").waitFor();
  say(`collapse and expand kept the frame in place (${jump.toFixed(2)}px)`);
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  let made: Page | null = null;
  try {
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    const page = await context.newPage();
    made = page;
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await page.goto(BASE);
    await seed(page, ID.list, listWorkflow(ID.list, "beta"));
    const frameId = await buildParent(page);
    await save(page);
    const first = await checkParentRun(page, frameId, `otters-${RUN}`);
    await checkUpdate(page, frameId);
    await checkOpen(page, frameId);
    const second = await checkParentRun(page, frameId, `owls-${RUN}`);
    await checkOldRuns(page, frameId, first, second);
    await checkHuman(page);
    await checkLeaveGuard(page);
    const before = problems.length;
    await checkBrokenFrames(page);
    const expected = "status of 404";
    problems.splice(
      0,
      problems.length,
      ...problems.filter((text, at) => at < before || !text.includes(expected)),
    );
    await checkNesting(page);
    require(problems.length === 0, `console errors: ${problems.join(" | ")}`);
    say("ok");
  } finally {
    try {
      if (made !== null) await deleteMade(made, RUN, []);
    } finally {
      await browser.close();
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
