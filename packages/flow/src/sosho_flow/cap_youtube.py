import asyncio
import importlib.util
import re
from pathlib import Path
from types import ModuleType
from typing import TypedDict
from urllib.parse import quote

import httpx
from pydantic import BaseModel, ConfigDict, Field, JsonValue
from youtube_transcript_api import YouTubeTranscriptApi

from sosho_flow.errors import NodeError
from sosho_flow.function_item import HostItem, host_for, port
from sosho_flow.settings import Port
from sosho_flow.value_types import ListType, NamedType, NumberType, ObjectType, TextType

SCRIPT = ("youtube-digest", "scripts", "yt-transcribe.py")
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
OEMBED = "https://www.youtube.com/oembed"
REASONS = {
    "TranscriptsDisabled": "the video has no transcript",
    "NoTranscriptFound": "no transcript exists in the chosen language",
    "VideoUnavailable": "the video is not available",
    "VideoUnplayable": "the video cannot be played",
    "AgeRestricted": "the video is age restricted",
    "RequestBlocked": "YouTube blocked the request",
    "IpBlocked": "YouTube blocked the IP address",
}
SEGMENTS = ListType(
    item=ObjectType(
        fields=[NamedType(name="start", type=NumberType()), NamedType(name="text", type=TextType())]
    )
)


class Segment(TypedDict):
    start: float
    text: str


class YoutubeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(default="en", min_length=2, max_length=16)


def load_script(skills_dir: Path) -> ModuleType:
    path = skills_dir.joinpath(*SCRIPT)
    spec = importlib.util.spec_from_file_location("yt_transcribe_script", path)
    if spec is None or spec.loader is None or not path.is_file():
        raise NodeError(f"The youtube-digest script {path} is missing.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def video_id(skills_dir: Path, url: str) -> str:
    script = load_script(skills_dir)
    found = script.extract_video_id(url.strip())
    if not isinstance(found, str) or not VIDEO_ID.match(found):
        raise NodeError(f"Input url: cannot read a YouTube video ID from {url!r}.")
    return found


def transcript_error(vid: str, error: Exception) -> NodeError:
    reason = REASONS.get(type(error).__name__)
    lines = str(error).strip().splitlines()
    detail = reason or f"{type(error).__name__}: {lines[0] if lines else 'no detail'}"
    return NodeError(f"YouTube gave no transcript for {vid}: {detail}.")


def _fetch_sync(vid: str, language: str, api: YouTubeTranscriptApi | None) -> list[Segment]:
    try:
        fetched = (api or YouTubeTranscriptApi()).fetch(vid, languages=[language])
    except Exception as error:
        raise transcript_error(vid, error) from error
    return [Segment(start=float(item.start), text=item.text.strip()) for item in fetched]


async def fetch_segments(
    vid: str, language: str, api: YouTubeTranscriptApi | None = None
) -> list[Segment]:
    return await asyncio.to_thread(_fetch_sync, vid, language, api)


def read_title(vid: str, response: httpx.Response) -> str:
    if response.status_code != 200:
        raise NodeError(f"YouTube answered {response.status_code} for the title of video {vid}.")
    title = response.json().get("title")
    if not isinstance(title, str):
        raise NodeError(f"YouTube sent no title for video {vid}.")
    return title


async def fetch_title(vid: str, client: httpx.AsyncClient | None = None) -> str:
    watch = quote(f"https://www.youtube.com/watch?v={vid}", safe="")
    url = f"{OEMBED}?url={watch}&format=json"
    try:
        if client is not None:
            response = await client.get(url)
        else:
            async with httpx.AsyncClient(timeout=20.0) as own:
                response = await own.get(url)
    except httpx.HTTPError as error:
        raise NodeError(f"The title of video {vid} could not be read: {error}") from error
    return read_title(vid, response)


class YoutubeTranscript(HostItem[YoutubeSettings]):
    settings_model = YoutubeSettings

    def ports(self, settings: YoutubeSettings) -> tuple[list[Port], list[Port]]:
        del settings
        outputs = [
            port("title", TextType()),
            port("transcript", TextType()),
            port("segments", SEGMENTS),
        ]
        return [port("url", TextType())], outputs

    async def call(
        self, settings: YoutubeSettings, inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        host = host_for("youtube_transcript")
        vid = video_id(host.settings.skills_dir, str(inputs["url"]))
        segments = await fetch_segments(vid, settings.language)
        if not segments:
            raise NodeError(f"YouTube gave an empty transcript for {vid}.")
        title = await fetch_title(vid)
        rows: list[JsonValue] = [{"start": s["start"], "text": s["text"]} for s in segments]
        return {
            "title": title,
            "transcript": " ".join(s["text"] for s in segments),
            "segments": rows,
        }
