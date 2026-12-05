from typing import ClassVar, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import (
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
)
from backend.packages.workflow.library.spec import Placement, SpecBase, port

XSource = Literal["user", "search", "bookmarks"]
SEGMENTS = ListType(
    item=ObjectType(
        fields=[NamedType(name="start", type=NumberType()), NamedType(name="text", type=TextType())]
    )
)


class NoSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")


class YoutubeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(default="en", min_length=2, max_length=16)


class GithubSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    readme_max_chars: int = Field(default=20000, ge=100, le=200000)


class XSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: XSource = "search"
    screens: int = Field(default=4, ge=1, le=30)


class YoutubeTranscriptSpec(SpecBase[YoutubeSettings]):
    id = "youtube_transcript"
    description = "Read the title and the timed transcript of one public YouTube video."
    settings_model = YoutubeSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"language": "en"}
    placement: Placement = "host"

    def ports(self, settings: YoutubeSettings) -> tuple[list[Port], list[Port]]:
        del settings
        outputs = [
            port("title", TextType()),
            port("transcript", TextType()),
            port("segments", SEGMENTS),
        ]
        return [port("url", TextType())], outputs


class GithubRepoInfoSpec(SpecBase[GithubSettings]):
    id = "github_repo_info"
    description = (
        "Read the description, stars, language, topics, and README of one public GitHub repo."
    )
    settings_model = GithubSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"readme_max_chars": 20000}
    placement: Placement = "host"

    def ports(self, settings: GithubSettings) -> tuple[list[Port], list[Port]]:
        del settings
        outputs = [
            port("description", TextType()),
            port("stars", NumberType()),
            port("language", TextType()),
            port("topics", ListType(item=TextType())),
            port("readme", TextType()),
        ]
        return [port("repo", TextType())], outputs


class XPostsFetchSpec(SpecBase[XSettings]):
    id = "x_posts_fetch"
    description = (
        "Read X posts of a user, a search, or the bookmarks. It needs your logged-in Chrome."
    )
    settings_model = XSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {"source": "search", "screens": 4}
    placement: Placement = "host"

    def ports(self, settings: XSettings) -> tuple[list[Port], list[Port]]:
        inputs = [] if settings.source == "bookmarks" else [port("query", TextType())]
        return inputs, [port("posts", TextType())]


class EmbedSpec(SpecBase[NoSettings]):
    id = "embed"
    description = "Turn one text into an embedding vector with the local embed model."
    settings_model = NoSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {}
    placement: Placement = "host"

    def ports(self, settings: NoSettings) -> tuple[list[Port], list[Port]]:
        del settings
        return [port("text", TextType())], [port("vector", ListType(item=NumberType()))]


class WriteFileSpec(SpecBase[NoSettings]):
    id = "write_file"
    description = "Write text to a file at a relative path in the run folder."
    settings_model = NoSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {}
    placement: Placement = "host"

    def ports(self, settings: NoSettings) -> tuple[list[Port], list[Port]]:
        del settings
        inputs = [port("path", TextType()), port("content", TextType())]
        return inputs, [port("path", TextType())]


class ReadFileSpec(SpecBase[NoSettings]):
    id = "read_file"
    description = "Read the text of a file at a relative path in the run folder."
    settings_model = NoSettings
    example_settings: ClassVar[dict[str, JsonValue]] = {}
    placement: Placement = "host"

    def ports(self, settings: NoSettings) -> tuple[list[Port], list[Port]]:
        del settings
        return [port("path", TextType())], [port("content", TextType())]
