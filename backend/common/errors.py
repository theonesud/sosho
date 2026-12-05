from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class Problem:
    code: str
    message: str


class AppError(Exception):
    pass


class NotFoundError(AppError):
    pass


class ConflictError(AppError):
    def __init__(self, message: str, current_version: int | None = None) -> None:
        super().__init__(message)
        self.current_version = current_version


class InvalidError(AppError):
    def __init__(
        self,
        code: str,
        message: str,
        problems: Sequence[object] = (),
        inputs: Sequence[object] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.problems = list(problems)
        self.inputs = None if inputs is None else list(inputs)
