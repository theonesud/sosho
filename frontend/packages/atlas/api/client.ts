import { z } from "zod";
import { request } from "../../../shell/api/http";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";

export const atlasSnippetSchema = z.object({
  file: z.string(),
  start_line: z.number(),
  end_line: z.number(),
  total_lines: z.number(),
  lines: z.array(z.string()),
});

export type AtlasSnippet = z.infer<typeof atlasSnippetSchema>;

export function fetchAtlasSnapshot(): Promise<AtlasSnapshot> {
  return request("/atlas/snapshot", atlasSnapshotSchema);
}

const MAX_SNIPPET_CACHE = 100;
const snippetCache = new Map<string, AtlasSnippet>();

export function fetchAtlasSnippet(file: string, start: number, end: number): Promise<AtlasSnippet> {
  const normStart = Math.max(1, start);
  const normEnd = Math.max(normStart, end);
  const cacheKey = `${file}:${normStart}:${normEnd}`;
  const cached = snippetCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const params = new URLSearchParams({
    file,
    start: String(normStart),
    end: String(normEnd),
  });
  return request(`/atlas/snippet?${params.toString()}`, atlasSnippetSchema).then((snippet) => {
    if (snippetCache.size >= MAX_SNIPPET_CACHE) {
      const oldest = snippetCache.keys().next().value;
      if (oldest !== undefined) snippetCache.delete(oldest);
    }
    snippetCache.set(cacheKey, snippet);
    return snippet;
  });
}
