#!/usr/bin/env python3
from __future__ import annotations

import argparse
import asyncio
import contextlib
import logging
import os
import signal
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

LOGGER = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parents[1]
CHUNK_SIZE = 65536
CONNECT_TIMEOUT_SECONDS = 1.0
HEALTH_POLL_INTERVAL_SECONDS = 0.25


@dataclass(frozen=True)
class RouteConfig:
    name: str
    listen_host: str
    listen_port: int
    target_host: str
    target_port: int
    health_path: str
    idle_seconds: float
    wake_timeout_seconds: float
    wake_fn: Callable[[], Awaitable[None]]
    sleep_fn: Callable[[], Awaitable[None]]
    linked_routes: tuple[str, ...] = ()


@dataclass
class RouteState:
    config: RouteConfig
    lock: asyncio.Lock
    active_connections: int = 0
    last_activity: float = 0.0
    sleeping: bool = True
    server: asyncio.Server | None = None


async def _can_connect(host: str, port: int) -> bool:
    try:
        _, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port),
            timeout=CONNECT_TIMEOUT_SECONDS,
        )
    except OSError:
        return False
    writer.close()
    await writer.wait_closed()
    return True


async def _http_get_ok(host: str, port: int, path: str) -> bool:
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port),
            timeout=CONNECT_TIMEOUT_SECONDS,
        )
    except (OSError, TimeoutError):
        return False
    try:
        request = (
            f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n"
        ).encode("ascii")
        writer.write(request)
        await writer.drain()
        status_line = await asyncio.wait_for(
            reader.readline(),
            timeout=CONNECT_TIMEOUT_SECONDS,
        )
        parts = status_line.decode("ascii", errors="replace").split()
        if len(parts) < 2 or not parts[1].isdigit():
            return False
        code = int(parts[1])
    except (OSError, TimeoutError):
        return False
    else:
        return 200 <= code < 400
    finally:
        writer.close()
        await writer.wait_closed()


