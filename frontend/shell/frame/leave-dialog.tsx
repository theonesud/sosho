import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { createGuard, type NavGuard } from "./nav-guard";
import { applyMove } from "./router";

export const GuardContext = createContext<NavGuard>(createGuard());

export function useLeaveGuard(dirty: boolean) {
  const guard = useContext(GuardContext);
  useEffect(() => {
    guard.setDirty(dirty);
    return () => guard.setDirty(false);
  }, [guard, dirty]);
}

export function LeaveDialog({ guard }: { readonly guard: NavGuard }) {
  const open = useSyncExternalStore(guard.subscribe, () => guard.held() !== null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next, details) => {
        if (next) return;
        if (details.returnValue !== "discard") return guard.stay();
        const move = guard.discard();
        if (move) applyMove(move);
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>Leave with unsaved changes?</AlertDialogTitle>
        <AlertDialogDescription>
          Your edits are lost if you leave this workflow without a save.
        </AlertDialogDescription>
        <div className="dialog-actions">
          <AlertDialogClose value="stay">Stay</AlertDialogClose>
          <AlertDialogClose data-variant="danger" value="discard">
            Discard changes
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
