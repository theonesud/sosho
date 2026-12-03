class NodeError(Exception):
    pass


class NotInWorkflowError(RuntimeError):
    pass


class NotFoundError(Exception):
    pass


class BadRequestError(Exception):
    pass


class ConflictError(Exception):
    pass


class CodeInvalidError(Exception):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("The code cannot be saved.")
        self.problems = problems


class ReplyInvalidError(Exception):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("The values do not fit the form fields.")
        self.problems = problems
