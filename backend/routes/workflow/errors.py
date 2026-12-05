from backend.common.errors import InvalidError
from backend.packages.workflow.domain.problems import Problem, Refusal


class RefusedError(InvalidError):
    def __init__(self, refusal: Refusal) -> None:
        super().__init__("refused", refusal.reason, refusal.problems, refusal.inputs)
        self.refusal = refusal


class ProblemsError(InvalidError):
    def __init__(self, message: str, problems: list[Problem]) -> None:
        super().__init__("workflow_invalid", message, problems)
