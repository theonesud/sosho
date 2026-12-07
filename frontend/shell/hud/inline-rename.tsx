import { Button } from "@ui-sdk/react/button";
import { Input } from "@ui-sdk/react/input";
import { useState } from "react";
import { singleFlight } from "../lib/single-flight";
import { Icon } from "../ui/primitives";

const MAX_NAME = 200;

type RenameOutcome =
  | { readonly kind: "busy" }
  | { readonly kind: "cancel" }
  | { readonly kind: "saved" }
  | { readonly kind: "failed"; readonly message: string };

type RenameDecision =
  | { readonly kind: "busy" }
  | { readonly kind: "cancel" }
  | { readonly kind: "submit"; readonly name: string };

export function decideRename(draft: string, name: string, pending: boolean): RenameDecision {
  if (pending) return { kind: "busy" };
  const next = draft.trim();
  if (next === "" || next === name) return { kind: "cancel" };
  return { kind: "submit", name: next };
}

export function renameOutcome(failure: string | null): RenameOutcome {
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
  const [guarded] = useState(() =>
    singleFlight(async (run: () => Promise<void>) => run(), setPending),
  );

  function commit() {
    const decision = decideRename(draft, name, pending);
    if (decision.kind === "busy") return;
    if (decision.kind === "cancel") {
      onClose();
      return;
    }
    void guarded(async () => {
      setError(null);
      const outcome = renameOutcome(await onRename(decision.name));
      if (outcome.kind === "failed") {
        setError(outcome.message);
        return;
      }
      onClose();
    });
  }

  return (
    <div className={classes.root} data-editing="">
      <Input
        className={classes.input}
        aria-label={label}
        value={draft}
        maxLength={MAX_NAME}
        readOnly={pending}
        aria-busy={pending}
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
        data-variant="secondary"
        data-icon=""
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
