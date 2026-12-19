import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { useEffect, useMemo, useRef, useState } from "react";
import { singleFlight } from "../../../shell/lib/single-flight";
import { breadcrumbSegments, canAddFolder } from "../model/folder-picker";
import { useAtlas } from "../tabs/atlas-context";
import { AtlasFolderList } from "./atlas-folder-list";
import { useFolderListing } from "./use-folder-listing";

interface BodyProps {
  readonly start: string;
  readonly onAdd: (path: string) => Promise<string | null>;
}

function PickerBody({ start, onAdd }: BodyProps) {
  const [target, setTarget] = useState(start);
  const listing = useFolderListing(target);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    void target;
    setAddError(null);
  }, [target]);

  const add = useMemo(
    () =>
      singleFlight(async (path: string) => {
        const error = await onAdd(path);
        if (mounted.current) setAddError(error);
      }, setAdding),
    [onAdd],
  );

  const ready = listing.kind === "ready" ? listing.data : null;
  const current = ready?.path ?? target;
  const parent = ready?.parent ?? null;
  const crumbs = breadcrumbSegments(current);
  const addable = canAddFolder(current);
  const goUp = () => parent !== null && setTarget(parent);

  return (
    <>
      <div className="atlas-folder-bar">
        <Button type="button" disabled={parent === null} onClick={goUp}>
          Up
        </Button>
        <nav aria-label="Folder path">
          <ol className="atlas-crumbs">
            {crumbs.map((crumb, index) => (
              <li key={crumb.path}>
                <button
                  type="button"
                  className="atlas-crumb"
                  aria-current={index === crumbs.length - 1 ? "location" : undefined}
                  onClick={() => setTarget(crumb.path)}
                >
                  {crumb.name}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </div>
      <div className="atlas-folder-area" aria-busy={listing.kind === "loading"}>
        {listing.kind === "loading" ? (
          <p className="atlas-folder-note">Loading folders...</p>
        ) : null}
        {listing.kind === "error" ? (
          <div role="alert" className="atlas-folder-note" data-tone="danger">
            <p>{listing.message}</p>
            <Button type="button" onClick={() => setTarget("/")}>
              Go to the top folder
            </Button>
          </div>
        ) : null}
        {ready && ready.entries.length === 0 ? (
          <p className="atlas-folder-note">This folder has no folders inside it.</p>
        ) : null}
        {ready && ready.entries.length > 0 ? (
          <AtlasFolderList
            key={ready.path}
            entries={ready.entries}
            onOpen={setTarget}
            onUp={goUp}
          />
        ) : null}
      </div>
      {addError ? (
        <p role="alert" className="atlas-folder-note" data-tone="danger">
          {addError}
        </p>
      ) : null}
      {ready && !addable ? (
        <p className="atlas-folder-note">Open a project folder first, then choose it.</p>
      ) : null}
      <div className="dialog-actions">
        <DialogClose>Cancel</DialogClose>
        <Button
          type="button"
          disabled={ready === null || !addable || adding}
          onClick={() => void add(current)}
        >
          {adding ? "Adding..." : "Add this folder"}
        </Button>
      </div>
    </>
  );
}

export function AtlasFolderPicker() {
  const { pickerOpen, pickerStart, closePicker, addRepo } = useAtlas();
  return (
    <Dialog open={pickerOpen} onOpenChange={(next) => !next && closePicker()}>
      <DialogBackdrop />
      <DialogContent className="atlas-picker">
        <DialogTitle>Add a project</DialogTitle>
        <DialogDescription>
          Open the folder that holds your project, then choose it. Folders marked Git project are
          ready to scan.
        </DialogDescription>
        <PickerBody start={pickerStart} onAdd={addRepo} />
      </DialogContent>
    </Dialog>
  );
}
