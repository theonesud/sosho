import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { type Ref, useState } from "react";
import { Icon } from "../../../shell/ui/primitives";
import {
  askDelete,
  CLOSED,
  cancelDelete,
  type DeleteState,
  type DeleteView,
  deleteView,
  finishDelete,
  startDelete,
} from "./delete-state";

export interface RowMenuItem {
  readonly value: string;
  readonly label: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}

interface RowMenuProps {
  readonly label: string;
  readonly items: readonly RowMenuItem[];
  readonly onAction: (value: string) => void;
}

export function RowMenu({ label, items, onAction }: RowMenuProps) {
  return (
    <Menu onAction={(value) => onAction(value)}>
      <MenuTrigger
        render={
          <Button data-variant="ghost" className="wp-more" aria-label={`Actions for ${label}`} />
        }
      >
        <Icon name="more" />
      </MenuTrigger>
      <MenuContent>
        {items.map((item) => (
          <MenuItem
            key={item.value}
            value={item.value}
            disabled={item.disabled ?? false}
            destructive={item.destructive ?? false}
          >
            {item.label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

interface NewMenuProps {
  readonly busy: boolean;
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly onNew: () => void;
  readonly onImport: () => void;
}

export function NewMenu({ busy, buttonRef, onNew, onImport }: NewMenuProps) {
  return (
    <Menu onAction={(value) => (value === "import" ? onImport() : onNew())}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  ref={buttonRef}
                  data-variant="secondary"
                  data-icon=""
                  className="wp-new"
                  aria-label="New"
                  disabled={busy}
                />
              }
            />
          }
        >
          <Icon name="plus" />
        </TooltipTrigger>
        <TooltipContent side="bottom">New</TooltipContent>
      </Tooltip>
      <MenuContent>
        <MenuItem value="new">New workflow</MenuItem>
        <MenuItem value="import">Import</MenuItem>
      </MenuContent>
    </Menu>
  );
}

interface DeleteDialogProps {
  readonly open: boolean;
  readonly view: DeleteView | null;
  readonly finalFocus: () => HTMLElement | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function DeleteDialog({ open, view, finalFocus, onCancel, onConfirm }: DeleteDialogProps) {
  const name = view?.name ?? null;
  const error = view?.error ?? null;
  const pending = view?.pending ?? false;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(isOpen, details) => {
        if (isOpen) return;
        if (pending) details.cancel();
        else if (details.returnValue === "confirm") {
          details.cancel();
          onConfirm();
        } else onCancel();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent finalFocus={finalFocus}>
        <div data-slot="stack">
          <AlertDialogTitle>Delete {name ?? "workflow"}?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes {name ?? "the workflow"}, all of its versions, and all of its runs. You
            cannot undo it.
          </AlertDialogDescription>
          {error === null ? null : (
            <p className="wp-delete-error" role="alert">
              {error}
            </p>
          )}
        </div>
        <div data-slot="row" className="wp-dialog-actions">
          <AlertDialogClose disabled={pending}>Cancel</AlertDialogClose>
          <AlertDialogClose data-variant="danger" value="confirm" disabled={pending}>
            {pending ? "Deleting" : "Delete"}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function useDeleteWorkflow(onRemove: (id: string, name: string) => Promise<string | null>) {
  const [state, setState] = useState<DeleteState>(CLOSED);
  const ask = (id: string, name: string) => setState(askDelete({ id, name }));
  const cancel = () => setState(cancelDelete);
  const confirm = async () => {
    if (state.kind !== "asking") return;
    const { target } = state;
    setState(startDelete(target));
    setState(finishDelete(target, await onRemove(target.id, target.name)));
  };
  return { open: state.kind !== "closed", view: deleteView(state), ask, cancel, confirm };
}
