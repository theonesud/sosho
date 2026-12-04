import { createServer, type Server } from "node:http";
import { chromium, type Page } from "playwright-core";
import { type Frame, type Scene, staticScene } from "./fixtures";
import { frameScene } from "./frame-scene";
import { liveScene, STEPS } from "./live-scene";

const BASE = process.env.FLOW_WEB_URL ?? "http://127.0.0.1:5173";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const OUT = process.env.SHOT_DIR ?? "/tmp/flow-web";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
};

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stream(server: Server, frames: Record<string, readonly Frame[]>): void {
  server.on("request", async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS).end();
      return;
    }
    const list = frames[(request.url ?? "").slice(1)] ?? [];
    response.writeHead(200, { ...CORS, "content-type": "text/event-stream" });
    for (const frame of list) {
      await wait(frame.delay);
      const id = String(frame.event.seq);
      response.write(`id: ${id}\ndata: ${JSON.stringify(frame.event)}\n\n`);
    }
    response.write("event: end\ndata: {}\n\n");
    response.end();
  });
}

function json(route: { fulfill: (o: object) => Promise<void> }, body: unknown): Promise<void> {
  return route.fulfill({ contentType: "application/json", json: body });
}

async function mount(page: Page, scene: Scene, port: number): Promise<void> {
  const base = "**/api";
  await page.route(`${base}/workflows/${scene.workflowId}`, (route) =>
    json(route, {
      id: scene.workflowId,
      name: scene.workflowId,
      description: "",
      created_at: "2026-12-04T10:00:00Z",
      latest_version: 1,
    }),
  );
  await page.route(`${base}/workflows/${scene.workflowId}/versions/1`, (route) =>
    json(route, {
      workflow_id: scene.workflowId,
      version: 1,
      workflow: scene.workflow,
      created_at: "2026-12-04T10:00:00Z",
    }),
  );
  for (const sub of scene.subs ?? []) {
    await page.route(`${base}/workflows/${sub.id}/versions/1`, (route) =>
      json(route, {
        workflow_id: sub.id,
        version: 1,
        workflow: sub.workflow,
        created_at: "2026-12-04T10:00:00Z",
      }),
    );
  }
  await page.route(`${base}/runs/${scene.runId}`, (route) =>
    json(route, {
      run: {
        id: scene.runId,
        workflow_id: scene.workflowId,
        version: 1,
        status: scene.status,
        inputs: {},
        outputs: {},
        error: null,
        failed_node: null,
        parent_run_id: null,
        parent_node_id: null,
        started_at: "2026-12-04T10:00:00Z",
        finished_at: null,
      },
      node_runs: scene.nodeRuns,
      history: scene.nodeRuns,
    }),
  );
  await page.route(`${base}/runs/${scene.runId}/events`, (route) =>
    route.continue({ url: `http://127.0.0.1:${port}/${scene.runId}` }),
  );
  await page.route(`${base}/runs/${scene.runId}/human/requests`, (route) => json(route, []));
}

async function shot(page: Page, name: string, prefix = "step9-fix"): Promise<void> {
  await page.screenshot({ path: `${OUT}/${prefix}-${name}.png` });
  say(`shot ${name}`);
}

