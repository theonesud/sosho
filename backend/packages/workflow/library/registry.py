from backend.packages.workflow.library.builtins import ConvertType, JoinList, MakeList
from backend.packages.workflow.library.capability_specs import (
    EmbedSpec,
    GithubRepoInfoSpec,
    ReadFileSpec,
    WriteFileSpec,
    XPostsFetchSpec,
    YoutubeTranscriptSpec,
)
from backend.packages.workflow.library.code.ids import is_code_item
from backend.packages.workflow.library.spec import EngineItem, ItemSpec, Placement

ENGINE_ITEMS: dict[str, EngineItem] = {
    item.id: item for item in (MakeList(), ConvertType(), JoinList())
}
HOST_SPECS: dict[str, ItemSpec] = {
    spec.id: spec
    for spec in (
        YoutubeTranscriptSpec(),
        GithubRepoInfoSpec(),
        XPostsFetchSpec(),
        EmbedSpec(),
        WriteFileSpec(),
        ReadFileSpec(),
    )
}
LIBRARY: dict[str, ItemSpec] = {**ENGINE_ITEMS, **HOST_SPECS}


def spec_for(item_id: str) -> ItemSpec | None:
    return LIBRARY.get(item_id)


def placement_of(item_id: str) -> Placement:
    if is_code_item(item_id):
        return "host"
    found = LIBRARY.get(item_id)
    return found.placement if found is not None else "engine"
