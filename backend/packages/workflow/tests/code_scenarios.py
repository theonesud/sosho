from api_support import Json, codes, create_and_save, dump
from code_support import code_workflow
from fastapi.testclient import TestClient
from pydantic import BaseModel, TypeAdapter

from backend.packages.workflow.library.catalog import LibraryItem
from backend.packages.workflow.library.code.parse import CodeParse
from backend.packages.workflow.services.checking import Checked
from backend.routes.workflow.library import CodeItem
from backend.routes.workflow.workflows import SaveResponse

CODE_V1 = "def double(a: int, label: str = 'x') -> int:\n    return a * 2\n"
CODE_V2 = "def triple(a: int) -> int:\n    return a * 3\n"
BRACES = "def f(a: int) -> str:\n    return f'{a} {{literal}}'\n"
ITEMS = TypeAdapter(list[CodeItem])
LIBRARY = TypeAdapter(list[LibraryItem])


class Refused(BaseModel):
    class Detail(BaseModel):
        code: str
        problems: list[str]

    error: Detail


ITEM: Json = {"id": "dbl", "name": "Double", "description": "Doubles a number."}


def parse_does_not_save(client: TestClient) -> None:
    ok = CodeParse.model_validate(
        client.post("/api/workflow/library/code/parse", json={"code": CODE_V1}).json()
    )
    assert ok.problems == []
    assert ok.function == "double"
    assert [(p.name, p.required) for p in ok.inputs] == [("a", True), ("label", False)]
    assert [o.name for o in ok.outputs] == ["result"]
    bad = client.post(
        "/api/workflow/library/code/parse", json={"code": "def f(a, *b) -> int:\n    return 1\n"}
    )
    assert bad.status_code == 200
    assert len(CodeParse.model_validate(bad.json()).problems) == 2
    assert client.get("/api/workflow/library/code").json() == []


def save_versions_list_read_and_catalog(client: TestClient) -> None:
    first = CodeItem.model_validate(
        client.post("/api/workflow/library/code", json={**ITEM, "code": CODE_V1}).json()
    )
    assert (first.version, first.item) == (1, "code:dbl")
    second = client.post("/api/workflow/library/code", json={**ITEM, "code": CODE_V2})
    assert (second.status_code, CodeItem.model_validate(second.json()).version) == (201, 2)
    assert client.get("/api/workflow/library/code/dbl/versions").json() == [1, 2]
    assert client.get("/api/workflow/library/code/dbl/versions/1").json()["code"] == CODE_V1
    assert client.get("/api/workflow/library/code/dbl").json()["code"] == CODE_V2
    listed = ITEMS.validate_python(client.get("/api/workflow/library/code").json())
    assert [(i.id, i.version) for i in listed] == [("dbl", 2)]
    assert client.get("/api/workflow/library/code/ghost").status_code == 404
    assert client.get("/api/workflow/library/code/dbl/versions/9").status_code == 404
    refused = client.post(
        "/api/workflow/library/code", json={**ITEM, "code": "def f(a) -> int:\n    pass\n"}
    )
    assert refused.status_code == 422
    detail = Refused.model_validate(refused.json()).error
    assert detail.code == "code_invalid"
    assert detail.problems == ["Parameter a: the type hint is missing."]
    assert client.get("/api/workflow/library/code/dbl/versions").json() == [1, 2]
    library = {
        i.id: i for i in LIBRARY.validate_python(client.get("/api/workflow/catalog/library").json())
    }
    assert library["code:dbl"].example_settings == {"version": 2}
    assert [p.name for p in library["code:dbl"].example_inputs] == ["a"]
    assert {"make_list", "convert_type"} <= set(library)


def nodes_use_exact_versions_and_braces_make_no_inputs(client: TestClient) -> None:
    client.post("/api/workflow/library/code", json={**ITEM, "code": CODE_V1})
    client.post("/api/workflow/library/code", json={**ITEM, "code": CODE_V2})
    pinned = code_workflow("pinned", "code:dbl", {"version": 1}, CODE_V1)
    saved = create_and_save(client, pinned)
    assert saved.status_code == 201
    assert SaveResponse.model_validate(saved.json()).version == 1
    inline = code_workflow("inline", "code:inline", {"code": BRACES}, BRACES)
    saved = create_and_save(client, inline)
    assert saved.status_code == 201
    assert SaveResponse.model_validate(saved.json()).version == 1
    node = next(n for n in inline.nodes if n.id == "code")
    assert [p.name for p in node.inputs] == ["a"]
    broken = dump(pinned)
    nodes = broken["nodes"]
    assert isinstance(nodes, list)
    code_node = next(n for n in nodes if isinstance(n, dict) and n["id"] == "code")
    code_node["settings"] = {"item": "code:dbl", "settings": {"version": 7}}
    reply = client.post("/api/workflow/check", json={"workflow": broken})
    checked = Checked.model_validate(reply.json())
    bad = [p for p in checked.problems if p.code == "settings_invalid"]
    assert [p.node for p in bad] == ["code"]
    assert "version 7 was not found" in bad[0].message
    assert "settings_invalid" in codes(checked.problems)
