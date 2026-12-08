import { useEffect, useState } from "react";
import type { FieldIssue } from "../../../shell/ui/controls";
import { Field, TextField } from "../../../shell/ui/controls";
import { IconTip } from "../../../shell/ui/primitives";
import { hookPath, type WebhookMethod, webhookUrl } from "../model/trigger";
import { cleanName } from "../model/value-type";
import { Advanced } from "./advanced";

const COPIED_MS = 1500;

function CopyUrl({ url }: { readonly url: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <IconTip
      icon={copied ? "tick" : "copy"}
      label={copied ? "Copied" : "Copy URL"}
      onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}
    />
  );
}

export function WebhookUrl({
  workflowId,
  method,
  problem,
  onChange,
}: {
  readonly workflowId: string;
  readonly method: WebhookMethod;
  readonly problem: FieldIssue | null;
  readonly onChange: (method: WebhookMethod) => void;
}) {
  const url = webhookUrl(window.location.origin, workflowId, method);
  return (
    <>
      <div className="url-row">
        <code className="url-text mono">{url}</code>
        <CopyUrl url={url} />
      </div>
      <p className="muted">Send the API token in the Authorization header.</p>
      <Advanced summary={`Path: ${hookPath(workflowId, method)}`}>
        <Field label="Path" hint="Empty means the workflow id." problem={problem}>
          <TextField
            label="Path"
            value={method.path}
            mono
            placeholder={workflowId}
            onChange={(path) => onChange({ kind: "webhook", path: cleanName(path) })}
          />
        </Field>
      </Advanced>
    </>
  );
}
