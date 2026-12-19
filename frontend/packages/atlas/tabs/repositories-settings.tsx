import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { useState } from "react";
import { type RepoStatus, repoStatus } from "../model/page-state";
import { useAtlas } from "./atlas-context";

const STATUS_TEXT: Readonly<Record<RepoStatus, string | null>> = {
  ready: null,
  scanning: "Scanning",
  unscanned: "Not scanned",
  failed: "Failed",
};

export function RepositoriesSettings() {
  const { repos, scans, activeRepoId, selectRepo, openPicker, scanRepo, removeRepo } = useAtlas();
  const [removeOpen, setRemoveOpen] = useState(false);
  const [target, setTarget] = useState({ id: "", name: "" });
  const currentId = activeRepoId ?? repos[0]?.id ?? "";

  return (
    <div className="atlas-repo-bar" data-settings="">
      <button type="button" className="atlas-sidebar-copy" onClick={openPicker}>
        Add project
      </button>
      {repos.length > 0 ? (
        <div className="atlas-repo-list">
          {repos.map((repo) => {
            const scan = scans.get(repo.id);
            const status = repoStatus(repo, scan);
            const selected = repo.id === currentId;
            return (
              <div key={repo.id} className="atlas-repo-item">
                <button
                  type="button"
                  className="atlas-nav-row atlas-repo-row"
                  aria-pressed={selected}
                  data-active={selected ? "" : undefined}
                  onClick={() => selectRepo(repo.id)}
                  title={repo.path}
                >
                  <span className="atlas-repo-meta">
                    <span className="atlas-unit-name">{repo.name}</span>
                    <span className="atlas-repo-path">{repo.path}</span>
                    {STATUS_TEXT[status] ? (
                      <span className="atlas-repo-status" data-status={status}>
                        {STATUS_TEXT[status]}
                      </span>
                    ) : null}
                  </span>
                </button>
                {selected ? (
                  <div className="atlas-repo-actions-col">
                    <button
                      type="button"
                      className="atlas-repo-action"
                      disabled={status === "scanning"}
                      aria-label={`Scan ${repo.name} again`}
                      onClick={() => void scanRepo(repo.id)}
                    >
                      Scan again
                    </button>
                    <button
                      type="button"
                      className="atlas-repo-action"
                      data-tone="danger"
                      aria-label={`Remove ${repo.name}`}
                      onClick={() => {
                        setTarget({ id: repo.id, name: repo.name });
                        setRemoveOpen(true);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
      <AlertDialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Remove {target.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            The project leaves this list and its saved scan results are deleted. Your files stay
            where they are.
          </AlertDialogDescription>
          <div className="dialog-actions">
            <AlertDialogClose value="keep">Keep project</AlertDialogClose>
            <AlertDialogClose
              data-variant="danger"
              value="remove"
              onClick={() => void removeRepo(target.id)}
            >
              Remove project
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
