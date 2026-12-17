import { z } from "zod";
import { request } from "../../../shell/api/http";
import {
  type AtlasCommitEntry,
  type AtlasRepo,
  type AtlasSnapshot,
  atlasCommitListSchema,
  atlasPickFolderSchema,
  atlasRepoListSchema,
  atlasRepoSchema,
  atlasSnapshotSchema,
} from "../model/schema";

const removedRepoSchema = z.object({ removed: z.string() });

function repoQuery(repoId?: string | null): string {
  return repoId ? `?repo=${encodeURIComponent(repoId)}` : "";
}

export function fetchAtlasSnapshot(repoId?: string | null): Promise<AtlasSnapshot> {
  return request(`/atlas/snapshot${repoQuery(repoId)}`, atlasSnapshotSchema);
}

export function fetchAtlasRepos(): Promise<readonly AtlasRepo[]> {
  return request("/atlas/repos", atlasRepoListSchema).then((r) => r.repos);
}

export function addAtlasRepo(path: string, scan = true, graphDir?: string): Promise<AtlasRepo> {
  return request("/atlas/repos", atlasRepoSchema, {
    method: "POST",
    body: { path, scan, deep: true, ...(graphDir ? { graph_dir: graphDir } : {}) },
  });
}

export function pickAtlasFolder(
  prompt = "Select repository folder",
): Promise<{ readonly path: string | null; readonly cancelled: boolean }> {
  return request("/atlas/pick-folder", atlasPickFolderSchema, {
    method: "POST",
    body: { prompt },
  });
}

export function removeAtlasRepo(repoId: string): Promise<{ readonly removed: string }> {
  return request(`/atlas/repos/${encodeURIComponent(repoId)}`, removedRepoSchema, {
    method: "DELETE",
    body: undefined,
  });
}

export function refreshAtlasSnapshot(repoId?: string | null): Promise<AtlasSnapshot> {
  return request(`/atlas/refresh${repoQuery(repoId)}`, atlasSnapshotSchema, {
    method: "POST",
    body: undefined,
  });
}

export function fetchAtlasCommits(repoId?: string | null): Promise<readonly AtlasCommitEntry[]> {
  return request(`/atlas/snapshots${repoQuery(repoId)}`, atlasCommitListSchema).then(
    (r) => r.commits,
  );
}

export function fetchAtlasCommitSnapshot(
  sha: string,
  repoId?: string | null,
): Promise<AtlasSnapshot> {
  return request(
    `/atlas/snapshots/${encodeURIComponent(sha)}${repoQuery(repoId)}`,
    atlasSnapshotSchema,
  );
}
