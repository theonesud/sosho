import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { useEffect, useState } from "react";
import { ApiError, api } from "./api/client";
import type { WorkflowSummary } from "./api/schema";
import { slugCandidates } from "./slug";
import { Callout } from "./ui/callout";
import { TextField } from "./ui/controls";
import { Icon } from "./ui/icons";

interface Props {
  readonly onOpen: (id: string) => void;
}

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly items: readonly WorkflowSummary[] };

async function createUnique(name: string): Promise<WorkflowSummary> {
  for (const id of slugCandidates(name)) {
    try {
      return await api.createWorkflow(id, name);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
    }
  }
  throw new Error("No free name was found for this workflow.");
}

function NewWorkflow({ onCreated }: { readonly onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const create = async () => {
    try {
      const made = await createUnique(name.trim());
      setOpen(false);
      onCreated(made.id);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The workflow was not created.");
    }
  };
  return (
    <>
      <Button
        data-variant="primary"
        onClick={() => {
          setName("");
          setFailure(null);
          setOpen(true);
        }}
      >
        <Icon name="plus" />
        <span>New workflow</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>New workflow</DialogTitle>
          <DialogDescription>Give the workflow a name.</DialogDescription>
          <TextField label="Workflow name" value={name} onChange={setName} />
          {failure ? <p className="form-error">{failure}</p> : null}
          <div className="dialog-actions">
            <DialogClose>Cancel</DialogClose>
            <Button
              data-variant="primary"
              disabled={name.trim() === ""}
              onClick={() => void create()}
            >
              Create
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ListPage({ onOpen }: Props) {
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    api
      .listWorkflows()
      .then((items) => live && setListing({ kind: "ready", items }))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "The list did not load.";
        if (live) setListing({ kind: "failed", message });
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <main className="list-page">
      <header className="list-head">
        <h1>Workflows</h1>
        <NewWorkflow onCreated={onOpen} />
      </header>
      {listing.kind === "failed" ? (
        <Callout tone="danger" title="The list did not load.">
          {listing.message}
        </Callout>
      ) : null}
      {listing.kind === "ready" && listing.items.length === 0 ? (
        <p className="muted">No workflow yet. Create the first one.</p>
      ) : null}
      {listing.kind === "ready" ? (
        <ul className="list-rows">
          {listing.items.map((item) => (
            <li key={item.id}>
              <button type="button" className="list-row" onClick={() => onOpen(item.id)}>
                <span className="list-name">{item.name}</span>
                <span className="muted">
                  {item.latest_version === null
                    ? "No version yet"
                    : `Version ${item.latest_version}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </main>
  );
}
