from backend.common import errors as base
from backend.common.errors import AppError


class NodeError(Exception):
    pass


class NotInWorkflowError(RuntimeError):
    pass


class NotFoundError(base.NotFoundError):
    pass


class BadRequestError(AppError):
    pass


class ConflictError(base.ConflictError):
    pass


class CodeInvalidError(base.InvalidError):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("code_invalid", "The code cannot be saved.", problems)


class ReplyInvalidError(base.InvalidError):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("reply_invalid", "The values do not fit the form fields.", problems)
