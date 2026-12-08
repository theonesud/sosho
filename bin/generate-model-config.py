#!/usr/bin/env python3
"""Generate model configuration files from config/models.yaml."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import yaml

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "models.yaml"


def load_source() -> dict[str, Any]:
    with SOURCE.open(encoding="utf-8") as handle:
        data = yaml.safe_load(handle)
    if not isinstance(data, dict):
        raise TypeError("config/models.yaml must contain a mapping")
    source = cast(dict[str, Any], data)
    _validate_roles(source)
    return source


def _validate_roles(source: dict[str, Any]) -> None:
    for name, cfg in source["roles"].items():
        if not isinstance(cfg.get("label"), str) or not cfg["label"]:
            raise TypeError(f"role {name} needs a label")
        if not isinstance(cfg.get("node"), bool):
            raise TypeError(f"role {name} needs node: true or false")


def _role(source: dict[str, Any], name: str) -> dict[str, Any]:
    roles = source["roles"]
    if name not in roles:
        raise ValueError(f"unknown role: {name}")
    return roles[name]


def _llama_section(name: str, cfg: dict[str, Any]) -> str:
    lines = [f"[{name}]", f"model = {cfg['model_file']}"]
    if cfg.get("device") is not None:
        lines.append(f"device = {cfg['device']}")
    if cfg.get("n_gpu_layers") is not None:
        lines.append(f"n-gpu-layers = {cfg['n_gpu_layers']}")
    if cfg.get("sleep_idle_seconds") is not None:
        lines.append(f"sleep-idle-seconds = {cfg['sleep_idle_seconds']}")
    if cfg.get("embedding"):
        lines.append("embedding = true")
    if cfg.get("pooling") is not None:
        lines.append(f"pooling = {cfg['pooling']}")
    if cfg.get("ctx_size") is not None:
        lines.append(f"ctx-size = {cfg['ctx_size']}")
    if cfg.get("parallel") is not None:
        lines.append(f"parallel = {cfg['parallel']}")
    if cfg.get("threads") is not None:
        lines.append(f"threads = {cfg['threads']}")
    if cfg.get("cache_prompt"):
        lines.append("cache-prompt = true")
    if cfg.get("reasoning") is not None:
        lines.append(f"reasoning = {cfg['reasoning']}")
    return "\n".join(lines) + "\n"


def generate_llama_ini(source: dict[str, Any], path: Path) -> None:
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    for name, cfg in source["llama"]["models"].items():
        block = _llama_section(name, cfg)
        pattern = re.compile(rf"(?ms)^\[{re.escape(name)}\]\n.*?(?=^\[|\Z)")
        if pattern.search(text):
            text = pattern.sub(block + ("\n" if not text.endswith(block + "\n") else ""), text)
        else:
            if text and not text.endswith("\n\n"):
                text = text.rstrip() + "\n\n"
            text += block
    # Normalize: ensure single blank line between sections, keep trailing newline.
    text = re.sub(r"\n{3,}", "\n\n", text).rstrip() + "\n"
    path.write_text(text, encoding="utf-8")


def _litellm_entry(role_name: str, cfg: dict[str, Any], source: dict[str, Any]) -> str:
    lines: list[str] = [f"  - model_name: {role_name}", "    litellm_params:"]
    lines.append(f"      model: {cfg['litellm_model']}")
    lines.append(f"      api_base: {cfg['api_base']}")
    lines.append(f"      api_key: {cfg['api_key']}")
    if cfg.get("timeout") is not None:
        lines.append(f"      timeout: {cfg['timeout']}")
    if cfg.get("stream_timeout") is not None:
        lines.append(f"      stream_timeout: {cfg['stream_timeout']}")
    if cfg.get("backend") in {"llama", "strata"}:
        lines.append("    model_info:")
        lines.append("      input_cost_per_token: 0")
        lines.append("      output_cost_per_token: 0")
    return "\n".join(lines)


def generate_litellm_yaml(source: dict[str, Any], path: Path) -> None:
    text = path.read_text(encoding="utf-8") if path.exists() else "model_list:\n"
    for name, cfg in source["roles"].items():
        block = _litellm_entry(name, cfg, source)
        pattern = re.compile(
            rf"(?m)^  - model_name: {re.escape(name)}\n(?:(?:    |\t).*\n|(?:    |\t)*\n)*"
        )
        replacement = block + "\n\n"
        if pattern.search(text):
            text = pattern.sub(replacement, text, count=1)
        else:
            insert_at = text.find("\nrouter_settings:")
            if insert_at == -1:
                insert_at = len(text)
            text = text[:insert_at].rstrip() + "\n\n" + block + "\n" + text[insert_at:]
    text = re.sub(r"\n{3,}(?=  - model_name:)", "\n\n", text)
    text = re.sub(r"\n{3,}(?=\nrouter_settings:)", "\n\n", text)
    path.write_text(text, encoding="utf-8")


PI_ROLE_ORDER = [
    "main",
    "subagent",
    "subagent-code",
    "decision",
    "local-uncensored",
    "embed",
    "cloud-uncensored",
]


def generate_pi_models(source: dict[str, Any], path: Path) -> None:
    data = (
        cast(dict[str, Any], json.loads(path.read_text(encoding="utf-8"))) if path.exists() else {}
    )
    providers = cast(dict[str, Any], data.setdefault("providers", {}))
    litellm = cast(dict[str, Any], providers.setdefault("litellm", {}))
    litellm["baseUrl"] = "http://127.0.0.1:4000/v1"
    litellm["api"] = "openai-completions"
    litellm["apiKey"] = (
        "!bash -lc 'set -a; [ -f ./.env ] && . ./.env 2>/dev/null; "
        '[ -f "$HOME/sosho/.env" ] && . "$HOME/sosho/.env" 2>/dev/null; '
        'set +a; printf %s "${LITELLM_MASTER_KEY:-sk-sosho-local}"\''
    )
    existing = cast(list[dict[str, Any]], litellm.get("models", []))
    by_id = {str(m.get("id")): m for m in existing}
    ordered: list[dict[str, Any]] = []
    for name in PI_ROLE_ORDER:
        if name not in source["roles"]:
            continue
        cfg = source["roles"][name]
        model = by_id.get(name, {"id": name})
        model["id"] = name
        model["name"] = {
            "main": "Sosho Main (LiteLLM)",
            "subagent": "Sosho Subagent (LiteLLM)",
            "subagent-code": "Sosho Subagent Code (LiteLLM)",
            "decision": "Sosho Decision (LiteLLM)",
            "local-uncensored": "Sosho Local Uncensored (LiteLLM)",
            "embed": "Sosho Embed (LiteLLM)",
            "cloud-uncensored": "Sosho Cloud Uncensored (LiteLLM)",
        }.get(name, model.get("name", name))
        model["contextWindow"] = cfg["context_window"]
        model["maxTokens"] = cfg["max_tokens"]
        model["input"] = cfg["input"]
        model["reasoning"] = cfg["reasoning"]
        ordered.append(model)
    ordered.extend(model for model in existing if str(model.get("id")) not in PI_ROLE_ORDER)
    litellm["models"] = ordered
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def generate_pi_roles(source: dict[str, Any], path: Path) -> None:
    data = (
        cast(dict[str, Any], json.loads(path.read_text(encoding="utf-8"))) if path.exists() else {}
    )
    roles = cast(dict[str, Any], data.setdefault("roles", {}))
    for name in PI_ROLE_ORDER:
        if name not in source["roles"]:
            continue
        cfg = source["roles"][name]
        role = cast(dict[str, Any], roles.get(name, {}))
        role["provider"] = "litellm"
        role["model"] = name
        role["concurrency"] = cfg["concurrency"]
        role["description"] = cfg["description"]
        roles[name] = role
    # Keep known roles in declared order, preserve unknown roles at end.
    ordered: dict[str, Any] = {}
    for name in PI_ROLE_ORDER:
        if name in roles:
            ordered[name] = roles[name]
    ordered.update({name: role for name, role in roles.items() if name not in PI_ROLE_ORDER})
    data["roles"] = ordered
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _format_with_biome(path: Path) -> None:
    pnpm = shutil.which("pnpm")
    if pnpm is None:
        return
    staged = ROOT / "frontend" / f".format-staging{path.suffix}"
    staged.write_bytes(path.read_bytes())
    try:
        subprocess.run(  # noqa: S603
            [pnpm, "exec", "biome", "format", "--write", str(staged)],
            cwd=ROOT / "frontend",
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        path.write_bytes(staged.read_bytes())
    finally:
        staged.unlink(missing_ok=True)


def generate_opencode(source: dict[str, Any], path: Path) -> None:
    cfg = _role(source, "local-uncensored")
    text = path.read_text(encoding="utf-8")
    marker = '"local-uncensored":'
    start = text.find(marker)
    if start == -1:
        raise ValueError("local-uncensored entry not found in opencode.json")
    brace_start = text.find("{", start)
    if brace_start == -1:
        raise ValueError("local-uncensored entry has no object body")
    depth = 0
    end = brace_start
    while end < len(text):
        char = text[end]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                break
        end += 1
    if depth != 0:
        raise ValueError("local-uncensored entry has unbalanced braces")
    input_json = json.dumps(cfg["input"], separators=(",", " "))
    new_block = (
        '"local-uncensored": {\n'
        '          "name": "Sosho Local Uncensored",\n'
        '          "tool_call": true,\n'
        '          "modalities": {\n'
        f'            "input": {input_json},\n'
        '            "output": ["text"]\n'
        "          },\n"
        '          "limit": {\n'
        f'            "context": {cfg["context_window"]},\n'
        f'            "output": {cfg["max_tokens"]}\n'
        "          }\n"
        "        }"
    )
    text = text[:start] + new_block + text[end + 1 :]
    path.write_text(text, encoding="utf-8")
    _format_with_biome(path)


def generate_strata_command(source: dict[str, Any]) -> list[str]:
    strata = source["strata"]
    return [
        "serve",
        "--model",
        strata["model_file"],
        "--alias",
        strata["alias"],
        "--addr",
        strata["addr"],
        "--allowed-hosts",
        strata["allowed_hosts"],
        "--gpu",
        "--ctx",
        str(strata["ctx"]),
        "--vram-margin",
        str(strata["vram_margin"]),
        "--kv",
        strata["kv"],
        "--auto-unload",
        str(strata["auto_unload"]),
        "--temp",
        str(strata["temp"]),
        "--top-p",
        str(strata["top_p"]),
        "--top-k",
        str(strata["top_k"]),
        "--min-p",
        str(strata["min_p"]),
        "--presence-penalty",
        str(strata["presence_penalty"]),
        "--repeat-penalty",
        str(strata["repeat_penalty"]),
    ]


def _yaml_scalar(value: object) -> str:
    text = str(value)
    if re.fullmatch(r"-?\d+(?:\.\d+)?", text):
        return f'"{text}"'
    return text


def update_compose(source: dict[str, Any], path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    command_lines = ["    command:"] + [
        f"      - {_yaml_scalar(value)}" for value in generate_strata_command(source)
    ]
    command_block = "\n".join(command_lines) + "\n\n"
    service_match = re.search(r"(?ms)^  strata:\n(.*?)(?=^  [A-Za-z]|\Z)", text)
    if service_match is None:
        raise ValueError("strata service not found in compose.yaml")
    service_block = service_match.group(0)
    command_match = re.search(r"(?ms)^    command:\n(?:      - .*\n)*", service_block)
    if command_match is None:
        raise ValueError("strata command not found in compose.yaml")
    new_service_block = (
        service_block[: command_match.start()]
        + command_block
        + service_block[command_match.end() :]
    )
    new_service_block, image_count = re.subn(
        r"(?m)^    image: .*$",
        f"    image: {source['strata']['image_tag']}",
        new_service_block,
        count=1,
    )
    if image_count != 1:
        raise ValueError("strata image not found in compose.yaml")
    text = text.replace(service_block, new_service_block, 1)
    text = re.sub(
        r'STRATA_CPU_PF_ROWS: ".*?"',
        f'STRATA_CPU_PF_ROWS: "{source["strata"]["cpu_pf_rows"]}"',
        text,
    )
    text = re.sub(
        r'STRATA_CPU_PF_MAX_TOKENS: ".*?"',
        f'STRATA_CPU_PF_MAX_TOKENS: "{source["strata"]["cpu_pf_max_tokens"]}"',
        text,
    )
    path.write_text(text, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if files differ")
    args = parser.parse_args()
    source = load_source()

    targets: dict[Path, Callable[[Path], None]] = {
        ROOT / "docker" / "llama-models.ini": lambda p: generate_llama_ini(source, p),
        ROOT / "docker" / "litellm.yaml": lambda p: generate_litellm_yaml(source, p),
        ROOT / ".pi" / "models.json": lambda p: generate_pi_models(source, p),
        ROOT / ".pi" / "model-roles.json": lambda p: generate_pi_roles(source, p),
        ROOT / "opencode.json": lambda p: generate_opencode(source, p),
        ROOT / "compose.yaml": lambda p: update_compose(source, p),
    }

    if args.check:
        # Generate into temp files and compare.

        for path, generator in targets.items():
            with tempfile.NamedTemporaryFile(dir=ROOT, suffix=path.suffix, delete=False) as tmp:
                tmp_path = Path(tmp.name)
            if path.exists():
                tmp_path.write_bytes(path.read_bytes())
            generator(tmp_path)
            actual = path.read_bytes() if path.exists() else b""
            expected = tmp_path.read_bytes()
            tmp_path.unlink()
            if actual != expected:
                sys.stdout.write(f"out of date: {path}\n")
                return 1
        sys.stdout.write("all generated files are up to date\n")
        return 0

    for path, generator in targets.items():
        generator(path)
        sys.stdout.write(f"generated {path}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
