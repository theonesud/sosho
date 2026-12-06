import { FloatingPanel } from "../../../../shell/inspector/floating-panel";
import { Field, TextField } from "../../../../shell/ui/controls";
import { IconTip } from "../../../../shell/ui/primitives";
import type { FunctionSignature } from "../../model/derive/derive";
import type { NodeUpdate, Wire, WorkflowNode } from "../../model/schema/workflow";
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

export function NodePanel(props: Props) {
  const { node, onChange } = props;
  return (
    <FloatingPanel
      label="Node settings"
      nodeType={node.type}
      onClose={props.onClose}
      title={
        <Field label="Title">
          <TextField
            label="Title"
            value={node.title}
            onChange={(title) => onChange({ ...node, title })}
          />
        </Field>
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
