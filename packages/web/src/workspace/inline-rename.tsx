import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { useState } from "react";
import { MAX_NAME } from "../state/graph";
import { Icon } from "../ui/primitives";

export type RenameOutcome =
  | { readonly kind: "busy" }
  | { readonly kind: "cancel" }
  | { readonly kind: "saved" }
  | { readonly kind: "failed"; readonly message: string };

export async function submitRename(
  draft: string,
  name: string,
  pending: boolean,
  onRename: (name: string) => Promise<string | null>,
): Promise<RenameOutcome> {
  if (pending) return { kind: "busy" };
  const next = draft.trim();
  if (next === "" || next === name) return { kind: "cancel" };
  const failure = await onRename(next);
  return failure === null ? { kind: "saved" } : { kind: "failed", message: failure };
}

type Variant = "hud" | "panel";

const CLASSES: Readonly<Record<Variant, { root: string; input: string; error: string }>> = {
  hud: { root: "hud-name", input: "hud-name-input", error: "hud-name-error" },
  panel: { root: "wp-rename", input: "wp-rename-input", error: "wp-rename-error" },
};

interface InlineRenameProps {
  readonly name: string;
  readonly label: string;
  readonly variant: Variant;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly onClose: () => void;
}

export function InlineRename({ name, label, variant, onRename, onClose }: InlineRenameProps) {
  const [draft, setDraft] = useState(name);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const classes = CLASSES[variant];

  async function commit() {
    setError(null);
    setPending(true);
    const outcome = await submitRename(draft, name, pending, onRename);
    if (outcome.kind === "busy") return;
    if (outcome.kind === "failed") {
      setPending(false);
      setError(outcome.message);
      return;
    }
    onClose();
  }

  return (
    <div className={classes.root} data-editing="">
      <Input
        className={classes.input}
        aria-label={label}
        value={draft}
        maxLength={MAX_NAME}
        disabled={pending}
        autoFocus
        aria-invalid={error !== null}
        onValueChange={(value) => setDraft(value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <Button
        data-variant="primary"
        aria-label="Save name"
        disabled={pending}
        onClick={() => void commit()}
      >
        {pending ? <span className="spinner" aria-hidden="true" /> : <Icon name="tick" />}
      </Button>
      {error === null ? null : (
        <p className={classes.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