class IdleProxy:
    def __init__(
        self,
        routes: Sequence[RouteConfig],
        reap_interval_seconds: float = 30.0,
    ) -> None:
        self._states: dict[str, RouteState] = {
            route.name: RouteState(config=route, lock=asyncio.Lock()) for route in routes
        }
        self._reap_interval_seconds = reap_interval_seconds
        self._reaper_task: asyncio.Task[None] | None = None

    def bound_port(self, route_name: str) -> int:
        server = self._states[route_name].server
        if server is None or not server.sockets:
            raise RuntimeError(f"route {route_name} is not listening")
        sockname: tuple[str, int] = server.sockets[0].getsockname()[:2]
        return int(sockname[1])

    def state(self, route_name: str) -> RouteState:
        return self._states[route_name]

    async def start(self) -> None:
        now = time.monotonic()
        for name, route_state in self._states.items():
            cfg = route_state.config
            route_state.last_activity = now
            route_state.sleeping = not await _http_get_ok(
                cfg.target_host,
                cfg.target_port,
                cfg.health_path,
            )
            route_state.server = await asyncio.start_server(
                lambda r, w, route_name=name: self._handle_client(route_name, r, w),
                cfg.listen_host,
                cfg.listen_port,
            )
            LOGGER.info(
                "listening route=%s on %s:%s -> %s:%s sleeping=%s",
                name,
                cfg.listen_host,
                self.bound_port(name),
                cfg.target_host,
                cfg.target_port,
                route_state.sleeping,
            )
        self._reaper_task = asyncio.create_task(self._reaper_loop())

    async def stop(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._reaper_task
            self._reaper_task = None
        for route_state in self._states.values():
            if route_state.server is not None:
                route_state.server.close()
                await route_state.server.wait_closed()
                route_state.server = None

    def _touch(self, route_name: str) -> None:
        now = time.monotonic()
        route_state = self._states[route_name]
        route_state.last_activity = now
        for linked_name in route_state.config.linked_routes:
            if linked_name in self._states:
                self._states[linked_name].last_activity = now

    async def ensure_awake(self, route_name: str) -> None:
        self._touch(route_name)
        route_state = self._states[route_name]
        cfg = route_state.config
        if await _can_connect(cfg.target_host, cfg.target_port):
            route_state.sleeping = False
            return
        async with route_state.lock:
            if await _can_connect(cfg.target_host, cfg.target_port):
                route_state.sleeping = False
                return
            for linked_name in cfg.linked_routes:
                if linked_name in self._states:
                    await self.ensure_awake(linked_name)
            LOGGER.info("waking route=%s", route_name)
            await cfg.wake_fn()
            await self._wait_healthy(cfg)
            route_state.sleeping = False
            self._touch(route_name)

    async def _wait_healthy(self, cfg: RouteConfig) -> None:
        deadline = time.monotonic() + cfg.wake_timeout_seconds
        while time.monotonic() < deadline:
            if await _http_get_ok(cfg.target_host, cfg.target_port, cfg.health_path):
                return
            await asyncio.sleep(HEALTH_POLL_INTERVAL_SECONDS)
        raise TimeoutError(
            f"route {cfg.name} did not become healthy within {cfg.wake_timeout_seconds}s"
        )

    async def _pipe(
        self,
        route_name: str,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        try:
            while True:
                data = await reader.read(CHUNK_SIZE)
                if not data:
                    break
                self._touch(route_name)
                writer.write(data)
                await writer.drain()
        except (OSError, asyncio.CancelledError):
            pass
        finally:
            try:
                if writer.can_write_eof():
                    writer.write_eof()
            except OSError:
                pass

    async def _handle_client(
        self,
        route_name: str,
        client_reader: asyncio.StreamReader,
        client_writer: asyncio.StreamWriter,
    ) -> None:
        try:
            first_chunk = await client_reader.read(CHUNK_SIZE)
        except OSError:
            first_chunk = b""
        if not first_chunk:
            client_writer.close()
            await client_writer.wait_closed()
            return
        route_state = self._states[route_name]
        route_state.active_connections += 1
        target_writer: asyncio.StreamWriter | None = None
        try:
            await self.ensure_awake(route_name)
            cfg = route_state.config
            target_reader, target_writer = await asyncio.wait_for(
                asyncio.open_connection(cfg.target_host, cfg.target_port),
                timeout=CONNECT_TIMEOUT_SECONDS,
            )
            target_writer.write(first_chunk)
            await target_writer.drain()
            await asyncio.gather(
                self._pipe(route_name, client_reader, target_writer),
                self._pipe(route_name, target_reader, client_writer),
            )
        except Exception:
            LOGGER.exception("proxy connection error route=%s", route_name)
        finally:
            if target_writer is not None:
                target_writer.close()
                await target_writer.wait_closed()
            client_writer.close()
            await client_writer.wait_closed()
            route_state.active_connections -= 1
            self._touch(route_name)

    def _has_awake_dependent(self, route_name: str) -> bool:
        for other_name, other_state in self._states.items():
            if other_name == route_name:
                continue
            if route_name in other_state.config.linked_routes and (
                not other_state.sleeping or other_state.active_connections > 0
            ):
                return True
        return False

    async def reap_once(self, now: float | None = None) -> None:
        current = time.monotonic() if now is None else now
        for name, route_state in self._states.items():
            cfg = route_state.config
            if route_state.sleeping or route_state.active_connections > 0:
                continue
            if (current - route_state.last_activity) < cfg.idle_seconds:
                continue
            if self._has_awake_dependent(name):
                continue
            async with route_state.lock:
                if route_state.sleeping or route_state.active_connections > 0:
                    continue
                if (current - route_state.last_activity) < cfg.idle_seconds:
                    continue
                if self._has_awake_dependent(name):
                    continue
                LOGGER.info("sleeping idle route=%s", name)
                await cfg.sleep_fn()
                route_state.sleeping = True

    async def _reaper_loop(self) -> None:
        while True:
            await asyncio.sleep(self._reap_interval_seconds)
            try:
                await self.reap_once()
            except Exception:
                LOGGER.exception("reaper pass failed")


async def _run_command(
    args: Sequence[str],
    env: dict[str, str] | None = None,
) -> int:
    proc = await asyncio.create_subprocess_exec(
        *args,
        cwd=ROOT,
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    _, stderr = await proc.communicate()
    if proc.returncode != 0:
        LOGGER.warning(
            "command %s exited with %s: %s",
            " ".join(args),
            proc.returncode,
            stderr.decode("utf-8", errors="replace").strip(),
        )
    return proc.returncode or 0


async def _existing_containers(names: Sequence[str]) -> list[str]:
    existing: list[str] = []
    for name in names:
        rc = await _run_command(["docker", "inspect", "--type", "container", name])
        if rc == 0:
            existing.append(name)
    return existing


async def _docker_action(action: str, names: Sequence[str]) -> None:
    targets = await _existing_containers(names)
    if targets:
        await _run_command(["docker", action, *targets])


def _make_docker_fn(action: str, names: tuple[str, ...]) -> Callable[[], Awaitable[None]]:
    async def _runner() -> None:
        await _docker_action(action, names)

    return _runner


def _make_vite_fn(
    action: str,
    vite_target_port: int,
    base_env: dict[str, str],
) -> Callable[[], Awaitable[None]]:
    async def _runner() -> None:
        env = dict(base_env)
        env["SOSHO_ENGINE_PORT"] = "3001"
        env["SOSHO_WEB_PORT"] = str(vite_target_port)
        await _run_command([str(ROOT / "run.sh"), action], env=env)

    return _runner


def build_default_routes(
    idle_seconds: float,
    with_vite: bool,
    base_env: dict[str, str],
) -> list[RouteConfig]:
    litellm_target = int(base_env.get("SOSHO_LITELLM_INTERNAL_PORT", "14000"))
    phoenix_target = int(base_env.get("SOSHO_PHOENIX_INTERNAL_PORT", "16006"))
    vite_target = int(base_env.get("SOSHO_WEB_PORT", "13000"))
    routes = [
        RouteConfig(
            name="litellm",
            listen_host="127.0.0.1",
            listen_port=4000,
            target_host="127.0.0.1",
            target_port=litellm_target,
            health_path="/health/liveliness",
            idle_seconds=idle_seconds,
            wake_timeout_seconds=120.0,
            wake_fn=_make_docker_fn("start", ("phoenix", "llama-cpp", "strata", "litellm")),
            sleep_fn=_make_docker_fn("stop", ("litellm", "llama-cpp", "strata")),
            linked_routes=("phoenix",),
        ),
        RouteConfig(
            name="phoenix",
            listen_host="127.0.0.1",
            listen_port=6006,
            target_host="127.0.0.1",
            target_port=phoenix_target,
            health_path="/healthz",
            idle_seconds=idle_seconds,
            wake_timeout_seconds=90.0,
            wake_fn=_make_docker_fn("start", ("phoenix",)),
            sleep_fn=_make_docker_fn("stop", ("phoenix",)),
        ),
    ]
    if with_vite:
        routes.append(
            RouteConfig(
                name="vite",
                listen_host="127.0.0.1",
                listen_port=3000,
                target_host="127.0.0.1",
                target_port=vite_target,
                health_path="/",
                idle_seconds=idle_seconds,
                wake_timeout_seconds=60.0,
                wake_fn=_make_vite_fn("start", vite_target, base_env),
                sleep_fn=_make_vite_fn("stop", vite_target, base_env),
            )
        )
    return routes


async def _serve(idle_seconds: float, with_vite: bool) -> None:
    routes = build_default_routes(idle_seconds, with_vite, dict(os.environ))
    proxy = IdleProxy(routes)
    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop_event.set)
    await proxy.start()
    try:
        await stop_event.wait()
    finally:
        await proxy.stop()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    default_idle = float(os.environ.get("SOSHO_IDLE_TIMEOUT_SECONDS", "900"))
    parser = argparse.ArgumentParser()
    parser.add_argument("--with-vite", action="store_true")
    parser.add_argument("--idle-seconds", type=float, default=default_idle)
    args = parser.parse_args()
    asyncio.run(_serve(args.idle_seconds, args.with_vite))


if __name__ == "__main__":
    main()
