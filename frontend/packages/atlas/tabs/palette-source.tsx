import { useMemo } from "react";
import type { PaletteItem } from "../../../shell/commands/command";
import { useRegisterItems } from "../../../shell/commands/registry";
import { navigate } from "../../../shell/frame/router";
import { useAtlas } from "./atlas-context";

export function AtlasPaletteSource() {
  const { repos, selectRepo } = useAtlas();
  const items = useMemo<readonly PaletteItem[]>(
    () =>
      repos.map((repo) => ({
        id: `atlas.repo.${repo.id}`,
        label: repo.name,
        group: "Repositories",
        hint: repo.path,
        run: () => {
          selectRepo(repo.id);
          navigate({ kind: "atlas", node: null });
        },
      })),
    [repos, selectRepo],
  );
  useRegisterItems("atlas", items);
  return null;
}
