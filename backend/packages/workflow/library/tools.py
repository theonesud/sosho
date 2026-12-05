from pydantic import BaseModel, TypeAdapter


class ToolInfo(BaseModel):
    name: str
    description: str


TOOLS_ENTRY = "tools"
TOOLS = TypeAdapter(list[ToolInfo])


def parse_tools(text: str | None) -> list[ToolInfo]:
    return TOOLS.validate_json(text) if text else []