function require(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

async function liveCheck(page: Page, scene: Scene): Promise<void> {
  await page.goto(`${BASE}/#/w/${scene.workflowId}/runs/${scene.runId}`);
  const live = page.locator(".live");
  await live.waitFor();
  await shot(page, "live-1-working");
  for (let index = 0; index < STEPS.length; index += 1) {
    const line = STEPS[index] ?? "";
    await live.locator(".live-step", { hasText: line }).waitFor();
    await page.locator(".live-text", { hasText: /\w/ }).waitFor();
    await wait(300);
    await shot(page, `live-${index + 2}-step`);
    const steps = await live.locator(".live-step").allTextContents();
    require(steps.at(-1) === line, `last step line is ${steps.at(-1)}, expected ${line}`);
    require(steps.length <= 2, "more than two step lines show");
    const text = await live.locator(".live-text").textContent();
    require((text ?? "").length > 0, "the live text is empty");
  }
  await page.locator(".run-node[data-status='done'][aria-label='Reader']").waitFor();
  require((await live.count()) === 0, "the live block stays after the node is done");
  await shot(page, "live-6-done");
}

async function frameCheck(page: Page, scene: Scene): Promise<void> {
  await page.goto(`${BASE}/#/w/${scene.workflowId}/runs/${scene.runId}`);
  const live = page.locator('[data-path="sub/bot"] .live');
  await live.waitFor();
  await shot(page, "frame-live-1", "step10");
  for (const line of STEPS) {
    await live.locator(".live-step", { hasText: line }).waitFor();
    await page.locator('[data-path="sub/bot"] .live-text', { hasText: /\w/ }).waitFor();
    require((await live.locator(".live-step").count()) <= 2, "more than two step lines show");
  }
  await shot(page, "frame-live-2", "step10");
  await page.locator('[data-path="sub/bot"][data-status="done"]').waitFor();
  await page.locator('[data-path="sub"][data-status="done"]').waitFor();
  await requireChipsClear(page, "frame run");
  say("inner agent progress shows live in the frame");
}

async function requireChipsClear(page: Page, where: string): Promise<void> {
  const covered = await page.evaluate(() => {
    const solid = [
      ...document.querySelectorAll("[data-node-card]:not([data-frame])"),
      ...document.querySelectorAll("[data-node-card][data-frame] > .node-head"),
    ].map((item) => item.getBoundingClientRect());
    const hits: string[] = [];
    for (const chip of document.querySelectorAll(".wire-chip")) {
      const a = chip.getBoundingClientRect();
      for (const b of solid) {
        const apart =
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        if (!apart) hits.push(chip.textContent ?? "");
      }
    }
    return hits;
  });
  require(covered.length ===
    0, `${where}: wire labels cover a node or a frame: ${covered.join(", ")}`);
}

async function staticCheck(page: Page, scene: Scene): Promise<void> {
  await page.goto(`${BASE}/#/w/${scene.workflowId}/runs/${scene.runId}`);
  const chips = page.locator(".wire-chip");
  await chips.first().waitFor();
  await wait(500);
  await shot(page, "labels");
  await requireChipsClear(page, "static run");
  await page.screenshot({ path: `${OUT}/polish-labels.png` });
  const boxes = await chips.evaluateAll((items) =>
    items.map((item) => {
      const box = item.getBoundingClientRect();
      return [box.left, box.top, box.right, box.bottom];
    }),
  );
  for (const [a, boxA] of boxes.entries()) {
    for (const [b, boxB] of boxes.entries()) {
      if (a >= b || !boxA || !boxB) continue;
      const apart =
        boxA[2] < boxB[0] || boxB[2] < boxA[0] || boxA[3] < boxB[1] || boxB[3] < boxA[1];
      require(apart, `wire labels ${a} and ${b} overlap`);
    }
  }
  const clash = await page.evaluate(() => {
    const hits: string[] = [];
    for (const card of document.querySelectorAll(".run-node")) {
      const blocks = [...card.querySelectorAll(".preview, .port-value")];
      const labels = [...card.querySelectorAll(".port-name, .port-type")];
      for (const block of blocks) {
        for (const label of labels) {
          const a = block.getBoundingClientRect();
          const b = label.getBoundingClientRect();
          const apart =
            a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
          if (!apart) hits.push(`${block.className} over ${label.textContent}`);
        }
      }
    }
    return hits;
  });
  require(clash.length === 0, `previews cover port labels: ${clash.join(", ")}`);
  await chips.last().hover();
  await page.locator("[data-slot='tooltip-content']:not([hidden])").waitFor();
  await shot(page, "tooltip");
  await chips.first().hover();
  await wait(400);
  await chips.first().click();
  await page.locator(".pinned").waitFor();
  await wait(300);
  await shot(page, "pinned");
  await page.keyboard.press("Escape");
  await page.locator(".pinned").waitFor({ state: "detached" });
  await chips.first().click();
  await page.getByRole("button", { name: "Close value" }).click();
  await page.locator(".pinned").waitFor({ state: "detached" });
  say("pinned card closes with Escape and with the close button");
}

async function main(): Promise<void> {
  const scenes = [staticScene(), liveScene(), frameScene()];
  const server = createServer();
  stream(server, Object.fromEntries(scenes.map((scene) => [scene.runId, scene.frames])));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  require(address !== null && typeof address === "object", "the server has no port");
  const { port } = address;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 850 } });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    for (const scene of scenes) await mount(page, scene, port);
    const [fixed, live, framed] = scenes;
    require(fixed !== undefined &&
      live !== undefined &&
      framed !== undefined, "scenes are missing");
    await staticCheck(page, fixed);
    await liveCheck(page, live);
    await frameCheck(page, framed);
    require(problems.length === 0, `console errors: ${problems.join(" | ")}`);
    say("ok");
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
