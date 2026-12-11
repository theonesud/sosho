from pathlib import Path

from atlas.cli import app
from atlas.db import connect
from atlas.ingest.parse import parse
from atlas.ingest.zod_schemas import Ctx, Defs, schema_of
from repo_copy import copy_repo
from typer.testing import CliRunner

MODEL = """

class ItemOut(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel)

    id: str
    title: str
    note: str | None = None
    created_at: str
    secret: str


@router.get("/all", response_model=list[ItemOut])
def all_items() -> list[ItemOut]:
    return []
"""
SCHEMA = """export const itemSchema = z
  .object({
    id: z.string(),
    title: z.number(),
    note: z.string(),
    createdAt: z.string(),
    extra: z.boolean().optional(),
  })
  .strict();

export const loadItems = () => call(calls.all(), z.array(itemSchema));
"""
ITEMS = "backend/routes/workflow/items.py"


def add_typed_route(repo: Path) -> None:
    items = repo / ITEMS
    head, tail = items.read_text(encoding="utf-8").split('router = APIRouter(prefix="/items")\n')
    imports = "from pydantic import BaseModel, ConfigDict\n"
    imports += "from pydantic.alias_generators import to_camel\n"
    items.write_text(
        head.replace("from fastapi import APIRouter\n", "from fastapi import APIRouter\n" + imports)
        + 'router = APIRouter(prefix="/items")\n'
        + MODEL
        + tail,
        encoding="utf-8",
    )
    api = repo / "frontend" / "api.ts"
    api.write_text(
        api.read_text(encoding="utf-8").replace(
            '  missing: () => get("/missing"),',
            '  missing: () => get("/missing"),\n  all: () => get("/items/all"),',
        ),
        encoding="utf-8",
    )
    (repo / "frontend" / "schemas.ts").write_text(SCHEMA, encoding="utf-8")


