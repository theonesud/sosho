import type { ReactNode } from "react";
import { InlineName } from "../../../../shell/ui/inline-name";
import { IconTip } from "../../../../shell/ui/primitives";
import type {
  DerivedPorts,
  NodeUpdate,
  Problem,
  ValueSource,
  Wire,
  WorkflowNode,
} from "../../model/schema/workflow";
import { nodeLabel } from "../../model/workflow-ops";
import { PanelShell } from "../../view/panel-shell";
import { AgentPanel } from "./agent-panel";
import { EndPanel } from "./end-panel";
import { FunctionPanel } from "./function-panel";
import { HumanPanel } from "./human-panel";
import { InputValues } from "./sections";
import { StartPanel } from "./start-panel";
import { WorkflowPanel } from "./workflow-panel";

interface Props {
  readonly node: WorkflowNode;
  readonly ports: DerivedPorts;
  readonly workflowId: string;
  readonly wires: readonly Wire[];
  readonly labelOf: (nodeId: string) => string;
  readonly sources: Readonly<Record<string, ValueSource>>;
  readonly problems: readonly Problem[];
  readonly update: NodeUpdate | undefined;
  readonly onChange: (node: WorkflowNode) => void;
  readonly onRename: (title: string) => Promise<string | null>;
  readonly onDelete: () => void;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onClose: () => void;
}

function Settings(props: Props & { readonly inputs: ReactNode }) {
  const { node, onChange } = props;
  switch (node.type) {
    case "start":
      return (
        <StartPanel
          node={node}
          workflowId={props.workflowId}
          problems={props.problems}
          onChange={onChange}
        />
      );
    case "end":
      return (
        <EndPanel
          nodeId={node.id}
          ports={props.ports}
          wires={props.wires}
          labelOf={props.labelOf}
          onSelectNode={props.onSelectNode}
        />
      );
    case "agent":
      return (
        <AgentPanel
          node={node}
          ports={props.ports}
          sources={props.sources}
          problems={props.problems}
          inputs={props.inputs}
          onChange={onChange}
        />
      );
    case "function":
      return <FunctionPanel node={node} onChange={onChange} />;
    case "human":
      return <HumanPanel node={node} ports={props.ports} onChange={onChange} />;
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
  const inputs =
    node.type === "start" || node.type === "end" ? null : (
      <InputValues
        node={node}
        inputs={props.ports.inputs}
        sources={props.sources}
        wires={props.wires}
        labelOf={props.labelOf}
        onChange={onChange}
      />
    );
  return (
    <PanelShell
      mode="edit"
      type={node.type}
      onClose={props.onClose}
      title={
        <InlineName
          key={node.id}
          value={node.title}
          fallback={nodeLabel(node)}
          label="title"
          variant="panel"
          onCommit={props.onRename}
        />
      }
      actions={<IconTip icon="trash" label="Delete node" danger onClick={props.onDelete} />}
    >
      <Settings {...props} inputs={inputs} />
      {node.type === "agent" ? null : inputs}
    </PanelShell>
  );
}
