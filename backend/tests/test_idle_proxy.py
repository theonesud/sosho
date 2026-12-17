from __future__ import annotations

import asyncio
import socket
import time

import httpx

from bin.idle_proxy import IdleProxy, RouteConfig


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        addr: tuple[str, int] = sock.getsockname()[:2]
        return int(addr[1])


class _MiniBackend:
    def __init__(self, body: bytes) -> None:
        self.port = _free_port()
        self._body = body
        self._server: asyncio.Server | None = None
        self.wake_calls = 0
        self.sleep_calls = 0

    async def _handle(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        try:
            await reader.read(4096)
            header = (
                f"HTTP/1.1 200 OK\r\nContent-Length: {len(self._body)}\r\nConnection: close\r\n\r\n"
            ).encode("ascii")
            writer.write(header + self._body)
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    async def wake(self) -> None:
        self.wake_calls += 1
        await asyncio.sleep(0.05)
        if self._server is None:
            self._server = await asyncio.start_server(
                self._handle,
                "127.0.0.1",
                self.port,
            )

    async def sleep(self) -> None:
        self.sleep_calls += 1
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None


async def _run_journey() -> None:
    litellm_backend = _MiniBackend(b"litellm-ok")
    phoenix_backend = _MiniBackend(b"phoenix-ok")
    routes = [
        RouteConfig(
            name="litellm",
            listen_host="127.0.0.1",
            listen_port=0,
            target_host="127.0.0.1",
            target_port=litellm_backend.port,
            health_path="/health",
            idle_seconds=1.0,
            wake_timeout_seconds=5.0,
            wake_fn=litellm_backend.wake,
            sleep_fn=litellm_backend.sleep,
            linked_routes=("phoenix",),
        ),
        RouteConfig(
            name="phoenix",
            listen_host="127.0.0.1",
            listen_port=0,
            target_host="127.0.0.1",
            target_port=phoenix_backend.port,
            health_path="/healthz",
            idle_seconds=1.0,
            wake_timeout_seconds=5.0,
            wake_fn=phoenix_backend.wake,
            sleep_fn=phoenix_backend.sleep,
        ),
    ]
    proxy = IdleProxy(routes, reap_interval_seconds=60.0)
    await proxy.start()
    try:
        litellm_url = f"http://127.0.0.1:{proxy.bound_port('litellm')}/"
        phoenix_url = f"http://127.0.0.1:{proxy.bound_port('phoenix')}/"
        async with httpx.AsyncClient(
            timeout=5.0,
            limits=httpx.Limits(max_keepalive_connections=0),
        ) as client:
            first, second = await asyncio.gather(
                client.get(litellm_url),
                client.get(litellm_url),
            )
            assert (first.status_code, first.text) == (200, "litellm-ok")
            assert (second.status_code, second.text) == (200, "litellm-ok")
            assert litellm_backend.wake_calls == 1
            assert phoenix_backend.wake_calls == 1

            phoenix_resp = await client.get(phoenix_url)
            assert (phoenix_resp.status_code, phoenix_resp.text) == (200, "phoenix-ok")
            assert phoenix_backend.wake_calls == 1

            await asyncio.sleep(0.05)
            proxy.state("phoenix").last_activity = time.monotonic() - 5.0
            proxy.state("litellm").last_activity = time.monotonic()
            await proxy.reap_once()
            assert phoenix_backend.sleep_calls == 0
            assert not proxy.state("phoenix").sleeping

            await proxy.reap_once(now=time.monotonic() + 5.0)
            assert litellm_backend.sleep_calls == 1
            assert phoenix_backend.sleep_calls == 1
            assert proxy.state("litellm").sleeping
            assert proxy.state("phoenix").sleeping

            _, probe_writer = await asyncio.open_connection(
                "127.0.0.1",
                proxy.bound_port("litellm"),
            )
            probe_writer.close()
            await probe_writer.wait_closed()
            await asyncio.sleep(0.05)
            assert litellm_backend.wake_calls == 1
            assert phoenix_backend.wake_calls == 1

            woken_again = await client.get(litellm_url)
            assert (woken_again.status_code, woken_again.text) == (200, "litellm-ok")
            assert litellm_backend.wake_calls == 2
            assert phoenix_backend.wake_calls == 2
    finally:
        await proxy.stop()
        await litellm_backend.sleep()
        await phoenix_backend.sleep()


def test_idle_proxy_journey() -> None:
    asyncio.run(_run_journey())
