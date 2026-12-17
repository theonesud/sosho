import { Input } from "@ui-sdk/react/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useEffect, useRef, useState } from "react";
import { singleFlight } from "../lib/single-flight";
import { Icon } from "./primitives";

const MAX_NAME = 200;

export type NameDecision =
  | { readonly kind: "keep" }
  | { readonly kind: "commit"; readonly name: string };

export type NameKey = "commit" | "cancel" | null;

export function decideName(draft: string, current: string): NameDecision {
  const next = draft.trim();
  if (next === "" || next === current) return { kind: "keep" };
  return { kind: "commit", name: next };
}

export function nameKey(pressed: string): NameKey {
  if (pressed === "Enter") return "commit";
  if (pressed === "Escape") return "cancel";
  return null;
}

interface Props {
  readonly value: string;
  readonly label: string;
  readonly fallback?: string;
  readonly variant: "hud" | "panel";
  readonly readOnly?: boolean;
  readonly onCommit: (name: string) => Promise<string | null>;
}

export function InlineName({
  value,
  label,
  fallback = "",
  variant,
  readOnly = false,
  onCommit,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settled = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing) wrapRef.current?.querySelector("input")?.focus();
  }, [editing]);
  const [guarded] = useState(() =>
    singleFlight(async (run: () => Promise<void>) => run(), setPending),
  );
  const open = () => {
    settled.current = false;
    setDraft(value);
    setError(null);
    setEditing(true);
  };
  const close = () => {
    settled.current = true;
    setEditing(false);
  };
  const commit = () => {
    if (settled.current || pending) return;
    const decision = decideName(draft, value);
    if (decision.kind === "keep") return close();
    void guarded(async () => {
      const failure = await onCommit(decision.name);
      if (failure === null) return close();
      setError(failure);
    });
  };
  const shown = value || fallback;
  if (editing) {
    return (
      <div ref={wrapRef} className="inline-name" data-variant={variant} data-editing="">
        <Input
          className="inline-name-input"
          aria-label={label}
          value={draft}
          maxLength={MAX_NAME}
          readOnly={pending}
          aria-busy={pending}
          aria-invalid={error !== null}
          spellCheck={false}
          autoComplete="off"
          onValueChange={setDraft}
          onBlur={commit}
          onKeyDown={(event) => {
            const action = nameKey(event.key);
            if (action === "commit") commit();
            if (action === "cancel") {
              event.stopPropagation();
              close();
            }
          }}
        />
        {error === null ? null : (
          <p className="inline-name-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="inline-name" data-variant={variant} data-disabled={readOnly ? "" : undefined}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="inline-name-view"
              aria-disabled={readOnly}
              onClick={readOnly ? undefined : open}
            />
          }
        >
          <span className="inline-name-text">{shown}</span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{shown}</TooltipContent>
      </Tooltip>
      {readOnly ? null : (
        <button
          type="button"
          className="inline-name-pencil"
          aria-label={`Edit ${label}`}
          onClick={open}
        >
          <Icon name="pencil" size={14} />
        </button>
      )}
    </div>
  );
}
