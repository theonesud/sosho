import type { FlowNode, NodeUpdate, Wire } from "../../api/schema";
import type { FunctionSignature } from "../../derive/derive";
import { Field, TextField } from "../../ui/controls";
import { IconTip } from "../../ui/icons";
import { AgentPanel } from "./agent-panel";
import { EndPanel } from "./end-panel";
import { FunctionPanel } from "./function-panel";
import { HumanPanel } from "./human-panel";
import { InputValues } from "./sections";
import { StartPanel } from "./start-panel";
import { WorkflowPanel } from "./workflow-panel";

interface Props {
  readonly node: FlowNode;
  readonly workflowId: string;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly basedOn: string | undefined;
  readonly update: NodeUpdate | undefined;
  readonly onChange: (node: FlowNode) => void;
  readonly onBasedOn: (name: string) => void;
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
      return (
        <AgentPanel
          node={node}
          basedOn={props.basedOn}
          onChange={onChange}
          onBasedOn={props.onBasedOn}
        />
      );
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

export function NodePanel(props: Props) {
  const { node, onChange } = props;
  return (
    <aside className="panel float" aria-label="Node settings">
      <header className="panel-head">
        <Field label="Title">
          <TextField
            label="Title"
            value={node.title}
            onChange={(title) => onChange({ ...node, title })}
          />
        </Field>
        <div className="panel-actions">
          <IconTip icon="trash" label="Delete node" danger onClick={props.onDelete} />
          <IconTip icon="x" label="Close panel" onClick={props.onClose} />
        </div>
      </header>
      <div className="panel-body">
        <Settings {...props} />
        {node.type === "start" ? null : (
          <InputValues
            node={node}
            wires={props.wires}
            labelOf={props.labelOf}
            onChange={onChange}
          />
        )}
      </div>
    </aside>
  );
}
