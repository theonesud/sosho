import { Input } from "@ui-sdk/react/input";
import { useEffect, useState } from "react";
import { FloatingPanel } from "../../../../shell/inspector/floating-panel";
import { Icon, IconTip } from "../../../../shell/ui/primitives";
import type { FunctionSignature } from "../../model/derive/derive";
import { TYPE_ICONS } from "../../model/node-icons";
import type { NodeUpdate, Wire, WorkflowNode } from "../../model/schema/workflow";
import { nodeLabel } from "../../model/workflow-ops";
import { AgentPanel } from "./agent-panel";
import { EndPanel } from "./end-panel";
import { FunctionPanel } from "./function-panel";
import { HumanPanel } from "./human-panel";
import { InputValues } from "./sections";
import { StartPanel } from "./start-panel";
import { WorkflowPanel } from "./workflow-panel";

interface Props {
  readonly node: WorkflowNode;
  readonly workflowId: string;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly update: NodeUpdate | undefined;
  readonly onChange: (node: WorkflowNode) => void;
  readonly onSignature: (key: string, signature: FunctionSignature) => void;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

function Settings(props: Props) {
  const { node, onChange } = props;
  switch (node.type) {
    case "start":
      return <StartPanel node={node} onChange={onChange} />;
    case "end":
      return <EndPanel node={node} onChange={onChange} />;
    case "agent":
      return <AgentPanel node={node} onChange={onChange} />;
    case "function":
      return <FunctionPanel node={node} onChange={onChange} onSignature={props.onSignature} />;
    case "human":
      return <HumanPanel node={node} onChange={onChange} />;
    case "workflow":
      return (
        <WorkflowPanel
          node={node}
          workflowId={props.workflowId}
          update={props.update}
          onChange={onChange}
        />
      );
  }
}

const TYPE_LABELS: Record<WorkflowNode["type"], string> = {
  start: "Start",
  end: "End",
  agent: "Agent",
  function: "Function",
  human: "Human",
  workflow: "Workflow",
};

function PanelTitle({
  title,
  fallback,
  onCommit,
}: {
  readonly title: string;
  readonly fallback: string;
  readonly onCommit: (title: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);

  useEffect(() => {
    setDraft(title);
  }, [title]);

  if (editing) {
    return (
      <Input
        aria-label="Title"
        className="panel-title-input"
        autoFocus
        value={draft}
        spellCheck={false}
        autoComplete="off"
        onValueChange={setDraft}
        onBlur={() => {
          setEditing(false);
          if (draft !== title) onCommit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            setEditing(false);
            if (draft !== title) onCommit(draft);
          } else if (event.key === "Escape") {
            setDraft(title);
            setEditing(false);
          }
        }}
      />
    );
  }
  return (
    <div className="panel-title-view">
      <button
        type="button"
        className="panel-title-btn"
        onClick={() => {
          setDraft(title);
          setEditing(true);
        }}
      >
        <span className="panel-title-text">{title || fallback}</span>
      </button>
      <IconTip
        icon="pencil"
        label="Edit title"
        onClick={() => {
          setDraft(title);
          setEditing(true);
        }}
      />
    </div>
  );
}

export function NodePanel(props: Props) {
  const { node, onChange } = props;
  return (
    <FloatingPanel
      label="Node settings"
      nodeType={node.type}
      onClose={props.onClose}
      badge={
        <span className="panel-type-badge">
          <Icon name={TYPE_ICONS[node.type]} size={14} />
          <span>{TYPE_LABELS[node.type]}</span>
        </span>
      }
      title={
        <PanelTitle
          key={node.id}
          title={node.title}
          fallback={nodeLabel(node)}
          onCommit={(title) => onChange({ ...node, title })}
        />
      }
      actions={<IconTip icon="trash" label="Delete node" danger onClick={props.onDelete} />}
    >
      <Settings {...props} />
      {node.type === "start" ? null : (
        <InputValues node={node} wires={props.wires} labelOf={props.labelOf} onChange={onChange} />
      )}
    </FloatingPanel>
  );
}
