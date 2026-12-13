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

export function fetchAtlasSnippet(file: string, start: number, end: number): Promise<AtlasSnippet> {
  const params = new URLSearchParams({
    file,
    start: String(Math.max(1, start)),
    end: String(Math.max(start, end)),
  });
  return request(`/atlas/snippet?${params.toString()}`, atlasSnippetSchema);
}
