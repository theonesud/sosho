from pathlib import Path
from typing import Protocol

from pydantic import SecretStr


class ApiSettings(Protocol):
    @property
    def api_token(self) -> SecretStr: ...

    @property
    def app_version(self) -> str: ...

    @property
    def max_body_bytes(self) -> int: ...

    @property
    def session_client_hosts(self) -> list[str]: ...

    @property
    def web_dist(self) -> Path: ...

    def origins(self) -> list[str]: ...
