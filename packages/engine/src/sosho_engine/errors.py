class EngineError(Exception):
    pass


class NotFoundError(EngineError):
    pass


class ConflictError(EngineError):
    pass


class VersionConflictError(ConflictError):
    def __init__(self, workflow_id: str, current: int) -> None:
        super().__init__(f"workflow {workflow_id} is at version {current}")
        self.current_version = current


class RunLimitError(EngineError):
    pass


class LoopLimitError(RunLimitError):
    pass


class PolicyError(EngineError):
    pass


class NodeFailedError(EngineError):
    pass


class BadRequestError(EngineError):
    pass


class RateLimitError(EngineError):
    pass
