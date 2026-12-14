import { request } from "../../../shell/api/http";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";

export function fetchAtlasSnapshot(): Promise<AtlasSnapshot> {
  return request("/atlas/snapshot", atlasSnapshotSchema);
}
