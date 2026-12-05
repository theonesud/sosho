from backend.packages.workflow.host.capabilities.base import Runner
from backend.packages.workflow.host.capabilities.embed import Embed
from backend.packages.workflow.host.capabilities.files import ReadFile, WriteFile
from backend.packages.workflow.host.capabilities.github import GithubRepoInfo
from backend.packages.workflow.host.capabilities.x_posts import XPostsFetch
from backend.packages.workflow.host.capabilities.youtube import YoutubeTranscript

RUNNERS: dict[str, Runner] = {
    "youtube_transcript": YoutubeTranscript(),
    "github_repo_info": GithubRepoInfo(),
    "x_posts_fetch": XPostsFetch(),
    "embed": Embed(),
    "write_file": WriteFile(),
    "read_file": ReadFile(),
}
