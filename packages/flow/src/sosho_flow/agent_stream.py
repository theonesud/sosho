import json
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from sosho_flow.records import Usage

MAX_TEXT_CHARS = 20_000
MAX_LINE_CHARS = 100
ARG_KEYS = ("command", "path", "file_path", "pattern", "query", "url", "name")
SKILL_FILE = "SKILL.md"


class Wire(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class WireCost(Wire):
    total: float = 0.0


class WireUsage(Wire):
    input: int = 0
    output: int = 0
    total_tokens: int = Field(default=0, alias="totalTokens")
    cost: WireCost = WireCost()


class WireContent(Wire):
    type: str
    text: str | None = None


class WireMessage(Wire):
    role: str
    content: list[WireContent] | str | None = None
    usage: WireUsage | None = None
    stop_reason: str | None = Field(default=None, alias="stopReason")
    error_message: str | None = Field(default=None, alias="errorMessage")


class WireDelta(Wire):
    type: str
    delta: str = ""


class WireEvent(Wire):
    type: str
    message: WireMessage | None = None
    messages: list[WireMessage] = []
    tool_name: str | None = Field(default=None, alias="toolName")
    args: dict[str, JsonValue] = {}
    delta: WireDelta | None = Field(default=None, alias="assistantMessageEvent")


@dataclass(frozen=True)
class AgentEvent:
    kind: Literal["agent_step", "agent_text"]
    outputs: dict[str, JsonValue]


def _one_line(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= MAX_LINE_CHARS else flat[: MAX_LINE_CHARS - 3] + "..."


def step_line(tool: str, args: dict[str, JsonValue]) -> str:
    target = next((v for k in ARG_KEYS if isinstance(v := args.get(k), str)), "")
    if tool == "read" and target.endswith(SKILL_FILE):
        parent = target.rstrip("/").split("/")[-2:-1]
        return _one_line(f"skill: {parent[0] if parent else target}")
    return _one_line(f"tool: {tool} {target}".rstrip())


def message_text(message: WireMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    return "".join(item.text or "" for item in content or [] if item.type == "text")


def _now() -> float:
    return 0.0


@dataclass
class PiStream:
    clock: Callable[[], float] = _now
    interval: float = 1.0
    text: str = ""
    final_text: str | None = None
    ended: bool = False
    stop_reason: str | None = None
    error_message: str | None = None
    dropped: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    cost: float = 0.0
    reported_usage: bool = False
    _sent_text: str = field(default="", repr=False)
    _last_sent: float | None = field(default=None, repr=False)

    def usage(self) -> Usage | None:
        if not self.reported_usage:
            return None
        return Usage(
            input_tokens=self.input_tokens,
            output_tokens=self.output_tokens,
            total_tokens=self.total_tokens,
            cost=self.cost,
        )

    def feed(self, line: bytes) -> list[AgentEvent]:
        event = self._parse(line)
        if event is None:
            return []
        if event.type == "message_start" and event.message and event.message.role == "assistant":
            self.text = ""
        elif event.type == "message_update":
            return self._on_delta(event)
        elif event.type == "message_end":
            self._on_message_end(event.message)
        elif event.type == "tool_execution_start":
            line_text = step_line(event.tool_name or "", event.args)
            return [AgentEvent("agent_step", {"line": line_text})]
        elif event.type == "agent_end":
            self._on_agent_end(event.messages)
        return []

    def finish(self) -> list[AgentEvent]:
        return self._flush(force=True)

    def _parse(self, line: bytes) -> WireEvent | None:
        try:
            raw: JsonValue = json.loads(line)
            return WireEvent.model_validate(raw) if isinstance(raw, dict) else None
        except (ValueError, ValidationError):
            self.dropped += 1
            return None

    def _on_delta(self, event: WireEvent) -> list[AgentEvent]:
        if event.delta is None or event.delta.type != "text_delta":
            return []
        self.text += event.delta.delta
        return self._flush(force=False)

    def _flush(self, force: bool) -> list[AgentEvent]:
        if not self.text or self.text == self._sent_text:
            return []
        now = self.clock()
        if not force and self._last_sent is not None and now - self._last_sent < self.interval:
            return []
        self._sent_text, self._last_sent = self.text, now
        return [AgentEvent("agent_text", {"text": self.text[-MAX_TEXT_CHARS:]})]

    def _on_message_end(self, message: WireMessage | None) -> None:
        if message is None or message.role != "assistant":
            return
        self.text = message_text(message) or self.text
        self.final_text = message_text(message)
        self.stop_reason = message.stop_reason
        self.error_message = message.error_message
        usage = message.usage
        if usage is not None:
            self.reported_usage = True
            self.input_tokens += usage.input
            self.output_tokens += usage.output
            self.total_tokens += usage.total_tokens or usage.input + usage.output
            self.cost += usage.cost.total

    def _on_agent_end(self, messages: list[WireMessage]) -> None:
        self.ended = True
        last = next((m for m in reversed(messages) if m.role == "assistant"), None)
        if last is not None:
            self.final_text = message_text(last)
            self.stop_reason = last.stop_reason
            self.error_message = last.error_message
