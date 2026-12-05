import { chromium, type Locator, type Page } from "playwright-core";
import { deleteMade } from "./cleanup";
import { end, start } from "./sub-data";

const BASE = process.env.FLOW_WEB_URL ?? "http://127.0.0.1:3000";
const CHROME = process.env.CHROME_PATH ?? "/usr/bin/google-chrome";
const OUT = process.env.SHOT_DIR ?? "/tmp/flow-web";
const ID = `pw13_${Date.now().toString(36)}`;
const COUNT = 5;
const TEXT = { kind: "text" };

function names(prefix: string): string[] {
  return Array.from({ length: COUNT }, (_, at) => `${prefix}${at + 1}`);
}

function require(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
}

async function call(page: Page, method: string, path: string, body?: unknown): Promise<void> {
  const response = await page.request.fetch(`${BASE}/api${path}`, {
    method,
    headers: { Origin: BASE },
    ...(body === undefined ? {} : { data: body }),
  });
  require(response.ok(), `${method} ${path} gave ${response.status()}`);
}

function dot(page: Page, side: "in" | "out", node: string, name: string): Locator {
  return page.locator(`[data-dot="${side}"][data-node="${node}"][data-port="${name}"]`);
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  require(box !== null, "a dot has no box");
  return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 0, y: 0 };
}

async function dragWire(page: Page, from: string, to: string): Promise<void> {
  const a = await center(dot(page, "out", "start", from));
  const b = await center(dot(page, "in", "end", to));
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  let made: Page | null = null;
  try {
    const page = await (
      await browser.newContext({ viewport: { width: 1500, height: 900 } })
    ).newPage();
    made = page;
    await page.goto(BASE);
    const ins = names("a");
    const outs = names("o");
    const workflow = {
      id: ID,
      nodes: [start(ins), end(outs.map((name) => ({ name, type: TEXT })))],
      wires: [],
    };
    await call(page, "POST", "/workflows", { id: ID, name: ID });
    await call(page, "POST", `/workflows/${ID}/versions`, { workflow, base_version: 0 });
    await page.goto(`${BASE}/w/${ID}`);
    await page.reload();
    await dot(page, "out", "start", "a1").waitFor();
    await page.waitForTimeout(700);
    for (let at = 0; at < COUNT; at += 1) {
      await dragWire(page, ins[at] ?? "", outs[at] ?? "");
      const wires = await page.locator("[data-wire]").count();
      require(wires === at + 1, `after drag ${at + 1} the canvas has ${wires} wires`);
    }
    await page.screenshot({ path: `${OUT}/polish-drags.png` });
    process.stdout.write("ok\n");
  } finally {
    try {
      if (made !== null) await deleteMade(made, ID, []);
    } finally {
      await browser.close();
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
});
