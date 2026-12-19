import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import type { ReactNode } from "react";

interface Props {
  readonly open: boolean;
  readonly title: string;
  readonly actions?: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly children: ReactNode;
}

export function FocusView({ open, title, actions, onOpenChange, children }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent className="focus-dialog" initialFocus="content">
        <DialogTitle>{title}</DialogTitle>
        <div className="focus-body">{children}</div>
        <div className="dialog-actions">
          {actions}
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
