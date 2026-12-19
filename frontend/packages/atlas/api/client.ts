import { z } from "zod";
import { request } from "../../../shell/api/http";
import {
  type AtlasBrowse,
  type AtlasCommitPage,
  type AtlasRepo,
  type AtlasSnapshot,
  atlasBrowseSchema,
  atlasCommitListSchema,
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

export function addAtlasRepo(path: string, scan: boolean): Promise<AtlasRepo> {
  return request("/atlas/repos", atlasRepoSchema, { method: "POST", body: { path, scan } });
}

export function browseAtlasFolders(path?: string): Promise<AtlasBrowse> {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return request(`/atlas/browse${query}`, atlasBrowseSchema);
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

export interface AtlasCommitPageParams {
  readonly offset: number;
  readonly limit: number;
  readonly q: string;
}

export function fetchAtlasCommits(
  repoId: string | null | undefined,
  { offset, limit, q }: AtlasCommitPageParams,
): Promise<AtlasCommitPage> {
  const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  if (repoId) params.set("repo", repoId);
  const text = q.trim();
  if (text) params.set("q", text);
  return request(`/atlas/snapshots?${params.toString()}`, atlasCommitListSchema);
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
