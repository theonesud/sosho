from engine_support import Api, dig, publish
from flows import Spec, draft, edge, tool, trigger, unique
from pydantic import JsonValue


def _simple(name: str = "test flow") -> Spec:
    nodes: list[JsonValue] = [trigger(), tool("a", "echo", value=1)]
    return {**draft(nodes, [edge("start", "a")]), "name": name}


def test_a_save_with_a_stale_base_version_is_a_conflict_with_the_current_version(
    api: Api,
) -> None:
    wid = unique("stale")
    publish(api, _simple(), wid)
    fresh = api.post(f"/workflows/{wid}/versions", {**_simple(), "base_version": 1})
    assert fresh.status == 201, fresh.text
    assert dig(fresh.body, "version") == 2
    stale = api.post(f"/workflows/{wid}/versions", {**_simple(), "base_version": 1})
    assert stale.status == 409
    assert dig(stale.body, "error", "current_version") == 2
    assert dig(api.get(f"/workflows/{wid}").body, "latest_version") == 2


def test_create_workflow_accepts_the_first_draft_as_version_one(api: Api) -> None:
    wid = unique("first")
    created = api.post("/workflows", {"id": wid, "name": "first", "draft": _simple("named")})
    assert created.status == 201, created.text
    assert dig(created.body, "latest_version") == 1
    assert dig(api.get(f"/workflows/{wid}/versions/1").body, "name") == "named"
    assert dig(api.get(f"/workflows/{wid}/versions").body, 0, "name") == "named"
    assert api.post("/workflows", {"id": wid, "name": "x", "draft": _simple()}).status == 409


def test_create_workflow_with_an_invalid_draft_creates_nothing(api: Api) -> None:
    wid = unique("badfirst")
    broken = draft([trigger()], [edge("start", "ghost")])
    response = api.post("/workflows", {"id": wid, "name": "n", "draft": broken})
    assert response.status == 422
    assert dig(response.body, "error", "issues", 0, "code") == "dangling_edge"
    assert api.get(f"/workflows/{wid}").status == 404
