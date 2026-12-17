import { execFile } from "node:child_process";
import fs from "node:fs";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const SAFE_SNAPSHOT_ID = /^[a-zA-Z0-9._-]+$/;

export interface AtlasTargetInfo {
  readonly path: string;
  readonly data_dir: string;
}

interface GitCommitEntry {
  readonly id: string;
  readonly short_sha: string;
  readonly subject: string;
  readonly committed_at: string;
  readonly is_head: boolean;
  readonly cached: boolean;
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-cache");
  res.end(payload);
}

export function sendEnvelope(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(res, status, { error: { code, message } });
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

export interface SnapshotRouteContext {
  readonly atlasProjectDir: string;
  readonly target: AtlasTargetInfo;
  readonly method: string;
  readonly subPath: string;
  readonly res: ServerResponse;
}

export async function handleSnapshotRoute(ctx: SnapshotRouteContext): Promise<boolean> {
  const { atlasProjectDir, target, method, subPath, res } = ctx;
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
