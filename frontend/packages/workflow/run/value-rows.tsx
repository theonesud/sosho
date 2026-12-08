import { useEffect, useState } from "react";
import { IconTip } from "../../../shell/ui/primitives";
import type { JsonValue } from "../model/schema/json";
import { valueText } from "../parts/values";
import { FocusView } from "../view/focus-view";
import { Section } from "../view/section";
import { isLong } from "./record";

export function CopyValue({ label, text }: { readonly label: string; readonly text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <IconTip
      icon={copied ? "tick" : "copy"}
      label={copied ? `Copied ${label}` : `Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setCopied(true);
      }}
    />
  );
}

export function isProse(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.startsWith("{") || trimmed.startsWith("[")) return false;
  return trimmed.length > 120 || trimmed.includes("\n");
}

export function TextBlock({ label, text }: { readonly label: string; readonly text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="field">
      <div className="field-head">
        <span className="field-label">{label}</span>
        <span className="field-tools">
          {isLong(text) ? (
            <IconTip
              icon="expand"
              label={`Open ${label} in focus view`}
              onClick={() => setOpen(true)}
            />
          ) : null}
          <CopyValue label={label} text={text} />
        </span>
      </div>
      <pre className={isProse(text) ? "value-pre prose" : "value-pre"}>{text}</pre>
      <FocusView
        open={open}
        title={label}
        actions={<CopyValue label={label} text={text} />}
        onOpenChange={setOpen}
      >
        <pre className="focus-text">{text}</pre>
      </FocusView>
    </div>
  );
}

export function Values({
  title,
  values,
}: {
  readonly title: string;
  readonly values: Readonly<Record<string, JsonValue>>;
}) {
  const names = Object.keys(values);
  if (names.length === 0) return null;
  return (
    <Section title={title}>
      {names.map((name) => (
        <TextBlock key={name} label={name} text={valueText(values[name] ?? null)} />
      ))}
    </Section>
  );
}
