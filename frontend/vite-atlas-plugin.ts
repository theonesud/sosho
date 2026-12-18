import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Plugin } from "vite";
import { API_PREFIX } from "./shell/api/paths";
import { handleSnapshotRoute, sendEnvelope, sendJson } from "./vite-atlas-snapshots";

const ATLAS_API_BASE = [API_PREFIX, "atlas"].join("/");
const ATLAS_API_PREFIX = `${ATLAS_API_BASE}/`;

const execFileAsync = promisify(execFile);
const DEFAULT_REPO_ID = "default";

interface RegistryEntry {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly data_dir?: string;
}

interface RepoInfo {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly data_dir: string;
  readonly graph_path: string;
  readonly is_default: boolean;
  readonly has_snapshot: boolean;
  readonly generated_at: string | null;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

function readGeneratedAt(dataDir: string): { hasSnapshot: boolean; generatedAt: string | null } {
  const uiPath = path.join(dataDir, "ui.json");
  if (!fs.existsSync(uiPath)) return { hasSnapshot: false, generatedAt: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(uiPath, "utf-8")) as {
      meta?: { generated_at?: unknown };
    };
    const gen = parsed?.meta?.generated_at;
    return { hasSnapshot: true, generatedAt: typeof gen === "string" ? gen : null };
  } catch {
    return { hasSnapshot: true, generatedAt: null };
  }
}

function makeRepo(
  id: string,
  name: string,
  repoPath: string,
  dataDir: string,
  isDefault: boolean,
): RepoInfo {
  const { hasSnapshot, generatedAt } = readGeneratedAt(dataDir);
  return {
    id,
    name,
    path: repoPath,
    data_dir: dataDir,
    graph_path: path.join(dataDir, "ui.json"),
    is_default: isDefault,
    has_snapshot: hasSnapshot,
    generated_at: generatedAt,
  };
}

