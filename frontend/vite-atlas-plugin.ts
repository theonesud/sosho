import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Plugin } from "vite";
import { API_PREFIX } from "./shell/api/paths";

const ATLAS_API_BASE = `${API_PREFIX}/atlas`;
const ATLAS_API_PREFIX = `${ATLAS_API_BASE}/`;

const execFileAsync = promisify(execFile);
const DEFAULT_REPO_ID = "default";
const SAFE_SNAPSHOT_ID = /^[a-zA-Z0-9._-]+$/;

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

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-cache");
  res.end(payload);
}

function sendEnvelope(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { error: { code, message } });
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

function listRepos(atlasDataDir: string, defaultRoot: string): RepoInfo[] {
  const repos = [
    makeRepo(
      DEFAULT_REPO_ID,
      path.basename(defaultRoot) || "Default",
      defaultRoot,
      atlasDataDir,
      true,
    ),
  ];
  for (const entry of loadRegistry(atlasDataDir)) {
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
  if (resolved === fs.realpathSync(defaultRoot)) {
    return makeRepo(
      DEFAULT_REPO_ID,
      path.basename(resolved) || "Default",
      resolved,
      atlasDataDir,
      true,
    );
  }
  const slug =
    path
      .basename(resolved)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "repo";
  const digest = createHash("sha256").update(resolved).digest("hex").slice(0, 8);
  const id = `${slug.slice(0, 24)}-${digest}`;
  const entries = loadRegistry(atlasDataDir);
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
  const next: RegistryEntry = { id, name: path.basename(resolved) || id, path: resolved };
  saveRegistry(atlasDataDir, [...entries, next]);
  return makeRepo(id, next.name, resolved, path.join(atlasDataDir, "repos", id), false);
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

interface GitCommitEntry {
  readonly id: string;
  readonly short_sha: string;
  readonly subject: string;
  readonly committed_at: string;
  readonly is_head: boolean;
  readonly cached: boolean;
}

async function listGitCommits(repoPath: string, dataDir: string): Promise<GitCommitEntry[]> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["log", "-n", "50", "--format=%H%x1f%h%x1f%cI%x1f%s"],
      { cwd: repoPath, maxBuffer: 2 * 1024 * 1024 },
    );
    const commits: GitCommitEntry[] = [];
    for (const line of stdout.split("\n")) {
      if (!line) continue;
      const parts = line.split("\x1f");
      if (parts.length < 4) continue;
      const [id = "", short_sha = "", committed_at = "", ...rest] = parts;
      const subject = rest.join("\x1f");
      const cached = fs.existsSync(path.join(dataDir, "snapshots", id, "ui.json"));
      commits.push({
        id,
        short_sha,
        subject,
        committed_at,
        is_head: commits.length === 0,
        cached,
      });
    }
    return commits;
  } catch {
    return [];
  }
}

async function handleSnapshotRoute(
  atlasProjectDir: string,
  target: RepoInfo,
  method: string,
  subPath: string,
  _req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (method === "GET" && subPath === "/snapshots") {
    const commits = await listGitCommits(target.path, target.data_dir);
    sendJson(res, 200, { commits });
    return true;
  }
  if (!subPath.startsWith("/snapshots/") || method !== "GET") return false;
  const snapId = decodeURIComponent(subPath.slice("/snapshots/".length));
  if (!SAFE_SNAPSHOT_ID.test(snapId) || snapId === "." || snapId === "..") {
    sendEnvelope(res, 400, "atlas_invalid_snapshot", `Invalid snapshot id: ${snapId}`);
    return true;
  }
  const uiPath = path.join(target.data_dir, "snapshots", snapId, "ui.json");
  if (!fs.existsSync(uiPath)) {
    const args = [
      "run",
      "--project",
      atlasProjectDir,
      "atlas",
      "snapshot",
      "capture",
      snapId,
      "--root",
      target.path,
      "--data",
      target.data_dir,
      "--deep",
    ];
    await execFileAsync("uv", args, { maxBuffer: 8 * 1024 * 1024 });
  }
  if (!fs.existsSync(uiPath)) {
    sendEnvelope(res, 404, "atlas_snapshot_missing", `Snapshot not found: ${snapId}`);
    return true;
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-cache");
  res.end(fs.readFileSync(uiPath));
  return true;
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
            if (rid === DEFAULT_REPO_ID) {
              return sendEnvelope(
                res,
                400,
                "atlas_invalid_repo",
                "Cannot remove the default repository",
              );
            }
            const entries = loadRegistry(atlasDataDir);
            const kept = entries.filter((e) => e.id !== rid);
            if (kept.length === entries.length) {
              return sendEnvelope(res, 404, "atlas_repo_not_found", `Repository not found: ${rid}`);
            }
            saveRegistry(atlasDataDir, kept);
            return sendJson(res, 200, { removed: rid });
          }
          const repoId = url.searchParams.get("repo") || DEFAULT_REPO_ID;
          const target = listRepos(atlasDataDir, repoRoot).find((r) => r.id === repoId);
          if (!target)
            return sendEnvelope(
              res,
              404,
              "atlas_repo_not_found",
              `Repository not found: ${repoId}`,
            );
          if (await handleSnapshotRoute(atlasProjectDir, target, method, subPath, req, res)) {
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
