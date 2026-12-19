import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { useState } from "react";
import { useAtlas } from "./atlas-context";
import { RepositoriesSettings } from "./repositories-settings";

const MANAGE = "__manage__";

export function RepoSwitcher() {
  const { repos, activeRepoId, selectRepo } = useAtlas();
  const [manageOpen, setManageOpen] = useState(false);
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
            setManageOpen(true);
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
      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogBackdrop />
        <DialogContent className="atlas-manage">
          <DialogTitle>Repositories</DialogTitle>
          <RepositoriesSettings />
          <div className="dialog-actions">
            <DialogClose>Close</DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