function loadRegistry(atlasDataDir: string): RegistryEntry[] {
  const file = path.join(atlasDataDir, "repos.json");
  if (!fs.existsSync(file)) return [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (!Array.isArray(parsed)) return [];
    const out: RegistryEntry[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const rec = item as Record<string, unknown>;
      if (
        typeof rec.id === "string" &&
        typeof rec.name === "string" &&
        typeof rec.path === "string"
      ) {
        out.push({
          id: rec.id,
          name: rec.name,
          path: rec.path,
          ...(typeof rec.data_dir === "string" ? { data_dir: rec.data_dir } : {}),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function saveRegistry(atlasDataDir: string, entries: readonly RegistryEntry[]): void {
  fs.mkdirSync(atlasDataDir, { recursive: true });
  fs.writeFileSync(path.join(atlasDataDir, "repos.json"), `${JSON.stringify(entries, null, 2)}\n`);
}

function ensureRegistry(atlasDataDir: string, defaultRoot: string): RegistryEntry[] {
  const file = path.join(atlasDataDir, "repos.json");
  if (fs.existsSync(file)) return loadRegistry(atlasDataDir);
  const resolved = fs.existsSync(defaultRoot) ? fs.realpathSync(defaultRoot) : defaultRoot;
  const seeded: RegistryEntry[] = [
    {
      id: DEFAULT_REPO_ID,
      name: path.basename(resolved) || "Default",
      path: resolved,
      data_dir: atlasDataDir,
    },
  ];
  saveRegistry(atlasDataDir, seeded);
  return seeded;
}

function listRepos(atlasDataDir: string, defaultRoot: string): RepoInfo[] {
  const repos: RepoInfo[] = [];
  for (const entry of ensureRegistry(atlasDataDir, defaultRoot)) {
    const dataDir = entry.data_dir ?? path.join(atlasDataDir, "repos", entry.id);
    repos.push(makeRepo(entry.id, entry.name, entry.path, dataDir, false));
  }
  return repos;
}

function registerRepo(atlasDataDir: string, defaultRoot: string, rawPath: string): RepoInfo {
  const trimmed = rawPath.trim();
  if (!trimmed || !fs.existsSync(trimmed) || !fs.statSync(trimmed).isDirectory()) {
    throw new Error(`Folder does not exist: ${rawPath}`);
  }
  const resolved = fs.realpathSync(trimmed);
  const slug =
    path
      .basename(resolved)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "repo";
  const digest = createHash("sha256").update(resolved).digest("hex").slice(0, 8);
  const id = `${slug.slice(0, 24)}-${digest}`;
  const entries = ensureRegistry(atlasDataDir, defaultRoot);
  const existing = entries.find(
    (e) => fs.existsSync(e.path) && fs.realpathSync(e.path) === resolved,
  );
  if (existing) {
    return makeRepo(
      existing.id,
      existing.name,
      resolved,
      existing.data_dir ?? path.join(atlasDataDir, "repos", existing.id),
      false,
    );
  }
  const isDefaultRoot = fs.existsSync(defaultRoot) && resolved === fs.realpathSync(defaultRoot);
  const hasRootGraph = isDefaultRoot && fs.existsSync(path.join(atlasDataDir, "ui.json"));
  const dataDir = hasRootGraph ? atlasDataDir : path.join(atlasDataDir, "repos", id);
  const next: RegistryEntry = {
    id,
    name: path.basename(resolved) || id,
    path: resolved,
    ...(hasRootGraph ? { data_dir: atlasDataDir } : {}),
  };
  saveRegistry(atlasDataDir, [...entries, next]);
  return makeRepo(id, next.name, resolved, dataDir, false);
}

async function runAtlasSync(
  atlasProjectDir: string,
  repo: RepoInfo,
  deep: boolean,
): Promise<Buffer> {
  fs.mkdirSync(repo.data_dir, { recursive: true });
  const args = [
    "run",
    "--project",
    atlasProjectDir,
    "atlas",
    "sync",
    "--root",
    repo.path,
    "--data",
    repo.data_dir,
  ];
  if (deep) args.push("--deep");
  await execFileAsync("uv", args, { maxBuffer: 8 * 1024 * 1024 });
  return fs.readFileSync(repo.graph_path);
}

async function pickFolderMac(prompt: string): Promise<string | null> {
  if (process.platform !== "darwin") throw new Error("Folder picker is only supported on macOS");
  const safe = prompt.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  try {
    const { stdout } = await execFileAsync("osascript", [
      "-e",
      `POSIX path of (choose folder with prompt "${safe}")`,
    ]);
    return stdout.trim().replace(/\/+$/, "") || "/";
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("-128") || msg.includes("User canceled")) return null;
    throw error;
  }
}

export function atlasDevPlugin(): Plugin {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const atlasProjectDir = path.join(repoRoot, "atlas");
  const atlasDataDir = path.join(atlasProjectDir, ".atlas");

  return {
    name: "atlas-dev-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? "";
        if (!rawUrl.startsWith(ATLAS_API_PREFIX)) return next();
        const url = new URL(rawUrl, "http://127.0.0.1");
        const subPath = url.pathname.slice(ATLAS_API_BASE.length);
        const method = req.method ?? "GET";

        try {
          if (method === "GET" && subPath === "/repos") {
            return sendJson(res, 200, { repos: listRepos(atlasDataDir, repoRoot) });
          }
          if (method === "POST" && subPath === "/pick-folder") {
            const body = await readJsonBody(req);
            const prompt =
              typeof body.prompt === "string" ? body.prompt : "Select repository folder";
            const chosen = await pickFolderMac(prompt);
            return sendJson(res, 200, { path: chosen, cancelled: chosen === null });
          }
          if (method === "POST" && subPath === "/repos") {
            const body = await readJsonBody(req);
            const rawPath = typeof body.path === "string" ? body.path : "";
            const repo = registerRepo(atlasDataDir, repoRoot, rawPath);
            if (body.scan !== false) {
              await runAtlasSync(atlasProjectDir, repo, body.deep !== false);
            }
            const refreshed =
              listRepos(atlasDataDir, repoRoot).find((r) => r.id === repo.id) ?? repo;
            return sendJson(res, 200, refreshed);
          }
          if (method === "DELETE" && subPath.startsWith("/repos/")) {
            const rid = decodeURIComponent(subPath.slice("/repos/".length));
            const entries = ensureRegistry(atlasDataDir, repoRoot);
            const kept = entries.filter((e) => e.id !== rid);
            if (kept.length === entries.length) {
              return sendEnvelope(res, 404, "atlas_repo_not_found", `Repository not found: ${rid}`);
            }
            saveRegistry(atlasDataDir, kept);
            return sendJson(res, 200, { removed: rid });
          }
          const repos = listRepos(atlasDataDir, repoRoot);
          const repoId = url.searchParams.get("repo") || repos[0]?.id || DEFAULT_REPO_ID;
          const target = repos.find((r) => r.id === repoId);
          if (!target)
            return sendEnvelope(
              res,
              404,
              "atlas_repo_not_found",
              `Repository not found: ${repoId}`,
            );
          if (await handleSnapshotRoute({ atlasProjectDir, target, method, subPath, res })) {
            return;
          }
          if (method === "POST" && subPath === "/refresh") {
            const bytes = await runAtlasSync(
              atlasProjectDir,
              target,
              url.searchParams.get("deep") !== "false",
            );
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-cache");
            return res.end(bytes);
          }
          if (method === "GET" && subPath === "/snapshot") {
            if (!fs.existsSync(target.graph_path)) {
              return sendEnvelope(
                res,
                404,
                "atlas_snapshot_missing",
                "Atlas snapshot not found. Run atlas sync --deep.",
              );
            }
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-cache");
            return res.end(fs.readFileSync(target.graph_path));
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          return sendEnvelope(res, 500, "atlas_dev_error", msg);
        }
        return next();
      });
    },
  };
}
