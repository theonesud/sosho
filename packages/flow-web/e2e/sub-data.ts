const TEXT = { kind: "text" };
const LIST = { kind: "list", item: TEXT };

type Json = Record<string, unknown>;

export function port(name: string, type: Json = TEXT): Json {
  return { name, type, required: true, default: null };
}

function node(id: string, type: string, settings: Json, extra: Json = {}): Json {
  return { id, title: "", inputs: [], outputs: [], fixed: {}, type, settings, ...extra };
}

export function start(inputs: readonly string[]): Json {
  const ports = inputs.map((name) => port(name));
  return node("start", "start", { inputs: ports, method: { kind: "manual" } }, { outputs: ports });
}

export function end(outputs: readonly { name: string; type: Json }[]): Json {
  return node(
    "end",
    "end",
    { outputs: outputs.map((item) => ({ name: item.name, type: item.type })) },
    { inputs: outputs.map((item) => port(item.name, item.type)) },
  );
}

export function makeList(id: string, second: string): Json {
  return node(
    id,
    "function",
    { item: "make_list", settings: { item_type: TEXT, count: 2 } },
    {
      title: "make_list",
      inputs: [port("item1"), port("item2")],
      outputs: [port("list", LIST)],
      fixed: { item2: second },
    },
  );
}

export function human(id: string): Json {
  return node(
    id,
    "human",
    {
      message: "Approve {topic}",
      fields: [{ name: "verdict", type: TEXT, prefill: null }],
      allow_reject: true,
    },
    { title: "Approve", inputs: [port("topic")], outputs: [port("verdict")] },
  );
}

export function frame(id: string, workflowId: string, version: number, ports: Json): Json {
  return node(id, "workflow", { workflow_id: workflowId, version }, { title: "Sub", ...ports });
}

export function wire(from: string, fromPort: string, to: string, toPort: string): Json {
  return { from_node: from, from_port: fromPort, to_node: to, to_port: toPort };
}

export function listWorkflow(id: string, second: string): Json {
  return {
    id,
    nodes: [start(["topic"]), makeList("lst", second), end([{ name: "items", type: LIST }])],
    wires: [wire("start", "topic", "lst", "item1"), wire("lst", "list", "end", "items")],
  };
}

export function humanWorkflow(id: string): Json {
  return {
    id,
    nodes: [start(["topic"]), human("ask"), end([{ name: "verdict", type: TEXT }])],
    wires: [wire("start", "topic", "ask", "topic"), wire("ask", "verdict", "end", "verdict")],
  };
}

export function wrapper(id: string, innerId: string, ports: Json, ends: readonly string[]): Json {
  const [input = "topic", output = "items"] = ends;
  const type = output === "items" ? LIST : TEXT;
  return {
    id,
    nodes: [start([input]), frame("sub", innerId, 1, ports), end([{ name: output, type }])],
    wires: [wire("start", input, "sub", input), wire("sub", output, "end", output)],
  };
}

export const LIST_PORTS = { inputs: [port("topic")], outputs: [port("items", LIST)] };
export const HUMAN_PORTS = { inputs: [port("topic")], outputs: [port("verdict")] };

export function shell(id: string): Json {
  return { id, nodes: [start(["topic"]), end([{ name: "items", type: LIST }])], wires: [] };
}
