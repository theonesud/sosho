from sosho_flow import (
    AgentNode,
    AgentSettings,
    EndNode,
    EndSettings,
    FunctionNode,
    FunctionSettings,
    FunctionSignature,
    InMemoryResolver,
    NamedType,
    NumberType,
    ObjectType,
    Port,
    StartNode,
    StartSettings,
    TextType,
    Wire,
    Workflow,
)

TEXT = TextType()
RESULT = ObjectType(
    fields=[NamedType(name="title", type=TEXT), NamedType(name="count", type=NumberType())]
)


def make_resolver() -> InMemoryResolver:
    signature = FunctionSignature(
        inputs=[Port(name="text", type=TEXT)],
        outputs=[Port(name="result", type=TEXT)],
        template_settings=["template"],
    )
    return InMemoryResolver(functions={"upper": signature})


def make_workflow(workflow_id: str = "base") -> Workflow:
    return Workflow(
        id=workflow_id,
        nodes=[
            StartNode(
                id="start",
                settings=StartSettings(inputs=[Port(name="topic", type=TEXT)]),
                outputs=[Port(name="topic", type=TEXT)],
            ),
            AgentNode(
                id="writer",
                settings=AgentSettings(
                    role="local-uncensored",
                    user_prompt="Write about {topic}",
                    output_fields=[NamedType(name="result", type=RESULT)],
                ),
                inputs=[Port(name="topic", type=TEXT)],
                outputs=[Port(name="result", type=RESULT)],
            ),
            FunctionNode(
                id="up",
                settings=FunctionSettings(item="upper"),
                inputs=[Port(name="text", type=TEXT)],
                outputs=[Port(name="result", type=TEXT)],
            ),
            EndNode(
                id="end",
                settings=EndSettings(outputs=[NamedType(name="title", type=TEXT)]),
                inputs=[Port(name="title", type=TEXT)],
            ),
        ],
        wires=[
            Wire(from_node="start", from_port="topic", to_node="writer", to_port="topic"),
            Wire(from_node="writer", from_port="result.title", to_node="up", to_port="text"),
            Wire(from_node="up", from_port="result", to_node="end", to_port="title"),
        ],
    )
