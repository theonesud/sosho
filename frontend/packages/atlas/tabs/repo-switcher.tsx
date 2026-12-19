import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { openSettings } from "../../../shell/settings/settings-state";
import { useAtlas } from "./atlas-context";

const MANAGE = "__manage__";

export function RepoSwitcher() {
  const { repos, activeRepoId, selectRepo } = useAtlas();
  const currentId = activeRepoId ?? repos[0]?.id ?? null;
  const shown = repos.find((repo) => repo.id === currentId)?.name ?? "No repository";

  return (
    <div className="atlas-switcher">
      <Select
        value={currentId}
        placeholder="No repository"
        onValueChange={(next, details) => {
          if (next === MANAGE) {
            details.cancel();
            openSettings("repositories");
          } else if (typeof next === "string") {
            selectRepo(next);
          }
        }}
      >
        <SelectTrigger aria-label="Repository" className="atlas-switcher-trigger">
          <SelectValue>{shown}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {repos.map((repo) => (
            <SelectItem key={repo.id} value={repo.id}>
              {repo.name}
            </SelectItem>
          ))}
          <SelectItem value={MANAGE} className="atlas-switcher-manage">
            Manage repositories
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
