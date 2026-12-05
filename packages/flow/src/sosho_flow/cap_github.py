import asyncio
import re
import shutil
from dataclasses import dataclass

import httpx
from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from sosho_flow.errors import NodeError
from sosho_flow.function_item import HostItem, port
from sosho_flow.settings import Port
from sosho_flow.value_types import ListType, NumberType, TextType

API = "https://api.github.com"
JSON_ACCEPT = "application/vnd.github+json"
RAW_ACCEPT = "application/vnd.github.raw+json"
NAME = r"[A-Za-z0-9_.-]+"
REPO_FORMS = (
    re.compile(rf"^(?P<owner>{NAME})/(?P<name>{NAME})$"),
    re.compile(
        rf"^(?:https?://)?(?:www\.)?github\.com/(?P<owner>{NAME})/(?P<name>{NAME})(?:[/?#].*)?$"
    ),
    re.compile(rf"^git@github\.com:(?P<owner>{NAME})/(?P<name>{NAME})$"),
)
GH_TIMEOUT = 30.0
ERROR_CHARS = 200


class GithubSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    readme_max_chars: int = Field(default=20000, ge=100, le=200000)


@dataclass(frozen=True)
class Reply:
    status: int
    body: str


@dataclass(frozen=True)
class Repo:
    description: str
    stars: int
    language: str
    topics: list[str]
    readme: str


def parse_repo(text: str) -> tuple[str, str]:
    cleaned = text.strip()
    for form in REPO_FORMS:
        found = form.match(cleaned)
        if found:
            name = found.group("name").removesuffix(".git")
            if name and name not in (".", ".."):
                return found.group("owner"), name
    raise NodeError(f"Input repo: {text!r} is not owner/name or a GitHub URL.")


async def gh_reply(path: str, accept: str, gh_path: str = "gh") -> Reply:
    command = [gh_path, "api", "-H", f"Accept: {accept}", path]
    process = await asyncio.create_subprocess_exec(
        *command, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(), GH_TIMEOUT)
    except TimeoutError as error:
        process.kill()
        raise NodeError("The gh CLI did not answer in time.") from error
    if process.returncode == 0:
        return Reply(200, out.decode("utf-8", errors="replace"))
    text = err.decode("utf-8", errors="replace")
    if "gh auth login" in text or "GH_TOKEN" in text:
        return Reply(401, "")
    found = re.search(r"HTTP (\d{3})", text)
    return Reply(int(found.group(1)) if found else 500, text[:ERROR_CHARS])


async def http_reply(path: str, accept: str, client: httpx.AsyncClient | None = None) -> Reply:
    url = f"{API}/{path}"
    headers = {"Accept": accept, "User-Agent": "sosho-flow"}
    try:
        if client is not None:
            response = await client.get(url, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=20.0) as own:
                response = await own.get(url, headers=headers)
    except httpx.HTTPError as error:
        raise NodeError(f"The call to GitHub failed: {type(error).__name__}: {error}") from error
    return Reply(response.status_code, response.text)


async def reply_for(
    path: str,
    accept: str,
    gh_path: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> Reply:
    found = gh_path if gh_path is not None else shutil.which("gh")
    if found is not None:
        reply = await gh_reply(path, accept, found)
        if reply.status != 401:
            return reply
    return await http_reply(path, accept, client)


def check_reply(reply: Reply, what: str) -> None:
    if reply.status == 200:
        return
    if reply.status == 404:
        raise NodeError(f"GitHub has no {what}, or it is private.")
    if reply.status in (403, 429):
        raise NodeError(f"GitHub refused the request for {what}. The rate limit may be used up.")
    raise NodeError(f"GitHub answered {reply.status} for {what}.")


class _RepoWire(BaseModel):
    model_config = ConfigDict(extra="ignore")

    description: str | None = None
    stargazers_count: int
    language: str | None = None
    topics: list[str] = Field(default_factory=list[str])


def read_repo(info: str, readme: Reply, limit: int) -> Repo:
    try:
        data = _RepoWire.model_validate_json(info)
    except ValidationError as error:
        raise NodeError(f"GitHub sent a reply in an unknown shape: {error}") from error
    return Repo(
        description=data.description or "",
        stars=data.stargazers_count,
        language=data.language or "",
        topics=data.topics,
        readme=readme.body[:limit] if readme.status == 200 else "",
    )


async def fetch_repo(owner: str, name: str, limit: int) -> Repo:
    what = f"repo {owner}/{name}"
    info = await reply_for(f"repos/{owner}/{name}", JSON_ACCEPT)
    check_reply(info, what)
    readme = await reply_for(f"repos/{owner}/{name}/readme", RAW_ACCEPT)
    if readme.status not in (200, 404):
        check_reply(readme, f"the README of {owner}/{name}")
    return read_repo(info.body, readme, limit)


class GithubRepoInfo(HostItem[GithubSettings]):
    settings_model = GithubSettings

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

    async def call(
        self, settings: GithubSettings, inputs: dict[str, JsonValue]
    ) -> dict[str, JsonValue]:
        owner, name = parse_repo(str(inputs["repo"]))
        repo = await fetch_repo(owner, name, settings.readme_max_chars)
        topics: list[JsonValue] = list(repo.topics)
        return {
            "description": repo.description,
            "stars": repo.stars,
            "language": repo.language,
            "topics": topics,
            "readme": repo.readme,
        }
