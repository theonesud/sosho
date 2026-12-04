from dataclasses import dataclass

from pydantic import BaseModel, JsonValue

from sosho_flow.cap_embed import Embed, EmbedSettings
from sosho_flow.cap_files import NoSettings, ReadFile, WriteFile
from sosho_flow.cap_github import GithubRepoInfo, GithubSettings
from sosho_flow.cap_x import XPostsFetch, XSettings
from sosho_flow.cap_youtube import YoutubeSettings, YoutubeTranscript
from sosho_flow.function_item import FunctionItem


@dataclass(frozen=True)
class Capability:
    item: FunctionItem
    settings_model: type[BaseModel]
    example: dict[str, JsonValue]
    description: str


CAPABILITIES: dict[str, Capability] = {
    "youtube_transcript": Capability(
        YoutubeTranscript(),
        YoutubeSettings,
        {"language": "en"},
        "Read the title and the timed transcript of one public YouTube video.",
    ),
    "github_repo_info": Capability(
        GithubRepoInfo(),
        GithubSettings,
        {"readme_max_chars": 20000},
        "Read the description, stars, language, topics, and README of one public GitHub repo.",
    ),
    "x_posts_fetch": Capability(
        XPostsFetch(),
        XSettings,
        {"source": "search", "screens": 4},
        "Read X posts of a user, a search, or the bookmarks. It needs your logged-in Chrome.",
    ),
    "embed": Capability(
        Embed(),
        EmbedSettings,
        {},
        "Turn one text into an embedding vector with the local embed model.",
    ),
    "write_file": Capability(
        WriteFile(),
        NoSettings,
        {},
        "Write text to a file at a relative path in the run folder.",
    ),
    "read_file": Capability(
        ReadFile(),
        NoSettings,
        {},
        "Read the text of a file at a relative path in the run folder.",
    ),
}
HOST_ITEMS = frozenset(CAPABILITIES)