def test_types_journey(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    add_typed_route(repo)
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    runner = CliRunner()

    res = runner.invoke(app, ["sync", "--deep", *opts])
    assert res.exit_code == 0, res.output
    assert "api_contracts: 1" in res.output.splitlines()
    con = connect(data / "world.duckdb")
    try:
        assert con.execute("SELECT * FROM api_contracts").fetchall() == [
            (
                "GET",
                "/workflow/items/all",
                "ItemOut[]",
                "itemSchema[]",
                ITEMS,
                18,
                "frontend/api.ts",
                13,
                True,
            )
        ]
        assert con.execute(
            "SELECT side, model, field, type_kind, optional, line FROM api_schemas"
            " ORDER BY side, line, field"
        ).fetchall() == [
            ("backend", "ItemOut", "id", "string", False, 11),
            ("backend", "ItemOut", "title", "string", False, 12),
            ("backend", "ItemOut", "note", "string", True, 13),
            ("backend", "ItemOut", "createdAt", "string", False, 14),
            ("backend", "ItemOut", "secret", "string", False, 15),
            ("frontend", "itemSchema", "id", "string", False, 3),
            ("frontend", "itemSchema", "title", "number", False, 4),
            ("frontend", "itemSchema", "note", "string", False, 5),
            ("frontend", "itemSchema", "createdAt", "string", False, 6),
            ("frontend", "itemSchema", "extra", "boolean", True, 7),
        ]
        assert con.execute("SELECT * FROM v_type_drift ORDER BY issue").fetchall() == [
            (
                "kind_mismatch",
                "GET",
                "/workflow/items/all",
                "title",
                "ItemOut.title is string, itemSchema has number",
                ITEMS,
                12,
                "frontend/schemas.ts",
                4,
            ),
            (
                "missing_in_frontend",
                "GET",
                "/workflow/items/all",
                "secret",
                "ItemOut.secret absent in itemSchema",
                ITEMS,
                15,
                "frontend/api.ts",
                13,
            ),
            (
                "optional_mismatch",
                "GET",
                "/workflow/items/all",
                "note",
                "ItemOut.note optional in backend, required in itemSchema",
                ITEMS,
                13,
                "frontend/schemas.ts",
                5,
            ),
            (
                "unknown_in_backend",
                "GET",
                "/workflow/items/all",
                "extra",
                "itemSchema.extra absent in ItemOut",
                ITEMS,
                18,
                "frontend/schemas.ts",
                7,
            ),
        ]
    finally:
        con.close()

    tree = parse("typescript", b"const x = z.optional(z.nullable(z.string()));\n")
    defs = Defs()
    defs.add("a.ts", tree)
    wrapped = schema_of(defs.local[("a.ts", "x")], Ctx("a.ts", defs))
    assert wrapped.kind == "string"
    assert wrapped.optional is True
    assert wrapped.nullable is True

    res = runner.invoke(app, ["audit", *opts])
    out = res.output.splitlines()
    assert "== Type drift ==" in out
    assert "type_drift.kind_mismatch: 1" in out
    assert "type_drift.missing_in_frontend: 1" in out
    assert "type_drift.optional_mismatch: 1" in out
    assert "type_drift.unknown_in_backend: 1" in out
    assert (
        f"missing_in_frontend GET /workflow/items/all ItemOut.secret absent in itemSchema"
        f" {ITEMS}:15 frontend/api.ts:13"
    ) in out

    res = runner.invoke(app, ["map", "--data", str(data)])
    assert "== Type drift (4) ==" in res.output.splitlines()

    res = runner.invoke(app, ["blast", ITEMS, "--data", str(data)])
    out = res.output.splitlines()
    assert "== Type contracts fed ==" in out
    assert "GET /workflow/items/all ItemOut[] -> itemSchema[] frontend/api.ts:13" in out

    res = runner.invoke(app, ["slice", "workflow", *opts])
    health = [line for line in res.output.splitlines() if line.startswith("type_drift: ")]
    assert health == [
        "type_drift: 4 (kind_mismatch 1, missing_in_frontend 1, optional_mismatch 1,"
        " unknown_in_backend 1)"
    ]


def test_types_nested_and_inline(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    items = repo / ITEMS
    items.write_text(
        items.read_text(encoding="utf-8").replace(
            "from fastapi import APIRouter\n",
            "from fastapi import APIRouter\nfrom pydantic import BaseModel\n",
        )
        + "\nclass Leaf(BaseModel):\n    val: int\n"
        + "class Mid(BaseModel):\n    leaf: Leaf\n"
        + "class Top(BaseModel):\n    mid: Mid\n    req: str\n"
        + '@router.get("/deep")\ndef get_deep() -> Top:\n    raise NotImplementedError\n',
        encoding="utf-8",
    )
    api = repo / "frontend" / "api.ts"
    api.write_text(
        api.read_text(encoding="utf-8").replace(
            '  missing: () => get("/missing"),',
            '  missing: () => get("/missing"),\n  deep: () => get("/items/deep"),',
        ),
        encoding="utf-8",
    )
    (repo / "frontend" / "deep.ts").write_text(
        "const optVal = z.optional(z.nullable(z.string()));\n"
        "const leafSchema = z.object({ val: z.string() });\n"
        "const midSchema = z.object({ leaf: leafSchema });\n"
        "const req = z.string().optional();\n"
        "export const loadDeep = () => call(calls.deep(), z.object({ mid: midSchema, req }));\n"
        "export const checkOpt = optVal;\n",
        encoding="utf-8",
    )
    data = tmp_path / ".atlas"
    opts = ["--root", str(repo), "--data", str(data)]
    res = CliRunner().invoke(app, ["sync", *opts])
    assert res.exit_code == 0, res.output
    con = connect(data / "world.duckdb")
    try:
        drift = con.execute(
            "SELECT issue, field, detail FROM v_type_drift ORDER BY issue"
        ).fetchall()
        assert ("kind_mismatch", "val", "Leaf.val is number, leafSchema has string") in drift
        assert any(
            i == "optional_mismatch" and f == "req" and "required in backend, optional in" in d
            for i, f, d in drift
        )
    finally:
        con.close()

    tree = parse("typescript", b"const x = z.optional(z.nullable(z.string()));\n")
    defs = Defs()
    defs.add("a.ts", tree)
    wrapped = schema_of(defs.local[("a.ts", "x")], Ctx("a.ts", defs))
    assert wrapped.kind == "string"
    assert wrapped.optional is True
    assert wrapped.nullable is True


def test_request_body_and_scoped_models(tmp_path: Path) -> None:
    repo = copy_repo(tmp_path)
    items = repo / ITEMS
    items.write_text(
        items.read_text(encoding="utf-8").replace(
            "from fastapi import APIRouter\n",
            "from fastapi import APIRouter\nfrom pydantic import BaseModel\n",
        )
        + "\nclass DupModel(BaseModel):\n    alpha: str\n"
        + "class CreateReq(BaseModel):\n    name: str\n    count: int\n"
        + "class CreateResp(BaseModel):\n    id: str\n"
        + '@router.post("/create")\n'
        + "def create_item_typed(body: CreateReq) -> CreateResp:\n"
        + "    return CreateResp(id='1')\n"
        + '@router.get("/dup")\n'
        + "def get_dup() -> DupModel:\n"
        + "    return DupModel(alpha='x')\n",
        encoding="utf-8",
    )
    (repo / "backend" / "other_models.py").write_text(
        "from pydantic import BaseModel\nclass DupModel(BaseModel):\n    beta: int\n",
        encoding="utf-8",
    )
    api = repo / "frontend" / "api.ts"
    api.write_text(
        api.read_text(encoding="utf-8").replace(
            '  missing: () => get("/missing"),',
            '  missing: () => get("/missing"),\n'
            '  createTyped: () => ({ method: "POST", path: "/items/create" }),\n'
            '  dup: () => get("/items/dup"),',
        ),
        encoding="utf-8",
    )
    (repo / "frontend" / "req_test.ts").write_text(
        "const reqSchema = z.object({ name: z.string(), count: z.string() });\n"
        "const respSchema = z.object({ id: z.string() });\n"
        "const dupSchema = z.object({ alpha: z.string() });\n"
        "export const doCreate = () => call(calls.createTyped(), respSchema, reqSchema);\n"
        "export const doDup = () => call(calls.dup(), dupSchema);\n",
        encoding="utf-8",
    )
    data = tmp_path / ".atlas"
    res = CliRunner().invoke(app, ["sync", "--root", str(repo), "--data", str(data)])
    assert res.exit_code == 0, res.output
    con = connect(data / "world.duckdb")
    try:
        drift = con.execute("SELECT issue, method, field, detail FROM v_type_drift").fetchall()
        assert (
            "kind_mismatch",
            "POST req",
            "count",
            "CreateReq.count is number, reqSchema has string",
        ) in drift
        assert not any(f == "beta" for _, _, f, _ in drift)
    finally:
        con.close()
